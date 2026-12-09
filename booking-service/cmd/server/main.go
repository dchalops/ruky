package main

import (
	"context"
	"os"
	"os/signal"
	"syscall"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	amqp "github.com/rabbitmq/amqp091-go"
	goredis "github.com/redis/go-redis/v9"

	"github.com/ruky-app/booking-service/internal/client"
	"github.com/ruky-app/booking-service/internal/config"
	"github.com/ruky-app/booking-service/internal/repository/postgres"
	reporedis "github.com/ruky-app/booking-service/internal/repository/redis"
	"github.com/ruky-app/booking-service/internal/transport/events"
	httpTransport "github.com/ruky-app/booking-service/internal/transport/http"
	"github.com/ruky-app/booking-service/internal/transport/http/handlers"
	"github.com/ruky-app/booking-service/internal/usecase"
	"github.com/ruky-app/booking-service/pkg/logger"
	"github.com/ruky-app/booking-service/pkg/metrics"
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

	// ── PostgreSQL ──────────────────────────────────────────────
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
		log.Fatal("failed to connect to postgres", zap.Error(err))
	}
	defer pool.Close()

	if err := pool.Ping(context.Background()); err != nil {
		log.Fatal("postgres ping failed", zap.Error(err))
	}
	log.Info("postgres connected")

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
	bookingRepo := postgres.NewBookingRepo(pool)
	tripRepo := postgres.NewTripRepo(pool)
	outboxRepo := postgres.NewOutboxRepo(pool)
	idempotencyRepo := reporedis.NewIdempotencyRepo(pool)
	lockMgr := reporedis.NewLockManager(rdb)

	// TxManager adapter
	txMgr := &pgxTxManager{pool: pool}

	// ── Clients ─────────────────────────────────────────────────
	pricingClient := client.NewPricingClient(cfg.PricingServiceURL)
	matchingClient := client.NewMatchingClient(cfg.MatchingServiceURL).
		WithServiceToken(client.NewServiceTokenSource(cfg.JWTAccessSecret))
	catalogClient := client.NewCatalogClient(cfg.CatalogServiceURL)
	unitClient := client.NewUnitClient(cfg.CatalogServiceURL, cfg.UserServiceURL, client.NewServiceTokenSource(cfg.JWTAccessSecret))

	// ── Use Cases ───────────────────────────────────────────────
	createBookingUC := usecase.NewCreateBookingUseCase(
		cfg, log, bookingRepo, tripRepo, outboxRepo,
		idempotencyRepo, lockMgr, txMgr, pricingClient, matchingClient,
	).WithCatalog(catalogClient).WithUnits(unitClient)
	cancelBookingUC := usecase.NewCancelBookingUseCase(log, bookingRepo, tripRepo, outboxRepo, txMgr)
	boardPassengerUC := usecase.NewBoardPassengerUseCase(log, bookingRepo, tripRepo, outboxRepo, txMgr)
	markNoShowUC := usecase.NewMarkNoShowUseCase(cfg, log, bookingRepo, tripRepo, outboxRepo, txMgr)
	startTripUC := usecase.NewStartTripUseCase(cfg, log, bookingRepo, tripRepo, outboxRepo, txMgr)
	completeTripUC := usecase.NewCompleteTripUseCase(log, bookingRepo, tripRepo, outboxRepo, txMgr)
	queryBookingsUC := usecase.NewQueryBookingsUseCase(log, bookingRepo)
	triggerSOSUC := usecase.NewTriggerSOSUseCase(log, bookingRepo, outboxRepo, txMgr)
	driverTripsUC := usecase.NewDriverTripsUseCase(cfg, log, bookingRepo, tripRepo, catalogClient).
		WithPassengers(unitClient)
	tripStopsUC := usecase.NewTripStopsUseCase(cfg, log, bookingRepo, tripRepo, outboxRepo, txMgr, catalogClient)

	// ── Handlers ────────────────────────────────────────────────
	bookingHandler := handlers.NewBookingHandler(createBookingUC, cancelBookingUC, boardPassengerUC, markNoShowUC, queryBookingsUC, triggerSOSUC)
	tripHandler := handlers.NewTripHandler(startTripUC, completeTripUC, boardPassengerUC, markNoShowUC)
	driverHandler := handlers.NewDriverHandler(driverTripsUC, tripStopsUC)
	driverAppsUC := usecase.NewDriverApplicationsUseCase(cfg, log, bookingRepo, tripRepo, outboxRepo, txMgr, catalogClient, unitClient).
		WithScheduleChanges(postgres.NewScheduleChangeRepo(pool))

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
	gpsTimeoutUC := usecase.NewDriverGPSTimeoutUseCase(log, bookingRepo, tripRepo, outboxRepo, txMgr, matchingClient)
	consumer := events.NewEventConsumer(log, rabbitConn, bookingRepo, tripRepo, outboxRepo, txMgr).
		WithGPSTimeout(gpsTimeoutUC)
	if err := consumer.Start(ctx); err != nil {
		log.Fatal("failed to start event consumer", zap.Error(err))
	}

	// ── Payment saga timeout (PENDING_PAYMENT > BookingTimeoutMin) ──
	expirePendingUC := usecase.NewExpirePendingPaymentsUseCase(
		log, bookingRepo, tripRepo, outboxRepo, txMgr,
		time.Duration(cfg.BookingTimeoutMin)*time.Minute,
	)
	go expirePendingUC.Run(ctx, time.Minute)

	// ── Minimum passengers rule (TRIP_MIN_PASSENGERS_CHECK_HOURS before departure) ──
	minPassengersUC := usecase.NewCheckMinPassengersUseCase(
		log, bookingRepo, tripRepo, outboxRepo, txMgr, catalogClient,
		cfg.TripMinPassengersDefault, time.Duration(cfg.TripMinPassengersCheckHours)*time.Hour,
	).WithFinalNotice(cfg.FinalNotice()).WithStartGrace(cfg.StartGrace()).
		WithDepartureWait(func(ctx context.Context) int {
			if m := catalogClient.IntParam(ctx, client.RouteWaitParam); m >= 1 && m <= 30 {
				return m
			}
			return 0
		})
	go minPassengersUC.Run(ctx, time.Minute)
	appsHandler := handlers.NewApplicationsHandler(driverAppsUC, minPassengersUC)

	// ── Drivers take schedules; waiting passengers are announced to drivers ──
	unitNeeded := usecase.NewUnitNeededNotifier(
		log, tripRepo, outboxRepo, txMgr, catalogClient, unitClient,
		// Announce waiting pools until departure: late takes are allowed.
		cfg.TripMinPassengersDefault, 0, 30*time.Minute,
	)
	go unitNeeded.Run(ctx, 5*time.Minute)

	// ── HTTP Server ─────────────────────────────────────────────
	server := httpTransport.NewServer(cfg, bookingHandler, tripHandler, driverHandler, appsHandler)

	go func() {
		if err := server.Listen(); err != nil {
			log.Fatal("server listen failed", zap.Error(err))
		}
	}()

	log.Info("booking-service started", zap.Int("port", cfg.Port))

	// ── Graceful Shutdown ───────────────────────────────────────
	quit := make(chan os.Signal, 1)
	signal.Notify(quit, syscall.SIGINT, syscall.SIGTERM)
	<-quit

	log.Info("shutting down...")
	cancel()
	if err := server.Shutdown(); err != nil {
		log.Error("server shutdown error", zap.Error(err))
	}
	log.Info("booking-service stopped")
}

// pgxTxManager implements repository.TxManager using pgxpool.
type pgxTxManager struct {
	pool *pgxpool.Pool
}

func (m *pgxTxManager) Begin(ctx context.Context) (pgx.Tx, error) {
	return m.pool.Begin(ctx)
}
