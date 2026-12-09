package repository

import (
	"context"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/ruky-app/pricing-service/internal/domain"
	"github.com/shopspring/decimal"
)

type FareQuoteRepository interface {
	Insert(ctx context.Context, tx pgx.Tx, q *domain.FareQuote) error
	FindByID(ctx context.Context, id uuid.UUID) (*domain.FareQuote, error)
	FindByInputHash(ctx context.Context, hash string) (*domain.FareQuote, error)
}

type FareReconciliationRepository interface {
	Insert(ctx context.Context, tx pgx.Tx, r *domain.FareReconciliation) error
	FindByTripInstanceID(ctx context.Context, tripInstanceID uuid.UUID) (*domain.FareReconciliation, error)
}

type SurgeCacheLogRepository interface {
	Insert(ctx context.Context, log *domain.SurgeCacheLog) error
}

type OutboxRepository interface {
	Insert(ctx context.Context, tx pgx.Tx, evt *domain.OutboxEvent) error
	ClaimBatch(ctx context.Context, batchSize int, workerID string) ([]*domain.OutboxEvent, error)
	MarkProcessed(ctx context.Context, id int64) error
	MarkFailed(ctx context.Context, id int64, attempts int, lastError string, maxAttempts int) error
	OldestPendingAge(ctx context.Context) (float64, error)
	CleanupProcessed(ctx context.Context) (int64, error)
}

type IdempotencyRepository interface {
	Get(ctx context.Context, key string) (*IdempotencyEntry, error)
	Create(ctx context.Context, key string, userID uuid.UUID, requestHash string) error
	SetCompleted(ctx context.Context, key string, statusCode int, body []byte) error
	SetFailed(ctx context.Context, key string, statusCode int, body []byte) error
	CleanupExpired(ctx context.Context) (int64, error)
}

type IdempotencyStatus string

const (
	IdempotencyProcessing IdempotencyStatus = "PROCESSING"
	IdempotencyCompleted  IdempotencyStatus = "COMPLETED"
	IdempotencyFailed     IdempotencyStatus = "FAILED"
)

type IdempotencyEntry struct {
	Key            string            `json:"key"`
	UserID         uuid.UUID         `json:"userId"`
	RequestHash    string            `json:"requestHash"`
	Status         IdempotencyStatus `json:"status"`
	ResponseStatus int               `json:"responseStatus"`
	ResponseBody   []byte            `json:"responseBody"`
	ExpiresAt      time.Time         `json:"expiresAt"`
}

type LockManager interface {
	Acquire(ctx context.Context, key string, ttl time.Duration, maxRetries int, baseDelay, maxDelay time.Duration) (token string, err error)
	Release(ctx context.Context, key string, token string) error
}

type TxManager interface {
	Begin(ctx context.Context) (pgx.Tx, error)
}

// External client types

type PricingRule struct {
	ID          uuid.UUID       `json:"id"`
	RouteID     uuid.UUID       `json:"routeId"`
	BaseFare    decimal.Decimal `json:"baseFare"`
	PerKm       decimal.Decimal `json:"perKm"`
	PerStop     decimal.Decimal `json:"perStop"`
	MinFare     decimal.Decimal `json:"minFare"`
	HolidayMult decimal.Decimal `json:"holidayMultiplier"`
	PeakHours   []PeakWindow    `json:"peakHours"`
	PlatformPct decimal.Decimal `json:"platformPct"`
	// OccupancyMultipliers of the shared formula by expected passengers
	// (4 = 4 or more). Missing keys fall back to the defaults.
	OccupancyMultipliers map[int]decimal.Decimal `json:"occupancyMultipliers,omitempty"`
	// FixedFarePerSeat is the route's own per-seat price (catalog
	// routes.price_per_seat). When positive, shared quotes charge exactly this
	// per seat and the distance formula is not used.
	FixedFarePerSeat decimal.Decimal `json:"fixedFarePerSeat"`
	ValidFrom        time.Time       `json:"validFrom"`
	ValidTo          *time.Time      `json:"validTo"`
}

type PeakWindow struct {
	Start      string          `json:"start"`
	End        string          `json:"end"`
	Multiplier decimal.Decimal `json:"multiplier"`
}

type StopInfo struct {
	ID        uuid.UUID `json:"id"`
	Name      string    `json:"name"`
	StopOrder int       `json:"stopOrder"`
	Lat       float64   `json:"lat"`
	Lng       float64   `json:"lng"`
}

type SurgeZone struct {
	ID         uuid.UUID       `json:"id"`
	Name       string          `json:"name"`
	Multiplier decimal.Decimal `json:"multiplier"`
	Polygon    [][]float64     `json:"polygon"`
	ExpiresAt  time.Time       `json:"expiresAt"`
}

type OperatingZone struct {
	ID      uuid.UUID   `json:"id"`
	Name    string      `json:"name"`
	Polygon [][]float64 `json:"polygon"`
	Active  bool        `json:"active"`
}
