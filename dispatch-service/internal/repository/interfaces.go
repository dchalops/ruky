package repository

import (
	"context"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/ruky-ec/dispatch-service/internal/domain"
	"github.com/shopspring/decimal"
)

// ── Quote Repository ────────────────────────────────────────────────

type QuoteRepository interface {
	// Create inserts a dispatch quote within the given tx.
	Create(ctx context.Context, tx pgx.Tx, quote *domain.DispatchQuote) error

	// GetByID returns a quote by ID. Returns nil if not found.
	GetByID(ctx context.Context, id uuid.UUID) (*domain.DispatchQuote, error)

	// GetByIDForUpdate returns a quote locked with FOR UPDATE.
	GetByIDForUpdate(ctx context.Context, tx pgx.Tx, id uuid.UUID) (*domain.DispatchQuote, error)
}

// ── Request Repository ──────────────────────────────────────────────

type RequestRepository interface {
	// Create inserts a dispatch request within the given tx.
	Create(ctx context.Context, tx pgx.Tx, req *domain.DispatchRequest) error

	// GetByID returns a request by ID. Returns nil if not found.
	GetByID(ctx context.Context, id uuid.UUID) (*domain.DispatchRequest, error)

	// GetByIDForUpdate returns a request locked with FOR UPDATE.
	GetByIDForUpdate(ctx context.Context, tx pgx.Tx, id uuid.UUID) (*domain.DispatchRequest, error)

	// UpdateStatus atomically updates the status and optional extra fields.
	UpdateStatus(ctx context.Context, tx pgx.Tx, id uuid.UUID, status domain.DispatchRequestStatus, fields map[string]interface{}) error

	// CompareAndSetStatus moves the request from -> to (plus optional extra
	// fields) only if its current status is still from. Returns false when the
	// status had already changed (e.g. another instance won the race).
	CompareAndSetStatus(ctx context.Context, tx pgx.Tx, id uuid.UUID, from, to domain.DispatchRequestStatus, fields map[string]interface{}) (bool, error)

	// ListDueScheduled returns the IDs of SCHEDULED requests whose scheduled_at
	// is <= dueBefore, oldest first, at most limit.
	ListDueScheduled(ctx context.Context, dueBefore time.Time, limit int) ([]uuid.UUID, error)

	// List returns one page of requests (newest first) plus the total count.
	List(ctx context.Context, filter RequestListFilter) ([]*domain.DispatchRequest, int, error)

	// GetByIdempotencyKey returns a request by its idempotency key.
	GetByIdempotencyKey(ctx context.Context, key string) (*domain.DispatchRequest, error)

	// UpdateDestination applies a confirmed destination change (override point,
	// address and re-quoted fare) within the given tx.
	UpdateDestination(ctx context.Context, tx pgx.Tx, id uuid.UUID, lat, lng float64, address string, finalFare decimal.Decimal) error

	// GetActiveByDriver returns the request the driver is currently committed to
	// (ASSIGNED, DRIVER_ARRIVED or ON_TRIP). Returns nil if none.
	GetActiveByDriver(ctx context.Context, driverID uuid.UUID) (*domain.DispatchRequest, error)
}

// ── Driver board (offers polling + scheduled reservations) ──────────

type DriverBoardRepository interface {
	// ListPendingOffersForDriver: PENDING, not expired offers of SEARCHING requests.
	ListPendingOffersForDriver(ctx context.Context, driverID uuid.UUID, now time.Time) ([]*domain.DriverOffer, error)
	// ListAvailableScheduled: SCHEDULED requests nobody took, pickup after `after`.
	ListAvailableScheduled(ctx context.Context, after time.Time, limit int) ([]*domain.DispatchRequest, error)
	// ListReservedByDriver: SCHEDULED requests the driver took.
	ListReservedByDriver(ctx context.Context, driverID uuid.UUID) ([]*domain.DispatchRequest, error)
	// Reserve records the driver's reservation; false if already taken.
	Reserve(ctx context.Context, tx pgx.Tx, requestID, driverID uuid.UUID, at time.Time) (bool, error)
	// ReleaseReservation removes it; false if it was not the driver's.
	ReleaseReservation(ctx context.Context, tx pgx.Tx, requestID, driverID uuid.UUID) (bool, error)
	// GetReservation returns the driver who took the request (nil if none).
	GetReservation(ctx context.Context, requestID uuid.UUID) (*uuid.UUID, error)
	// HasReservationNear: another taken ride within ±window of at.
	HasReservationNear(ctx context.Context, driverID, requestID uuid.UUID, at time.Time, window time.Duration) (bool, error)
}

// ── Offer Repository ────────────────────────────────────────────────

type OfferRepository interface {
	// Create inserts a dispatch offer within the given tx.
	Create(ctx context.Context, tx pgx.Tx, offer *domain.DispatchOffer) error

	// GetByID returns an offer by ID. Returns nil if not found.
	GetByID(ctx context.Context, id uuid.UUID) (*domain.DispatchOffer, error)

	// UpdateStatus atomically updates the offer status.
	UpdateStatus(ctx context.Context, tx pgx.Tx, id uuid.UUID, status domain.OfferStatus) error

	// RespondIfPending moves a PENDING offer to the given status (compare-and-set).
	// Returns false when the offer was no longer PENDING.
	RespondIfPending(ctx context.Context, tx pgx.Tx, id uuid.UUID, status domain.OfferStatus, reason *string) (bool, error)

	// SetStatusForDriver updates the offer of a driver for a request regardless of
	// its current status (used when an assigned driver cancels).
	SetStatusForDriver(ctx context.Context, tx pgx.Tx, requestID, driverID uuid.UUID, status domain.OfferStatus, reason string) error

	// GetPendingByRequestID returns all pending offers for a request.
	GetPendingByRequestID(ctx context.Context, requestID uuid.UUID) ([]*domain.DispatchOffer, error)

	// GetByRequestAndDriver returns an offer for a specific request and driver.
	GetByRequestAndDriver(ctx context.Context, requestID, driverID uuid.UUID) (*domain.DispatchOffer, error)

	// ExpirePendingOffers expires all pending offers for a request.
	ExpirePendingOffers(ctx context.Context, requestID uuid.UUID) error
}

// ── State Log Repository ────────────────────────────────────────────

type StateLogRepository interface {
	// Insert records a state transition.
	Insert(ctx context.Context, tx pgx.Tx, log *domain.DispatchStateLog) error
}

// ── Outbox Repository ───────────────────────────────────────────────

type OutboxRepository interface {
	// Insert adds an outbox event within the given tx.
	Insert(ctx context.Context, tx pgx.Tx, evt *domain.OutboxEvent) error

	// ClaimBatch atomically claims a batch of PENDING events.
	ClaimBatch(ctx context.Context, batchSize int, workerID string) ([]*domain.OutboxEvent, error)

	// MarkProcessed marks an event as PROCESSED.
	MarkProcessed(ctx context.Context, id int64) error

	// MarkFailed records a failure and schedules retry or dead letter.
	MarkFailed(ctx context.Context, id int64, attempts int, lastError string, maxAttempts int) error

	// OldestPendingAge returns the age in seconds of the oldest PENDING event.
	OldestPendingAge(ctx context.Context) (float64, error)

	// CleanupProcessed deletes events processed more than 7 days ago.
	CleanupProcessed(ctx context.Context) (int64, error)
}

// ── Admin (back-office) queries ─────────────────────────────────────

// RequestListFilter selects requests for the admin and passenger lists
// (newest first).
type RequestListFilter struct {
	PassengerID *uuid.UUID                     // nil = any passenger
	Statuses    []domain.DispatchRequestStatus // empty = all
	Limit       int
	Offset      int
}

type AdminRepository interface {
	// ListRequests returns one page of requests plus the total matching count.
	ListRequests(ctx context.Context, filter RequestListFilter) ([]*domain.DispatchRequest, int, error)

	// Metrics computes dispatch KPIs; windowed figures use events after since.
	Metrics(ctx context.Context, since time.Time) (*domain.DispatchMetrics, error)
}

// ── Transaction Manager ─────────────────────────────────────────────

type TxManager interface {
	Begin(ctx context.Context) (pgx.Tx, error)
}
