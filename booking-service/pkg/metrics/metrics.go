package metrics

import "github.com/prometheus/client_golang/prometheus"

// ═════════════════════════════════════════════════════════════════════
// Prometheus metrics — Prompt 4 §10 (booking-service metrics #14-20)
// ═════════════════════════════════════════════════════════════════════

var (
	// #14 booking_created_total
	BookingCreated = prometheus.NewCounterVec(prometheus.CounterOpts{
		Name: "booking_created_total",
		Help: "Bookings created (PENDING_PAYMENT state)",
	}, []string{"route_id", "schedule_id"})

	// #15 booking_cancelled_total
	BookingCancelled = prometheus.NewCounterVec(prometheus.CounterOpts{
		Name: "booking_cancelled_total",
		Help: "Cancellations by reason and policy",
	}, []string{"reason", "policy", "route_id"})

	// #16 cancellation_refund_amount_total
	CancellationRefundTotal = prometheus.NewCounterVec(prometheus.CounterOpts{
		Name: "cancellation_refund_amount_total",
		Help: "Total refund amount in USD from cancellations",
	}, []string{"policy", "currency"})

	// #17 booking_state_transition_total
	BookingStateTransition = prometheus.NewCounterVec(prometheus.CounterOpts{
		Name: "booking_state_transition_total",
		Help: "Booking state transitions",
	}, []string{"from_status", "to_status", "triggered_by"})

	// #18 outbox_lag_seconds
	OutboxLag = prometheus.NewGauge(prometheus.GaugeOpts{
		Name: "outbox_lag_seconds",
		Help: "Age of oldest PENDING outbox event in seconds",
	})

	// #19 outbox_dead_letters_total
	OutboxDeadLetters = prometheus.NewCounterVec(prometheus.CounterOpts{
		Name: "outbox_dead_letters_total",
		Help: "Events moved to DEAD_LETTER after max attempts",
	}, []string{"event_type"})

	// #20 trip_instance_fill_rate
	TripFillRate = prometheus.NewHistogramVec(prometheus.HistogramOpts{
		Name:    "trip_instance_fill_rate",
		Help:    "Occupancy at LOCKED (passengers_count/capacity)",
		Buckets: []float64{0.25, 0.5, 0.75, 1.0},
	}, []string{"route_id", "schedule_id"})

	// Lock metrics (#6, #7)
	LockWaitDuration = prometheus.NewHistogramVec(prometheus.HistogramOpts{
		Name:    "lock_wait_seconds",
		Help:    "Time to acquire distributed lock",
		Buckets: []float64{0.01, 0.05, 0.1, 0.2, 0.5, 1, 2, 5},
	}, []string{"lock_key_prefix"})

	LockTimeoutTotal = prometheus.NewCounterVec(prometheus.CounterOpts{
		Name: "lock_timeout_total",
		Help: "Failed lock acquisitions after exhausting retries",
	}, []string{"lock_key_prefix"})

	// Outbox worker internals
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

	// General HTTP (#31, #32, #33)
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

	// DB metrics (#35, #36)
	DBQueryDuration = prometheus.NewHistogramVec(prometheus.HistogramOpts{
		Name:    "db_query_duration_seconds",
		Help:    "PostgreSQL query latency",
		Buckets: []float64{0.001, 0.005, 0.01, 0.05, 0.1, 0.5, 1, 5},
	}, []string{"query_name"})

	// Redis metrics (#37)
	RedisOpDuration = prometheus.NewHistogramVec(prometheus.HistogramOpts{
		Name:    "redis_op_duration_seconds",
		Help:    "Redis operation latency",
		Buckets: []float64{0.0005, 0.001, 0.005, 0.01, 0.05, 0.1},
	}, []string{"command"})

	// RabbitMQ metrics (#39)
	RabbitMQPublishLatency = prometheus.NewHistogramVec(prometheus.HistogramOpts{
		Name:    "rabbitmq_publish_latency_seconds",
		Help:    "RabbitMQ publish latency with confirm",
		Buckets: []float64{0.001, 0.005, 0.01, 0.05, 0.1, 0.5, 1},
	}, []string{"exchange"})
)

func Register() {
	prometheus.MustRegister(
		BookingCreated, BookingCancelled, CancellationRefundTotal,
		BookingStateTransition, OutboxLag, OutboxDeadLetters, TripFillRate,
		LockWaitDuration, LockTimeoutTotal,
		OutboxEventsPublished, OutboxRetries, OutboxWorkerErrors,
		HTTPRequestsTotal, HTTPRequestDuration, HTTPRequestsInFlight,
		DBQueryDuration, RedisOpDuration, RabbitMQPublishLatency,
	)
}
