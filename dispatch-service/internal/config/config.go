package config

import (
	"time"

	"github.com/spf13/viper"
)

type Config struct {
	Port        int    `mapstructure:"PORT"`
	Environment string `mapstructure:"ENVIRONMENT"`

	// PostgreSQL
	DatabaseURL    string `mapstructure:"DATABASE_URL"`
	DBMaxConns     int    `mapstructure:"DB_MAX_CONNS"`
	DBMinConns     int    `mapstructure:"DB_MIN_CONNS"`
	DBMaxConnLife  time.Duration
	DBMaxConnIdle  time.Duration
	DBQueryTimeout time.Duration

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
	PricingServiceURL  string `mapstructure:"PRICING_SERVICE_URL"`
	UserServiceURL     string `mapstructure:"USER_SERVICE_URL"`
	CatalogServiceURL  string `mapstructure:"CATALOG_SERVICE_URL"`
	LocationServiceURL string `mapstructure:"LOCATION_SERVICE_URL"`
	PaymentServiceURL  string `mapstructure:"PAYMENT_SERVICE_URL"`

	// Category used for private quotes when the client sends none
	// (pricing-service requires categoryId).
	DefaultPrivateCategoryID string `mapstructure:"PRIVATE_DEFAULT_CATEGORY_ID"`

	// Mapbox
	MapboxAccessToken string `mapstructure:"MAPBOX_ACCESS_TOKEN"`

	// Outbox
	OutboxPollInterval time.Duration
	OutboxBatchSize    int
	OutboxMaxAttempts  int

	// Dispatch-specific business rules
	MaxDispatchAttempts   int
	OfferTimeoutSeconds   int
	QuoteExpirySeconds    int
	MaxSearchRadiusKm     float64
	DispatchRetryDelaySec int
	CancelFeePercent      float64
	NoShowWaitSeconds     int     // driver must wait this long at pickup before a no-show cancel
	NoShowFeePercent      float64 // fraction of the fare charged to the passenger on no-show
	MinCancelFeeDistanceM int
	MapboxCacheTTLSec     int
	PickupETACacheEnabled bool

	// SearchWindowDefault: how long an on-demand ride searches for a driver
	// when the admin parameter DISPATCH_SEARCH_WINDOW_MINUTES (catalog) is
	// not available.
	SearchWindowDefault time.Duration

	// Scheduled rides
	ScheduledLeadMinutes  int           `mapstructure:"DISPATCH_SCHEDULED_LEAD_MINUTES"` // dispatch starts this long before scheduled_at
	ScheduledMinAdvance   time.Duration // scheduled_at must be at least this far in the future
	ScheduledMaxAdvance   time.Duration // ... and at most this far
	ScheduledPollInterval time.Duration // activation job tick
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
	viper.SetDefault("PORT", 3008)
	viper.SetDefault("ENVIRONMENT", "development")
	viper.SetDefault("DB_MAX_CONNS", 20)
	viper.SetDefault("DB_MIN_CONNS", 5)
	viper.SetDefault("REDIS_ADDR", "localhost:6386")
	viper.SetDefault("REDIS_DB", 0)
	viper.SetDefault("RABBITMQ_URL", "amqp://dispatch:dispatch_pass@localhost:5679/")
	viper.SetDefault("RABBITMQ_EXCHANGE", "dispatch.events")
	viper.SetDefault("PRICING_SERVICE_URL", "http://localhost:3003")
	viper.SetDefault("USER_SERVICE_URL", "http://localhost:3002")
	viper.SetDefault("CATALOG_SERVICE_URL", "http://localhost:3003")
	viper.SetDefault("LOCATION_SERVICE_URL", "http://localhost:3007")
	viper.SetDefault("PAYMENT_SERVICE_URL", "http://localhost:3009")
	viper.SetDefault("PRIVATE_DEFAULT_CATEGORY_ID", "")
	viper.SetDefault("DISPATCH_SCHEDULED_LEAD_MINUTES", 15)

	cfg := &Config{}
	if err := viper.Unmarshal(cfg); err != nil {
		return nil, err
	}

	// Durations
	cfg.DBMaxConnLife = 30 * time.Minute
	cfg.DBMaxConnIdle = 5 * time.Minute
	cfg.DBQueryTimeout = 5 * time.Second

	cfg.OutboxPollInterval = 1 * time.Second
	cfg.OutboxBatchSize = 100
	cfg.OutboxMaxAttempts = 5

	// Dispatch business rules
	cfg.MaxDispatchAttempts = 10
	cfg.OfferTimeoutSeconds = 30 // time the driver has to accept an offer
	cfg.QuoteExpirySeconds = 90
	cfg.MaxSearchRadiusKm = 5.0
	cfg.DispatchRetryDelaySec = 5
	cfg.CancelFeePercent = 0.30
	cfg.NoShowWaitSeconds = 300
	cfg.NoShowFeePercent = 0.50
	cfg.MinCancelFeeDistanceM = 500
	cfg.MapboxCacheTTLSec = 30
	cfg.SearchWindowDefault = 5 * time.Minute
	cfg.PickupETACacheEnabled = true

	// Scheduled rides
	if cfg.ScheduledLeadMinutes <= 0 {
		cfg.ScheduledLeadMinutes = 15
	}
	cfg.ScheduledMinAdvance = 30 * time.Minute
	cfg.ScheduledMaxAdvance = 7 * 24 * time.Hour
	cfg.ScheduledPollInterval = 30 * time.Second

	return cfg, nil
}
