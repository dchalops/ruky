package main

import (
	"context"
	"os"
	"os/signal"
	"syscall"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	amqp "github.com/rabbitmq/amqp091-go"
	goredis "github.com/redis/go-redis/v9"

	"github.com/ruky-app/location-service/internal/client"
	"github.com/ruky-app/location-service/internal/config"
	"github.com/ruky-app/location-service/internal/domain"
	"github.com/ruky-app/location-service/internal/repository/postgres"
	reporedis "github.com/ruky-app/location-service/internal/repository/redis"
	"github.com/ruky-app/location-service/internal/transport/events"
	httpTransport "github.com/ruky-app/location-service/internal/transport/http"
	"github.com/ruky-app/location-service/internal/transport/http/handlers"
	"github.com/ruky-app/location-service/internal/usecase"
	locws "github.com/ruky-app/location-service/internal/websocket"
	"github.com/ruky-app/location-service/internal/worker"
	"github.com/ruky-app/location-service/pkg/logger"
	"github.com/ruky-app/location-service/pkg/metrics"
	"go.uber.org/zap"
)

func main() {
	// ── Config ───────────────────────────────────────────────────
	cfg, err := config.Load()
	if err != nil {
		panic("failed to load config: " + err.Error())
	}

	// ── Logger ──────────────────────────────────────────────────
	log := logger.New(cfg.Environment)
	defer log.Sync()

	// ── Metrics ─────────────────────────────────────────────────
	metrics.Register()

	// ── TimescaleDB ─────────────────────────────────────────────
	poolCfg, err := pgxpool.ParseConfig(cfg.DatabaseURL)
	if err != nil {
		log.Fatal("invalid DATABASE_URL", zap.Error(err))
	}
	poolCfg.MaxConns = int32(cfg.DBMaxConns)
	poolCfg.MinConns = int32(cfg.DBMinConns)
	poolCfg.MaxConnLifetime = cfg.DBMaxConnLife
	poolCfg.MaxConnIdleTime = cfg.DBMaxConnIdle

	pool, err := pgxpool.NewWithConfig(context.Background(), poolCfg)
	if err != nil {
		log.Fatal("failed to connect to timescaledb", zap.Error(err))
	}
	defer pool.Close()

	if err := pool.Ping(context.Background()); err != nil {
		log.Fatal("timescaledb ping failed", zap.Error(err))
	}
	log.Info("timescaledb connected")

	var outboxTable *string
	if err := pool.QueryRow(context.Background(), `SELECT to_regclass('public.outbox_events')::text`).Scan(&outboxTable); err != nil || outboxTable == nil {
		log.Error("outbox_events table missing: apply location-service/migrations (events will not be published)")
	}

	// ── Redis ───────────────────────────────────────────────────
	rdb := goredis.NewClient(&goredis.Options{
		Addr:     cfg.RedisAddr,
		Password: cfg.RedisPassword,
		DB:       cfg.RedisDB,
	})
	if err := rdb.Ping(context.Background()).Err(); err != nil {
		log.Fatal("redis ping failed", zap.Error(err))
	}
	log.Info("redis connected")
	defer rdb.Close()

	// ── RabbitMQ ────────────────────────────────────────────────
	rabbitConn, err := amqp.Dial(cfg.RabbitMQURL)
	if err != nil {
		log.Fatal("failed to connect to rabbitmq", zap.Error(err))
	}
	defer rabbitConn.Close()
	log.Info("rabbitmq connected")

	// ── Repositories ────────────────────────────────────────────
	pingRepo := postgres.NewPingRepo(pool)
	geofenceRepo := postgres.NewGeofenceRepo(pool)
	outboxRepo := postgres.NewOutboxRepo(pool)
	driverLocRepo := reporedis.NewDriverLocationRepo(rdb, cfg.DriverStatusTTL)

	// TxManager adapter
	txMgr := &pgxTxManager{pool: pool}

	// ── WebSocket Hub ───────────────────────────────────────────
	hub := locws.NewHub()
	go hub.Run()

	// ── Ping Channel ────────────────────────────────────────────
	pingChan := make(chan *domain.LocationPing, cfg.BatchChannelCapacity)

	// ── Clients ─────────────────────────────────────────────────
	bookingClient := client.NewBookingClient(cfg.BookingServiceURL)

	// ── Use Cases ───────────────────────────────────────────────
	geofenceUC := usecase.NewGeofenceCheckUseCase(
		log, geofenceRepo, outboxRepo, txMgr, hub, bookingClient, cfg.GeofenceStopCacheTTL,
	)

	pingUC := usecase.NewPingUseCase(
		log, driverLocRepo, hub, geofenceUC, pingChan,
		cfg.MaxAccuracyMeters, cfg.TeleportationSpeedKmH, cfg.DriverStatusTTL,
		cfg.RequireDriverAvailability,
	)

	nearbyUC := usecase.NewNearbyUseCase(log, driverLocRepo)

	// ── Handlers ────────────────────────────────────────────────
	locationHandler := handlers.NewLocationHandler(pingUC, nearbyUC)
	wsHandler := handlers.NewWSHandler(
		log, hub, cfg.JWTAccessSecret,
		cfg.WSHeartbeatInterval, cfg.WSPongTimeout, cfg.WSSendBufferSize,
	)

	// ── Outbox Publisher ────────────────────────────────────────
	outboxPublisher, err := events.NewOutboxPublisher(cfg, log, outboxRepo, rabbitConn)
	if err != nil {
		log.Fatal("failed to create outbox publisher", zap.Error(err))
	}
	defer outboxPublisher.Close()

	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()

	go outboxPublisher.Run(ctx)

	// ── Event Consumer ──────────────────────────────────────────
	consumer := events.NewEventConsumer(log, rabbitConn, hub, geofenceUC)
	if err := consumer.Start(ctx); err != nil {
		log.Fatal("failed to start event consumer", zap.Error(err))
	}

	// ── Background Workers ──────────────────────────────────────
	timescaleWriter := worker.NewTimescaleWriter(
		log, pingRepo, pingChan, cfg.BatchFlushInterval, cfg.BatchFlushSize,
	)
	go timescaleWriter.Run(ctx)

	offlineDetector := worker.NewOfflineDetector(
		log, driverLocRepo, worker.NewOutboxEmitter(outboxRepo, txMgr),
		cfg.OfflineCheckInterval, cfg.DriverStatusTTL, cfg.DriverGPSTimeout,
	)
	go offlineDetector.Run(ctx)

	// ── HTTP Server ─────────────────────────────────────────────
	shareHandler := handlers.NewShareHandler(
		log,
		reporedis.NewTripShareRepo(rdb),
		driverLocRepo,
		client.NewTripSourceClient(cfg.BookingServiceURL, cfg.DispatchServiceURL, cfg.JWTAccessSecret),
	)
	server := httpTransport.NewServer(cfg, locationHandler, wsHandler, shareHandler)

	go func() {
		if err := server.Listen(); err != nil {
			log.Fatal("server listen failed", zap.Error(err))
		}
	}()

	log.Info("location-service started", zap.Int("port", cfg.Port))

	// ── Graceful Shutdown ───────────────────────────────────────
	quit := make(chan os.Signal, 1)
	signal.Notify(quit, syscall.SIGINT, syscall.SIGTERM)
	<-quit

	log.Info("shutting down...")
	cancel()
	if err := server.Shutdown(); err != nil {
		log.Error("server shutdown error", zap.Error(err))
	}
	log.Info("location-service stopped")
}

// pgxTxManager implements repository.TxManager using pgxpool.
type pgxTxManager struct {
	pool *pgxpool.Pool
}

func (m *pgxTxManager) Begin(ctx context.Context) (pgx.Tx, error) {
	return m.pool.Begin(ctx)
}
