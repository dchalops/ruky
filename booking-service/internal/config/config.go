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
	MatchingServiceURL     string `mapstructure:"MATCHING_SERVICE_URL"`
	PricingServiceURL      string `mapstructure:"PRICING_SERVICE_URL"`
	NotificationServiceURL string `mapstructure:"NOTIFICATION_SERVICE_URL"`
	CatalogServiceURL      string `mapstructure:"CATALOG_SERVICE_URL"`
	UserServiceURL         string `mapstructure:"USER_SERVICE_URL"`

	// Lock
	LockTTL        time.Duration
	LockMaxRetries int
	LockBaseDelay  time.Duration
	LockMaxDelay   time.Duration

	// Outbox
	OutboxPollInterval time.Duration
	OutboxBatchSize    int
	OutboxMaxAttempts  int

	// Business rules
	DepartureLockMinutes int
	NoShowWaitMinutes    int
	BookingTimeoutMin    int
	// TripStartWindowMinutes: how long before departure the assigned driver may
	// start an OPEN trip (seat sales are closed — OPEN → LOCKED — at that moment).
	TripStartWindowMinutes int `mapstructure:"TRIP_START_WINDOW_MINUTES"`
	// Minimum-passengers rule: TripMinPassengersCheckHours before departure a
	// trip below its route's minimum (catalog routes.min_passengers, else
	// TripMinPassengersDefault) is cancelled with a full refund and a push.
	TripMinPassengersDefault    int `mapstructure:"TRIP_MIN_PASSENGERS_DEFAULT"`
	TripMinPassengersCheckHours int `mapstructure:"TRIP_MIN_PASSENGERS_CHECK_HOURS"`
	// TripFinalNoticeMinutes: last moment to take a schedule (late take, under
	// the driver's responsibility) and for the driver to confirm a trip below
	// the minimum; passengers get the outcome at least this long before.
	TripFinalNoticeMinutes int `mapstructure:"TRIP_FINAL_NOTICE_MINUTES"`
	// TripPendingPoolMax caps the seats booked without unit per schedule+date.
	TripPendingPoolMax int `mapstructure:"TRIP_PENDING_POOL_MAX"`
	// TripStartGraceMinutes: a trip not started this long after its departure
	// is cancelled with a full refund (no bookings left open on past days).
	TripStartGraceMinutes int `mapstructure:"TRIP_START_GRACE_MINUTES"`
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
	viper.SetDefault("PORT", 3004)
	viper.SetDefault("ENVIRONMENT", "development")
	viper.SetDefault("DB_MAX_CONNS", 20)
	viper.SetDefault("DB_MIN_CONNS", 5)
	viper.SetDefault("REDIS_ADDR", "localhost:6379")
	viper.SetDefault("REDIS_DB", 0)
	viper.SetDefault("RABBITMQ_URL", "amqp://guest:guest@localhost:5672/")
	viper.SetDefault("RABBITMQ_EXCHANGE", "booking.events")
	viper.SetDefault("MATCHING_SERVICE_URL", "http://localhost:3005")
	viper.SetDefault("PRICING_SERVICE_URL", "http://localhost:3003")
	viper.SetDefault("NOTIFICATION_SERVICE_URL", "http://localhost:3006")
	viper.SetDefault("CATALOG_SERVICE_URL", "http://catalog-service:3003") // docker network name; override for local runs
	viper.SetDefault("USER_SERVICE_URL", "http://user-service:3002")
	viper.SetDefault("TRIP_START_WINDOW_MINUTES", 15)
	viper.SetDefault("TRIP_MIN_PASSENGERS_DEFAULT", 3)
	viper.SetDefault("TRIP_PENDING_POOL_MAX", 40)
	viper.SetDefault("TRIP_FINAL_NOTICE_MINUTES", 15)
	viper.SetDefault("TRIP_MIN_PASSENGERS_CHECK_HOURS", 3)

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

	cfg.DepartureLockMinutes = 2
	cfg.NoShowWaitMinutes = 3
	cfg.BookingTimeoutMin = 10

	return cfg, nil
}

// FinalNotice: last moment (before departure) to take a schedule or confirm
// a trip below the minimum; passengers learn the outcome by then.
// StartGrace: how long after departure a trip may still be started (60 min).
func (c *Config) StartGrace() time.Duration {
	if c.TripStartGraceMinutes > 0 {
		return time.Duration(c.TripStartGraceMinutes) * time.Minute
	}
	return 60 * time.Minute
}

func (c *Config) FinalNotice() time.Duration {
	if c.TripFinalNoticeMinutes > 0 {
		return time.Duration(c.TripFinalNoticeMinutes) * time.Minute
	}
	return 15 * time.Minute
}
