package metrics

import "github.com/prometheus/client_golang/prometheus"

var (
	MatchAssignedTotal = prometheus.NewCounter(prometheus.CounterOpts{
		Name: "match_assigned_total", Help: "Successful match assignments",
	})
	MatchCapacityFullTotal = prometheus.NewCounter(prometheus.CounterOpts{
		Name: "match_capacity_full_total", Help: "Matches rejected due to capacity",
	})
	MatchNoVehicleTotal = prometheus.NewCounter(prometheus.CounterOpts{
		Name: "match_no_vehicle_total", Help: "Matches failed - no vehicles available",
	})
	MatchDuration = prometheus.NewHistogramVec(prometheus.HistogramOpts{
		Name: "match_duration_seconds", Help: "Match operation latency",
		Buckets: []float64{0.01, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5},
	}, []string{"outcome"})
	LockWaitDuration = prometheus.NewHistogramVec(prometheus.HistogramOpts{
		Name: "lock_wait_seconds", Help: "Time to acquire distributed lock",
		Buckets: []float64{0.01, 0.05, 0.1, 0.2, 0.5, 1, 2, 5},
	}, []string{"lock_key_prefix"})
	LockTimeoutTotal = prometheus.NewCounterVec(prometheus.CounterOpts{
		Name: "lock_timeout_total", Help: "Failed lock acquisitions",
	}, []string{"lock_key_prefix"})
	OutboxLag = prometheus.NewGauge(prometheus.GaugeOpts{
		Name: "outbox_lag_seconds", Help: "Age of oldest PENDING outbox event",
	})
	OutboxDeadLetters = prometheus.NewCounterVec(prometheus.CounterOpts{
		Name: "outbox_dead_letters_total", Help: "Events moved to DEAD_LETTER",
	}, []string{"event_type"})
	OutboxEventsPublished = prometheus.NewCounterVec(prometheus.CounterOpts{
		Name: "outbox_events_published_total", Help: "Events successfully published",
	}, []string{"event_type"})
	OutboxRetries = prometheus.NewCounterVec(prometheus.CounterOpts{
		Name: "outbox_retries_total", Help: "Outbox event publish retries",
	}, []string{"event_type"})
	OutboxWorkerErrors = prometheus.NewCounter(prometheus.CounterOpts{
		Name: "outbox_worker_errors_total", Help: "General outbox worker errors",
	})
	HTTPRequestsTotal = prometheus.NewCounterVec(prometheus.CounterOpts{
		Name: "http_requests_total", Help: "Total HTTP requests",
	}, []string{"method", "path", "status_code"})
	HTTPRequestDuration = prometheus.NewHistogramVec(prometheus.HistogramOpts{
		Name: "http_request_duration_seconds", Help: "HTTP request latency",
		Buckets: []float64{0.01, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10},
	}, []string{"method", "path"})
	HTTPRequestsInFlight = prometheus.NewGauge(prometheus.GaugeOpts{
		Name: "http_requests_in_flight", Help: "Current in-flight HTTP requests",
	})
	DBQueryDuration = prometheus.NewHistogramVec(prometheus.HistogramOpts{
		Name: "db_query_duration_seconds", Help: "PostgreSQL query latency",
		Buckets: []float64{0.001, 0.005, 0.01, 0.05, 0.1, 0.5, 1, 5},
	}, []string{"query_name"})
	RedisOpDuration = prometheus.NewHistogramVec(prometheus.HistogramOpts{
		Name: "redis_op_duration_seconds", Help: "Redis operation latency",
		Buckets: []float64{0.0005, 0.001, 0.005, 0.01, 0.05, 0.1},
	}, []string{"command"})
	RabbitMQPublishLatency = prometheus.NewHistogramVec(prometheus.HistogramOpts{
		Name: "rabbitmq_publish_latency_seconds", Help: "RabbitMQ publish latency",
		Buckets: []float64{0.001, 0.005, 0.01, 0.05, 0.1, 0.5, 1},
	}, []string{"exchange"})
)

func Register() {
	prometheus.MustRegister(
		MatchAssignedTotal, MatchCapacityFullTotal, MatchNoVehicleTotal, MatchDuration,
		LockWaitDuration, LockTimeoutTotal, OutboxLag, OutboxDeadLetters,
		OutboxEventsPublished, OutboxRetries, OutboxWorkerErrors,
		HTTPRequestsTotal, HTTPRequestDuration, HTTPRequestsInFlight,
		DBQueryDuration, RedisOpDuration, RabbitMQPublishLatency,
	)
}
