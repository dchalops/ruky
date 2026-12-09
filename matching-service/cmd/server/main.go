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

	"github.com/ruky-app/matching-service/internal/client"
	"github.com/ruky-app/matching-service/internal/config"
	"github.com/ruky-app/matching-service/internal/repository/postgres"
	reporedis "github.com/ruky-app/matching-service/internal/repository/redis"
	"github.com/ruky-app/matching-service/internal/transport/events"
	httpTransport "github.com/ruky-app/matching-service/internal/transport/http"
	"github.com/ruky-app/matching-service/internal/transport/http/handlers"
	"github.com/ruky-app/matching-service/internal/usecase"
	"github.com/ruky-app/matching-service/pkg/logger"
	"github.com/ruky-app/matching-service/pkg/metrics"
	"go.uber.org/zap"
)

func main() {
	cfg, err := config.Load()
	if err != nil {
		panic("failed to load config: " + err.Error())
	}

	log := logger.New(cfg.Environment)
	defer log.Sync()

	metrics.Register()

	// PostgreSQL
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

	// Redis
	rdb := goredis.NewClient(&goredis.Options{Addr: cfg.RedisAddr, Password: cfg.RedisPassword, DB: cfg.RedisDB})
	if err := rdb.Ping(context.Background()).Err(); err != nil {
		log.Fatal("redis ping failed", zap.Error(err))
	}
	log.Info("redis connected")
	defer rdb.Close()

	// RabbitMQ
	rabbitConn, err := amqp.Dial(cfg.RabbitMQURL)
	if err != nil {
		log.Fatal("failed to connect to rabbitmq", zap.Error(err))
	}
	defer rabbitConn.Close()
	log.Info("rabbitmq connected")

	// Repositories
	assignRepo := postgres.NewAssignmentRepo(pool)
	attemptRepo := postgres.NewAttemptRepo(pool)
	auditRepo := postgres.NewAuditRepo(pool)
	tripRepo := postgres.NewTripRepo(pool)
	reservationRepo := postgres.NewVehicleReservationRepo(pool)
	outboxRepo := postgres.NewOutboxRepo(pool)
	idempotencyRepo := reporedis.NewIdempotencyRepo(pool)
	lockMgr := reporedis.NewLockManager(rdb)
	txMgr := &pgxTxManager{pool: pool}

	// Clients
	catalogClient := client.NewCatalogClient(cfg.CatalogServiceURL)

	// Use Cases
	matchUC := usecase.NewMatchUseCase(cfg, log, assignRepo, attemptRepo, auditRepo, tripRepo, outboxRepo, idempotencyRepo, lockMgr, txMgr, catalogClient, reservationRepo)
	findVehicleUC := usecase.NewFindVehicleUseCase(cfg, log, catalogClient, reservationRepo, lockMgr)
	reassignUC := usecase.NewReassignUseCase(log, assignRepo, auditRepo, tripRepo, outboxRepo, txMgr)
	auditUC := usecase.NewGetAuditUseCase(auditRepo)

	// Handlers
	matchHandler := handlers.NewMatchHandler(matchUC, reassignUC, auditUC, findVehicleUC)

	// Outbox Publisher
	outboxPublisher, err := events.NewOutboxPublisher(cfg, log, outboxRepo, rabbitConn)
	if err != nil {
		log.Fatal("failed to create outbox publisher", zap.Error(err))
	}
	defer outboxPublisher.Close()

	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()

	go outboxPublisher.Run(ctx)

	// Event Consumer
	consumer := events.NewEventConsumer(log, rabbitConn, assignRepo, tripRepo, outboxRepo, txMgr)
	if err := consumer.Start(ctx); err != nil {
		log.Fatal("failed to start event consumer", zap.Error(err))
	}

	// HTTP Server
	server := httpTransport.NewServer(cfg, matchHandler)

	go func() {
		if err := server.Listen(); err != nil {
			log.Fatal("server listen failed", zap.Error(err))
		}
	}()

	log.Info("matching-service started", zap.Int("port", cfg.Port))

	quit := make(chan os.Signal, 1)
	signal.Notify(quit, syscall.SIGINT, syscall.SIGTERM)
	<-quit

	log.Info("shutting down...")
	cancel()
	if err := server.Shutdown(); err != nil {
		log.Error("server shutdown error", zap.Error(err))
	}
	log.Info("matching-service stopped")
}

type pgxTxManager struct {
	pool *pgxpool.Pool
}

func (m *pgxTxManager) Begin(ctx context.Context) (pgx.Tx, error) {
	return m.pool.Begin(ctx)
}
