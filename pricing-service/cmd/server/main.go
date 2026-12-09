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

	"github.com/ruky-app/pricing-service/internal/client"
	"github.com/ruky-app/pricing-service/internal/config"
	"github.com/ruky-app/pricing-service/internal/repository/postgres"
	reporedis "github.com/ruky-app/pricing-service/internal/repository/redis"
	"github.com/ruky-app/pricing-service/internal/transport/events"
	httpTransport "github.com/ruky-app/pricing-service/internal/transport/http"
	"github.com/ruky-app/pricing-service/internal/transport/http/handlers"
	"github.com/ruky-app/pricing-service/internal/usecase"
	"github.com/ruky-app/pricing-service/pkg/logger"
	"github.com/ruky-app/pricing-service/pkg/metrics"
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
	fareQuoteRepo := postgres.NewFareQuoteRepo(pool)
	reconciliationRepo := postgres.NewReconciliationRepo(pool)
	surgeLogRepo := postgres.NewSurgeLogRepo(pool)
	outboxRepo := postgres.NewOutboxRepo(pool)
	idempotencyRepo := reporedis.NewIdempotencyRepo(pool)
	lockMgr := reporedis.NewLockManager(rdb)

	// Suppress unused-variable warnings for repos used elsewhere.
	_ = surgeLogRepo
	_ = idempotencyRepo
	_ = lockMgr

	// Redis caches
	pricingRuleCache := reporedis.NewPricingRuleCache(rdb)

	// TxManager adapter
	txMgr := &pgxTxManager{pool: pool}

	// ── Clients ─────────────────────────────────────────────────
	catalogClient := client.NewCatalogClient(cfg.CatalogServiceURL)
	mapboxClient := client.NewMapboxClient(cfg.MapboxAccessToken)
	if !mapboxClient.Configured() {
		log.Warn("MAPBOX_ACCESS_TOKEN not set: private quotes use a straight-line distance estimate")
	}

	// ── Use Cases ───────────────────────────────────────────────
	sharedQuoteUC := usecase.NewSharedQuoteUseCase(
		cfg, log, fareQuoteRepo, outboxRepo, txMgr, pricingRuleCache, catalogClient,
	)
	privateQuoteUC := usecase.NewPrivateQuoteUseCase(
		cfg, log, fareQuoteRepo, outboxRepo, txMgr, pricingRuleCache, mapboxClient, catalogClient,
	)
	getSurgeUC := usecase.NewGetSurgeUseCase(log, pricingRuleCache, catalogClient)
	reconcileUC := usecase.NewReconcileUseCase(cfg, log, reconciliationRepo, fareQuoteRepo, outboxRepo, txMgr)
	getQuoteUC := usecase.NewGetQuoteUseCase(log, fareQuoteRepo, pricingRuleCache)

	// ── Handlers ────────────────────────────────────────────────
	pricingHandler := handlers.NewPricingHandler(
		sharedQuoteUC, privateQuoteUC, getSurgeUC, reconcileUC, getQuoteUC,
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
	consumer := events.NewEventConsumer(log, rabbitConn, pricingRuleCache)
	if err := consumer.Start(ctx); err != nil {
		log.Fatal("failed to start event consumer", zap.Error(err))
	}

	// ── HTTP Server ─────────────────────────────────────────────
	server := httpTransport.NewServer(cfg, pricingHandler)

	go func() {
		if err := server.Listen(); err != nil {
			log.Fatal("server listen failed", zap.Error(err))
		}
	}()

	log.Info("pricing-service started", zap.Int("port", cfg.Port))

	// ── Graceful Shutdown ───────────────────────────────────────
	quit := make(chan os.Signal, 1)
	signal.Notify(quit, syscall.SIGINT, syscall.SIGTERM)
	<-quit

	log.Info("shutting down...")
	cancel()
	if err := server.Shutdown(); err != nil {
		log.Error("server shutdown error", zap.Error(err))
	}
	log.Info("pricing-service stopped")
}

// pgxTxManager implements repository.TxManager using pgxpool.
type pgxTxManager struct {
	pool *pgxpool.Pool
}

func (m *pgxTxManager) Begin(ctx context.Context) (pgx.Tx, error) {
	return m.pool.Begin(ctx)
}
