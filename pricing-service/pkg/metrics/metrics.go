package metrics

import "github.com/prometheus/client_golang/prometheus"

// ═════════════════════════════════════════════════════════════════════
// Prometheus metrics — pricing-service
// ═════════════════════════════════════════════════════════════════════

var (
	// quote_calculated_total
	QuoteCalculated = prometheus.NewCounterVec(prometheus.CounterOpts{
		Name: "quote_calculated_total",
		Help: "Total fare quotes calculated",
	}, []string{"type"})

	// quote_cache_hit_total
	QuoteCacheHit = prometheus.NewCounter(prometheus.CounterOpts{
		Name: "quote_cache_hit_total",
		Help: "Fare quote cache hits (identical input hash)",
	})

	// pricing_rule_cache_miss_total
	PricingRuleCacheMiss = prometheus.NewCounter(prometheus.CounterOpts{
		Name: "pricing_rule_cache_miss_total",
		Help: "Pricing rule cache misses requiring catalog lookup",
	})

	// surge_detected_total
	SurgeDetected = prometheus.NewCounter(prometheus.CounterOpts{
		Name: "surge_detected_total",
		Help: "Surge pricing applied to a quote",
	})

	// mapbox_call_total
	MapboxCall = prometheus.NewCounterVec(prometheus.CounterOpts{
		Name: "mapbox_call_total",
		Help: "Mapbox Directions API calls",
	}, []string{"cached"})

	// fare_calculation_duration_seconds
	FareCalculationDuration = prometheus.NewHistogram(prometheus.HistogramOpts{
		Name:    "fare_calculation_duration_seconds",
		Help:    "Time to compute a fare quote",
		Buckets: []float64{0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1},
	})

	// outbox_lag_seconds
	OutboxLag = prometheus.NewGauge(prometheus.GaugeOpts{
		Name: "outbox_lag_seconds",
		Help: "Age of oldest PENDING outbox event in seconds",
	})

	// outbox_dead_letters_total
	OutboxDeadLetters = prometheus.NewCounter(prometheus.CounterOpts{
		Name: "outbox_dead_letters_total",
		Help: "Events moved to DEAD_LETTER after max attempts",
	})

	// http_request_duration_seconds
	HTTPRequestDuration = prometheus.NewHistogramVec(prometheus.HistogramOpts{
		Name:    "http_request_duration_seconds",
		Help:    "HTTP request latency",
		Buckets: []float64{0.01, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10},
	}, []string{"method", "path"})

	// db_query_duration_seconds
	DBQueryDuration = prometheus.NewHistogramVec(prometheus.HistogramOpts{
		Name:    "db_query_duration_seconds",
		Help:    "PostgreSQL query latency",
		Buckets: []float64{0.001, 0.005, 0.01, 0.05, 0.1, 0.5, 1, 5},
	}, []string{"query_name"})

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
)

func Register() {
	prometheus.MustRegister(
		QuoteCalculated, QuoteCacheHit, PricingRuleCacheMiss,
		SurgeDetected, MapboxCall, FareCalculationDuration,
		OutboxLag, OutboxDeadLetters,
		HTTPRequestDuration, DBQueryDuration,
		OutboxEventsPublished, OutboxRetries, OutboxWorkerErrors,
	)
}
