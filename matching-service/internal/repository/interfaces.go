package repository

import (
	"context"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/ruky-app/matching-service/internal/domain"
)

// ── Assignment Repository ──────────────────────────────────────────

type AssignmentRepository interface {
	Create(ctx context.Context, tx pgx.Tx, a *domain.Assignment) error
	FindByBookingID(ctx context.Context, bookingID uuid.UUID) (*domain.Assignment, error)
	FindByTripInstance(ctx context.Context, tripInstanceID uuid.UUID) ([]*domain.Assignment, error)
	UpdateForReassign(ctx context.Context, tx pgx.Tx, id uuid.UUID, newTripID uuid.UUID, reassignedBy uuid.UUID) error
	CountByTripInstance(ctx context.Context, tripInstanceID uuid.UUID) (int, error)
}

// ── Assignment Attempt Repository ──────────────────────────────────

type AssignmentAttemptRepository interface {
	Insert(ctx context.Context, tx pgx.Tx, a *domain.AssignmentAttempt) error
}

// ── Audit Log Repository ───────────────────────────────────────────

type AuditLogRepository interface {
	Insert(ctx context.Context, tx pgx.Tx, log *domain.MatchingAuditLog) error
	FindByBookingID(ctx context.Context, bookingID uuid.UUID) ([]*domain.MatchingAuditLog, error)
}

// ── Trip Instance Repository ───────────────────────────────────────

type TripInstanceRepository interface {
	FindForUpdate(ctx context.Context, tx pgx.Tx, scheduleID uuid.UUID, date time.Time) (*domain.TripInstance, error)
	Create(ctx context.Context, tx pgx.Tx, t *domain.TripInstance) error
	IncrementPassengers(ctx context.Context, tx pgx.Tx, tripID uuid.UUID, seats int) error
	DecrementPassengers(ctx context.Context, tx pgx.Tx, tripID uuid.UUID, seats int) error
	FindByID(ctx context.Context, id uuid.UUID) (*domain.TripInstance, error)
	FindByIDForUpdate(ctx context.Context, tx pgx.Tx, id uuid.UUID) (*domain.TripInstance, error)
}

// ── Vehicle Reservations ──────────────────────────────────────────
// A vehicle+driver handed to booking-service for a schedule+date is recorded
// as a trip_instances row (booking-service owns the actual trip and seats),
// so later lookups reuse it and overlapping schedules exclude it.

type VehicleReservation struct {
	ID            uuid.UUID
	RouteID       uuid.UUID
	ScheduleID    uuid.UUID
	VehicleID     uuid.UUID
	DriverID      uuid.UUID
	DepartureDate time.Time
	DepartureTime string // "HH:MM:SS"
	Capacity      int
}

type VehicleReservationRepository interface {
	// FindReservations lists active vehicle assignments for schedule+date.
	FindReservations(ctx context.Context, scheduleID uuid.UUID, date time.Time) ([]VehicleReservation, error)
	CreateReservation(ctx context.Context, r *VehicleReservation) error
	// ListBusyAssignees returns vehicles and drivers already assigned to an
	// active trip on date whose departure is within window of departure
	// ("HH:MM:SS"). Used to avoid double-booking a driver/vehicle.
	ListBusyAssignees(ctx context.Context, date time.Time, departure string, window time.Duration) (vehicleIDs, driverIDs []uuid.UUID, err error)
}

// ── Outbox Repository ──────────────────────────────────────────────

type OutboxRepository interface {
	Insert(ctx context.Context, tx pgx.Tx, evt *domain.OutboxEvent) error
	ClaimBatch(ctx context.Context, batchSize int, workerID string) ([]*domain.OutboxEvent, error)
	MarkProcessed(ctx context.Context, id int64) error
	MarkFailed(ctx context.Context, id int64, attempts int, lastError string, maxAttempts int) error
	OldestPendingAge(ctx context.Context) (float64, error)
	CleanupProcessed(ctx context.Context) (int64, error)
}

// ── Idempotency Repository ─────────────────────────────────────────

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

// ── Lock Manager ────────────────────────────────────────────────────

type LockManager interface {
	Acquire(ctx context.Context, key string, ttl time.Duration, maxRetries int, baseDelay, maxDelay time.Duration) (token string, err error)
	Release(ctx context.Context, key string, token string) error
}

// ── Transaction Manager ─────────────────────────────────────────────

type TxManager interface {
	Begin(ctx context.Context) (pgx.Tx, error)
}

// ── External Clients ────────────────────────────────────────────────

// VehicleResult is catalog's vehicle availability answer. Capacity is the
// number of seats sellable on the trip (vehicle capacity bounded by the
// schedule's configured capacity).
type VehicleResult struct {
	VehicleID       uuid.UUID `json:"vehicleId"`
	DriverID        uuid.UUID `json:"driverId"`
	Capacity        int       `json:"capacity"`
	VehicleCapacity int       `json:"vehicleCapacity,omitempty"`
	Plate           string    `json:"plate,omitempty"`
	DepartureTime   string    `json:"departureTime,omitempty"`
}
