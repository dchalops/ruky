package metrics

import (
	"time"

	"github.com/prometheus/client_golang/prometheus"
)

var (
	// ── Location-specific ───────────────────────────────────────────

	PingReceived = prometheus.NewCounter(prometheus.CounterOpts{
		Name: "ping_received_total",
		Help: "Total location pings received and accepted",
	})

	PingDropped = prometheus.NewCounter(prometheus.CounterOpts{
		Name: "ping_dropped_total",
		Help: "Pings dropped due to full channel buffer",
	})

	PingValidationErrors = prometheus.NewCounterVec(prometheus.CounterOpts{
		Name: "ping_validation_errors_total",
		Help: "Ping validation errors by reason",
	}, []string{"reason"})

	TeleportationDetected = prometheus.NewCounter(prometheus.CounterOpts{
		Name: "teleportation_detected_total",
		Help: "Number of teleportation events detected (implied speed > max)",
	})

	WSConnectionsActive = prometheus.NewGauge(prometheus.GaugeOpts{
		Name: "websocket_connections_active",
		Help: "Current active WebSocket connections",
	})

	WSMessagesSent = prometheus.NewCounter(prometheus.CounterOpts{
		Name: "websocket_messages_sent_total",
		Help: "Total WebSocket messages sent to clients",
	})

	GeofenceEvents = prometheus.NewCounterVec(prometheus.CounterOpts{
		Name: "geofence_events_total",
		Help: "Geofence events by type and fence kind",
	}, []string{"event_type", "fence_type"})

	DriverWentOffline = prometheus.NewCounter(prometheus.CounterOpts{
		Name: "driver_went_offline_total",
		Help: "Drivers that went offline due to TTL expiration",
	})

	BatchInsertDuration = prometheus.NewHistogram(prometheus.HistogramOpts{
		Name:    "batch_insert_duration_seconds",
		Help:    "Duration of batch INSERT (CopyFrom) to TimescaleDB",
		Buckets: []float64{0.001, 0.005, 0.01, 0.05, 0.1, 0.5, 1},
	})

	BatchInsertSize = prometheus.NewHistogram(prometheus.HistogramOpts{
		Name:    "batch_insert_size",
		Help:    "Number of pings per batch insert",
		Buckets: []float64{1, 10, 25, 50, 100, 250, 500, 1000},
	})

	NearbySearchDuration = prometheus.NewHistogram(prometheus.HistogramOpts{
		Name:    "nearby_search_duration_seconds",
		Help:    "Duration of nearby driver search (Redis GEOSEARCH + status lookup)",
		Buckets: []float64{0.0005, 0.001, 0.005, 0.01, 0.05, 0.1},
	})

	// ── Outbox (standard) ───────────────────────────────────────────

	OutboxLag = prometheus.NewGauge(prometheus.GaugeOpts{
		Name: "outbox_lag_seconds",
		Help: "Age of oldest PENDING outbox event in seconds",
	})

	OutboxDeadLetters = prometheus.NewCounterVec(prometheus.CounterOpts{
		Name: "outbox_dead_letters_total",
		Help: "Events moved to DEAD_LETTER after max attempts",
	}, []string{"event_type"})

	OutboxEventsPublished = prometheus.NewCounterVec(prometheus.CounterOpts{
		Name: "outbox_events_published_total",
		Help: "Events successfully published to RabbitMQ",
	}, []string{"event_type"})

	OutboxRetries = prometheus.NewCounterVec(prometheus.CounterOpts{
		Name: "outbox_retries_total",
		Help: "Outbox event publish retries",
	}, []string{"event_type"})

	OutboxWorkerErrors = prometheus.NewCounter(prometheus.CounterOpts{
		Name: "outbox_worker_errors_total",
		Help: "General outbox worker errors",
	})

	// ── Standard HTTP/DB/Redis ──────────────────────────────────────

	HTTPRequestsTotal = prometheus.NewCounterVec(prometheus.CounterOpts{
		Name: "http_requests_total",
		Help: "Total HTTP requests",
	}, []string{"method", "path", "status_code"})

	HTTPRequestDuration = prometheus.NewHistogramVec(prometheus.HistogramOpts{
		Name:    "http_request_duration_seconds",
		Help:    "HTTP request latency",
		Buckets: []float64{0.01, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10},
	}, []string{"method", "path"})

	HTTPRequestsInFlight = prometheus.NewGauge(prometheus.GaugeOpts{
		Name: "http_requests_in_flight",
		Help: "Current in-flight HTTP requests",
	})

	DBQueryDuration = prometheus.NewHistogramVec(prometheus.HistogramOpts{
		Name:    "db_query_duration_seconds",
		Help:    "PostgreSQL query latency",
		Buckets: []float64{0.001, 0.005, 0.01, 0.05, 0.1, 0.5, 1, 5},
	}, []string{"query_name"})

	RedisOpDuration = prometheus.NewHistogramVec(prometheus.HistogramOpts{
		Name:    "redis_op_duration_seconds",
		Help:    "Redis operation latency",
		Buckets: []float64{0.0005, 0.001, 0.005, 0.01, 0.05, 0.1},
	}, []string{"command"})

	RabbitMQPublishLatency = prometheus.NewHistogramVec(prometheus.HistogramOpts{
		Name:    "rabbitmq_publish_latency_seconds",
		Help:    "RabbitMQ publish latency with confirm",
		Buckets: []float64{0.001, 0.005, 0.01, 0.05, 0.1, 0.5, 1},
	}, []string{"exchange"})
)

func Register() {
	prometheus.MustRegister(
		// Location-specific
		PingReceived, PingDropped, PingValidationErrors, TeleportationDetected,
		WSConnectionsActive, WSMessagesSent,
		GeofenceEvents, DriverWentOffline,
		BatchInsertDuration, BatchInsertSize, NearbySearchDuration,
		// Outbox
		OutboxLag, OutboxDeadLetters, OutboxEventsPublished, OutboxRetries, OutboxWorkerErrors,
		// Standard
		HTTPRequestsTotal, HTTPRequestDuration, HTTPRequestsInFlight,
		DBQueryDuration, RedisOpDuration, RabbitMQPublishLatency,
	)
}

// Timer is a helper to observe histogram durations.
type Timer struct {
	histogram prometheus.Histogram
	start     time.Time
}

func NewTimer(h prometheus.Histogram) *Timer {
	return &Timer{histogram: h, start: time.Now()}
}

func (t *Timer) ObserveDuration() {
	t.histogram.Observe(time.Since(t.start).Seconds())
}
