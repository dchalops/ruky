package config

import (
	"time"

	"github.com/spf13/viper"
)

type Config struct {
	Port        int    `mapstructure:"PORT"`
	Environment string `mapstructure:"ENVIRONMENT"`

	// PostgreSQL
	DatabaseURL     string `mapstructure:"DATABASE_URL"`
	DBMaxConns      int    `mapstructure:"DB_MAX_CONNS"`
	DBMinConns      int    `mapstructure:"DB_MIN_CONNS"`
	DBMaxConnLife   time.Duration
	DBMaxConnIdle   time.Duration
	DBQueryTimeout  time.Duration

	// Redis
	RedisAddr     string `mapstructure:"REDIS_ADDR"`
	RedisPassword string `mapstructure:"REDIS_PASSWORD"`
	RedisDB       int    `mapstructure:"REDIS_DB"`

	// RabbitMQ
	RabbitMQURL      string `mapstructure:"RABBITMQ_URL"`
	RabbitMQExchange string `mapstructure:"RABBITMQ_EXCHANGE"`

	// JWT
	JWTAccessSecret string `mapstructure:"JWT_ACCESS_SECRET"`

	// Service URLs
	CatalogServiceURL string `mapstructure:"CATALOG_SERVICE_URL"`

	// Mapbox
	MapboxAccessToken string `mapstructure:"MAPBOX_ACCESS_TOKEN"`

	// Business Rules
	PlatformFeePct    float64 `mapstructure:"PLATFORM_FEE_PCT"`
	QuoteExpiryMinutes int    `mapstructure:"QUOTE_EXPIRY_MINUTES"`

	// Lock
	LockTTL        time.Duration
	LockMaxRetries int
	LockBaseDelay  time.Duration
	LockMaxDelay   time.Duration

	// Outbox
	OutboxPollInterval time.Duration
	OutboxBatchSize    int
	OutboxMaxAttempts  int
}

func Load() (*Config, error) {
	viper.SetConfigFile(".env")
	viper.AutomaticEnv()
	_ = viper.ReadInConfig()

	// Explicit env bindings (viper.AutomaticEnv + Unmarshal requires BindEnv for struct population)
	viper.BindEnv("DATABASE_URL")
	viper.BindEnv("REDIS_ADDR")
	viper.BindEnv("JWT_ACCESS_SECRET")

	// Defaults
	viper.SetDefault("DATABASE_URL", "")
	viper.SetDefault("PORT", 3006)
	viper.SetDefault("ENVIRONMENT", "development")
	viper.SetDefault("DB_MAX_CONNS", 20)
	viper.SetDefault("DB_MIN_CONNS", 5)
	viper.SetDefault("REDIS_ADDR", "localhost:6379")
	viper.SetDefault("REDIS_DB", 0)
	viper.SetDefault("RABBITMQ_URL", "amqp://guest:guest@localhost:5672/")
	viper.SetDefault("RABBITMQ_EXCHANGE", "pricing.events")
	// catalog-service listens on 3003; the hostname resolves in docker compose / k8s.
	viper.SetDefault("CATALOG_SERVICE_URL", "http://catalog-service:3003")
	viper.SetDefault("PLATFORM_FEE_PCT", 0.20)
	viper.SetDefault("QUOTE_EXPIRY_MINUTES", 5)

	cfg := &Config{}
	if err := viper.Unmarshal(cfg); err != nil {
		return nil, err
	}

	// Durations
	cfg.DBMaxConnLife = 30 * time.Minute
	cfg.DBMaxConnIdle = 5 * time.Minute
	cfg.DBQueryTimeout = 5 * time.Second

	cfg.LockTTL = 5 * time.Second
	cfg.LockMaxRetries = 3
	cfg.LockBaseDelay = 100 * time.Millisecond
	cfg.LockMaxDelay = 1 * time.Second

	cfg.OutboxPollInterval = 1 * time.Second
	cfg.OutboxBatchSize = 100
	cfg.OutboxMaxAttempts = 5

	return cfg, nil
}
