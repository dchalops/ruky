package metrics

import "github.com/prometheus/client_golang/prometheus"

// ═════════════════════════════════════════════════════════════════════
// Prometheus metrics — dispatch-service
// ═════════════════════════════════════════════════════════════════════

var (
	// Dispatch-specific metrics

	// dispatch_quote_latency_seconds — Time to generate a quote
	DispatchQuoteLatency = prometheus.NewHistogramVec(prometheus.HistogramOpts{
		Name:    "dispatch_quote_latency_seconds",
		Help:    "Time to generate a dispatch quote (pricing + location calls)",
		Buckets: []float64{0.1, 0.25, 0.5, 1, 2, 3, 5},
	}, []string{"status"})

	// dispatch_time_to_assignment_seconds — Time from request to driver assignment
	DispatchTimeToAssignment = prometheus.NewHistogramVec(prometheus.HistogramOpts{
		Name:    "dispatch_time_to_assignment_seconds",
		Help:    "Time from ride request creation to driver assignment",
		Buckets: []float64{5, 10, 20, 30, 60, 90, 120, 180, 300},
	}, []string{})

	// dispatch_offer_accepted_total — Offers accepted by drivers
	DispatchOfferAccepted = prometheus.NewCounter(prometheus.CounterOpts{
		Name: "dispatch_offer_accepted_total",
		Help: "Total dispatch offers accepted by drivers",
	})

	// dispatch_offer_total — Total offers sent to drivers
	DispatchOfferTotal = prometheus.NewCounter(prometheus.CounterOpts{
		Name: "dispatch_offer_total",
		Help: "Total dispatch offers sent to drivers",
	})

	// dispatch_no_driver_rate — Requests cancelled due to no drivers
	DispatchNoDriverTotal = prometheus.NewCounter(prometheus.CounterOpts{
		Name: "dispatch_no_driver_total",
		Help: "Requests cancelled because no driver was available",
	})

	// dispatch_cancellation_with_fee_total — Cancellations that incurred a fee
	DispatchCancellationWithFee = prometheus.NewCounter(prometheus.CounterOpts{
		Name: "dispatch_cancellation_with_fee_total",
		Help: "Cancellations that incurred a cancellation fee",
	})

	// surge_active_zones_count — Gauge of zones with active surge
	SurgeActiveZones = prometheus.NewGauge(prometheus.GaugeOpts{
		Name: "surge_active_zones_count",
		Help: "Number of zones currently with surge pricing active",
	})

	// private_ride_fare_delta — Histogram of fare delta from dest changes
	PrivateRideFareDelta = prometheus.NewHistogramVec(prometheus.HistogramOpts{
		Name:    "private_ride_fare_delta",
		Help:    "Fare delta from destination changes (positive=increase, negative=decrease)",
		Buckets: []float64{-5, -2, -1, -0.5, 0, 0.5, 1, 2, 5, 10},
	}, []string{})

	// Standard infrastructure metrics

	// Outbox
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

	// HTTP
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

	// DB
	DBQueryDuration = prometheus.NewHistogramVec(prometheus.HistogramOpts{
		Name:    "db_query_duration_seconds",
		Help:    "PostgreSQL query latency",
		Buckets: []float64{0.001, 0.005, 0.01, 0.05, 0.1, 0.5, 1, 5},
	}, []string{"query_name"})

	// Redis
	RedisOpDuration = prometheus.NewHistogramVec(prometheus.HistogramOpts{
		Name:    "redis_op_duration_seconds",
		Help:    "Redis operation latency",
		Buckets: []float64{0.0005, 0.001, 0.005, 0.01, 0.05, 0.1},
	}, []string{"command"})

	// RabbitMQ
	RabbitMQPublishLatency = prometheus.NewHistogramVec(prometheus.HistogramOpts{
		Name:    "rabbitmq_publish_latency_seconds",
		Help:    "RabbitMQ publish latency with confirm",
		Buckets: []float64{0.001, 0.005, 0.01, 0.05, 0.1, 0.5, 1},
	}, []string{"exchange"})
)

func Register() {
	prometheus.MustRegister(
		// Dispatch-specific
		DispatchQuoteLatency, DispatchTimeToAssignment,
		DispatchOfferAccepted, DispatchOfferTotal,
		DispatchNoDriverTotal, DispatchCancellationWithFee,
		SurgeActiveZones, PrivateRideFareDelta,

		// Outbox
		OutboxLag, OutboxDeadLetters, OutboxEventsPublished, OutboxRetries, OutboxWorkerErrors,

		// HTTP
		HTTPRequestsTotal, HTTPRequestDuration, HTTPRequestsInFlight,

		// DB
		DBQueryDuration,

		// Redis
		RedisOpDuration,

		// RabbitMQ
		RabbitMQPublishLatency,
	)
}
