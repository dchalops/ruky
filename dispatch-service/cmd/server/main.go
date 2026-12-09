package main

import (
	"context"
	"os"
	"os/signal"
	"syscall"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	amqp "github.com/rabbitmq/amqp091-go"
	goredis "github.com/redis/go-redis/v9"

	"github.com/ruky-ec/dispatch-service/internal/client"
	"github.com/ruky-ec/dispatch-service/internal/config"
	"github.com/ruky-ec/dispatch-service/internal/repository/postgres"
	"github.com/ruky-ec/dispatch-service/internal/transport/events"
	httpTransport "github.com/ruky-ec/dispatch-service/internal/transport/http"
	"github.com/ruky-ec/dispatch-service/internal/transport/http/handlers"
	"github.com/ruky-ec/dispatch-service/internal/usecase"
	"github.com/ruky-ec/dispatch-service/internal/websocket"
	"github.com/ruky-ec/dispatch-service/pkg/logger"
	"github.com/ruky-ec/dispatch-service/pkg/metrics"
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
	quoteRepo := postgres.NewQuoteRepo(pool)
	requestRepo := postgres.NewRequestRepo(pool)
	boardRepo := postgres.NewDriverBoardRepo(pool)
	offerRepo := postgres.NewOfferRepo(pool)
	stateLogRepo := postgres.NewStateLogRepo(pool)
	outboxRepo := postgres.NewOutboxRepo(pool)
	adminRepo := postgres.NewAdminRepo(pool)

	// TxManager adapter
	txMgr := &pgxTxManager{pool: pool}

	// ── Clients ─────────────────────────────────────────────────
	var defaultCategoryID *uuid.UUID
	if cfg.DefaultPrivateCategoryID != "" {
		id, err := uuid.Parse(cfg.DefaultPrivateCategoryID)
		if err != nil {
			log.Fatal("invalid PRIVATE_DEFAULT_CATEGORY_ID", zap.Error(err))
		}
		defaultCategoryID = &id
	} else {
		log.Warn("PRIVATE_DEFAULT_CATEGORY_ID not set: quotes without category_id will fail in pricing-service")
	}
	pricingClient := client.NewPricingClient(cfg.PricingServiceURL, cfg.JWTAccessSecret, defaultCategoryID)
	locationClient := client.NewLocationClient(cfg.LocationServiceURL, cfg.JWTAccessSecret)
	userClient := client.NewUserClient(cfg.UserServiceURL, cfg.JWTAccessSecret)
	// Search window editable in the admin panel (catalog system parameter).
	settingsClient := client.NewSettingsClient(cfg.CatalogServiceURL, cfg.SearchWindowDefault)

	// ── WebSocket Hub ───────────────────────────────────────────
	hub := websocket.NewHub()
	go hub.Run()

	// ── Use Cases ───────────────────────────────────────────────
	asyncDispatchUC := usecase.NewAsyncDispatchUseCase(
		cfg, log, requestRepo, offerRepo, stateLogRepo, outboxRepo,
		txMgr, locationClient, hub,
	)

	createQuoteUC := usecase.NewCreateQuoteUseCase(
		cfg, log, quoteRepo, txMgr, pricingClient, locationClient,
	)
	createRequestUC := usecase.NewCreateRequestUseCase(
		cfg, log, quoteRepo, requestRepo, stateLogRepo, outboxRepo,
		txMgr, asyncDispatchUC,
	)
	respondOfferUC := usecase.NewRespondOfferUseCase(
		log, requestRepo, offerRepo, stateLogRepo, outboxRepo, txMgr, hub,
	)
	cancelRequestUC := usecase.NewCancelRequestUseCase(
		cfg, log, requestRepo, offerRepo, stateLogRepo, outboxRepo, txMgr, hub,
	)
	changeDestUC := usecase.NewChangeDestinationUseCase(
		cfg, log, requestRepo, quoteRepo, stateLogRepo, outboxRepo,
		txMgr, pricingClient, hub,
	)
	getRequestUC := usecase.NewGetRequestUseCase(log, requestRepo, offerRepo)
	scheduledActivationUC := usecase.NewScheduledActivationUseCase(
		cfg, log, requestRepo, stateLogRepo, txMgr, hub, asyncDispatchUC,
	).WithReservations(boardRepo, offerRepo, outboxRepo, userClient)
	driverBoardUC := usecase.WithPicoPlaca(usecase.NewDriverBoardUseCase(
		cfg, log, requestRepo, boardRepo, outboxRepo, txMgr, userClient,
	), client.NewPicoPlacaClient(cfg.CatalogServiceURL))
	driverTripUC := usecase.WithTripVouchers(usecase.NewDriverTripUseCase(
		cfg, log, requestRepo, offerRepo, stateLogRepo, outboxRepo,
		txMgr, hub, asyncDispatchUC,
	), client.NewVoucherClient(cfg.PaymentServiceURL, cfg.JWTAccessSecret))

	// ── Handlers ────────────────────────────────────────────────
	dispatchHandler := handlers.NewDispatchHandler(
		createQuoteUC, createRequestUC, cancelRequestUC,
		respondOfferUC, changeDestUC, getRequestUC,
	)
	tripHandler := handlers.NewTripHandler(driverTripUC)
	adminHandler := handlers.NewAdminHandler(usecase.NewAdminUseCase(log, adminRepo, requestRepo))
	wsHandler := handlers.NewWSHandler(hub, cfg.JWTAccessSecret, getRequestUC)

	// ── Outbox Publisher ────────────────────────────────────────
	outboxPublisher, err := events.NewOutboxPublisher(cfg, log, outboxRepo, rabbitConn)
	if err != nil {
		log.Fatal("failed to create outbox publisher", zap.Error(err))
	}
	defer outboxPublisher.Close()

	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()

	go outboxPublisher.Run(ctx)

	usecase.UseSettings(settingsClient, asyncDispatchUC, createQuoteUC, driverTripUC)
	// Searches live in memory: resume (or expire) the ones a restart left.
	asyncDispatchUC.ResumeSearching(ctx)

	// Scheduled rides: SCHEDULED -> SEARCHING DISPATCH_SCHEDULED_LEAD_MINUTES before pickup
	go scheduledActivationUC.Run(ctx, cfg.ScheduledPollInterval)

	// ── HTTP Server ─────────────────────────────────────────────
	server := httpTransport.NewServer(cfg, dispatchHandler, tripHandler, adminHandler, wsHandler,
		handlers.NewDriverBoardHandler(driverBoardUC))

	go func() {
		if err := server.Listen(); err != nil {
			log.Fatal("server listen failed", zap.Error(err))
		}
	}()

	log.Info("dispatch-service started", zap.Int("port", cfg.Port))

	// ── Graceful Shutdown ───────────────────────────────────────
	quit := make(chan os.Signal, 1)
	signal.Notify(quit, syscall.SIGINT, syscall.SIGTERM)
	<-quit

	log.Info("shutting down...")
	cancel()
	if err := server.Shutdown(); err != nil {
		log.Error("server shutdown error", zap.Error(err))
	}
	log.Info("dispatch-service stopped")
}

// pgxTxManager implements repository.TxManager using pgxpool.
type pgxTxManager struct {
	pool *pgxpool.Pool
}

func (m *pgxTxManager) Begin(ctx context.Context) (pgx.Tx, error) {
	return m.pool.Begin(ctx)
}
