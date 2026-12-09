package config

import (
	"time"

	"github.com/spf13/viper"
)

type Config struct {
	Port        int    `mapstructure:"PORT"`
	Environment string `mapstructure:"ENVIRONMENT"`

	// PostgreSQL (TimescaleDB)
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
	BookingServiceURL  string `mapstructure:"BOOKING_SERVICE_URL"`
	DispatchServiceURL string `mapstructure:"DISPATCH_SERVICE_URL"`

	// Outbox
	OutboxPollInterval time.Duration
	OutboxBatchSize    int
	OutboxMaxAttempts  int

	// Location-specific
	PingRateLimitPerDriver time.Duration
	DriverStatusTTL        time.Duration
	// DriverGPSTimeout: silence during an active trip before driver.gps_timeout.
	DriverGPSTimeout time.Duration
	// RequireDriverAvailability gates the geo-index on user-service's
	// driver:availability:{id} marker (DRIVER_AVAILABILITY_GATE, default true).
	RequireDriverAvailability bool
	OfflineCheckInterval      time.Duration
	BatchFlushInterval        time.Duration
	BatchFlushSize            int
	BatchChannelCapacity      int
	MaxAccuracyMeters         float64
	TeleportationSpeedKmH     float64
	GeofenceStopCacheTTL      time.Duration

	// WebSocket
	WSHeartbeatInterval time.Duration
	WSPongTimeout       time.Duration
	WSSendBufferSize    int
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
	viper.SetDefault("PORT", 3007)
	viper.SetDefault("ENVIRONMENT", "development")
	viper.SetDefault("DB_MAX_CONNS", 20)
	viper.SetDefault("DB_MIN_CONNS", 5)
	viper.SetDefault("REDIS_ADDR", "localhost:6379")
	viper.SetDefault("REDIS_DB", 0)
	viper.SetDefault("RABBITMQ_URL", "amqp://guest:guest@localhost:5672/")
	viper.SetDefault("RABBITMQ_EXCHANGE", "location.events")
	viper.SetDefault("BOOKING_SERVICE_URL", "http://localhost:3004")
	viper.SetDefault("DISPATCH_SERVICE_URL", "http://localhost:3008")
	viper.SetDefault("DRIVER_AVAILABILITY_GATE", true)
	viper.SetDefault("DRIVER_GPS_TIMEOUT_SECONDS", 60)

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

	// Location-specific
	cfg.PingRateLimitPerDriver = 3 * time.Second
	cfg.DriverStatusTTL = 30 * time.Second
	cfg.OfflineCheckInterval = 10 * time.Second
	cfg.DriverGPSTimeout = time.Duration(viper.GetInt("DRIVER_GPS_TIMEOUT_SECONDS")) * time.Second
	if cfg.DriverGPSTimeout <= cfg.DriverStatusTTL {
		cfg.DriverGPSTimeout = 2 * cfg.DriverStatusTTL
	}
	cfg.RequireDriverAvailability = viper.GetBool("DRIVER_AVAILABILITY_GATE")
	cfg.BatchFlushInterval = 1 * time.Second
	cfg.BatchFlushSize = 100
	cfg.BatchChannelCapacity = 1000
	cfg.MaxAccuracyMeters = 100
	cfg.TeleportationSpeedKmH = 200
	cfg.GeofenceStopCacheTTL = 5 * time.Minute

	// WebSocket
	cfg.WSHeartbeatInterval = 30 * time.Second
	cfg.WSPongTimeout = 10 * time.Second
	cfg.WSSendBufferSize = 256

	return cfg, nil
}
