package repository

import (
	"context"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/ruky-app/booking-service/internal/domain"
	"github.com/shopspring/decimal"
)

// ── Booking Repository ──────────────────────────────────────────────

type BookingRepository interface {
	// Create inserts a booking within the given tx.
	Create(ctx context.Context, tx pgx.Tx, b *domain.Booking) error

	// FindByID returns a booking by ID. Returns nil if not found.
	FindByID(ctx context.Context, id uuid.UUID) (*domain.Booking, error)

	// FindByIDForUpdate returns a booking locked with FOR UPDATE.
	FindByIDForUpdate(ctx context.Context, tx pgx.Tx, id uuid.UUID) (*domain.Booking, error)

	// FindDuplicate checks if user has an active booking for the same trip.
	FindDuplicate(ctx context.Context, userID, routeID, scheduleID uuid.UUID, date time.Time) (bool, error)

	// UpdateStatus atomically transitions status using CAS.
	// Returns the updated booking, or error if CAS fails.
	UpdateStatus(ctx context.Context, tx pgx.Tx, id uuid.UUID, fromStatus, toStatus domain.BookingStatus) (*domain.Booking, error)

	// SetPaymentID sets the payment reference.
	SetPaymentID(ctx context.Context, tx pgx.Tx, bookingID, paymentID uuid.UUID) error

	// FindActiveByTripInstance returns all active bookings for a trip.
	FindActiveByTripInstance(ctx context.Context, tx pgx.Tx, tripInstanceID uuid.UUID) ([]*domain.Booking, error)

	// MoveToTrip moves a waiting-pool booking to the trip of the unit that took the schedule.
	MoveToTrip(ctx context.Context, tx pgx.Tx, bookingID, tripInstanceID uuid.UUID) error

	// FindByUserPaginated returns bookings for a user with pagination.
	FindByUserPaginated(ctx context.Context, userID uuid.UUID, offset, limit int) ([]*domain.Booking, int, error)

	// FindViewByID returns a booking joined with its trip data. Returns nil if not found.
	FindViewByID(ctx context.Context, id uuid.UUID) (*domain.BookingView, error)

	// List returns bookings (joined with trip data) matching the filter, plus the total count.
	List(ctx context.Context, filter BookingFilter, offset, limit int) ([]*domain.BookingView, int, error)

	// Count returns how many bookings match the filter.
	Count(ctx context.Context, filter BookingFilter) (int, error)
	// RoutePassengers lists the distinct passengers with an active booking
	// on a route and service date (optionally one schedule): audience of the
	// panel's announcements.
	RoutePassengers(ctx context.Context, routeID uuid.UUID, date time.Time, scheduleID *uuid.UUID) ([]uuid.UUID, error)

	// ListByTripInstance returns every (non-deleted) booking of a trip, any status,
	// ordered by creation time.
	ListByTripInstance(ctx context.Context, tripInstanceID uuid.UUID) ([]*domain.Booking, error)

	// FindDriverArrivedAtByBookings returns, per booking, the latest DRIVER_ARRIVED timestamp.
	FindDriverArrivedAtByBookings(ctx context.Context, bookingIDs []uuid.UUID) (map[uuid.UUID]time.Time, error)

	// InsertStateLog records a state transition.
	InsertStateLog(ctx context.Context, tx pgx.Tx, log *domain.BookingStateLog) error

	// InsertCancellation records cancellation details.
	InsertCancellation(ctx context.Context, tx pgx.Tx, c *domain.Cancellation) error

	// FindDriverArrivedAt returns the timestamp when DRIVER_ARRIVED was logged.
	FindDriverArrivedAt(ctx context.Context, bookingID uuid.UUID) (*time.Time, error)

	// FindPendingPaymentBefore returns PENDING_PAYMENT bookings created before
	// `before` (oldest first, at most `limit`).
	FindPendingPaymentBefore(ctx context.Context, before time.Time, limit int) ([]*domain.Booking, error)
}

// BookingFilter narrows booking listings. Nil/empty fields are ignored.
type BookingFilter struct {
	UserID   *uuid.UUID
	DriverID *uuid.UUID // trip_instances.driver_id (staff only)
	VehicleID *uuid.UUID // trip_instances.vehicle_id (staff only)
	Statuses []domain.BookingStatus
	DateFrom *time.Time // departure_date >= DateFrom
	DateTo   *time.Time // departure_date <= DateTo
	Search   string     // prefix match on booking ID (text)
	SortDesc bool       // order by created_at DESC when true

	CreatedFrom *time.Time // b.created_at >= CreatedFrom
	CreatedTo   *time.Time // b.created_at <  CreatedTo
}

// ── Trip Repository ─────────────────────────────────────────────────

type TripRepository interface {
	// FindForUpdate tries SELECT FOR UPDATE NOWAIT on the oldest bookable trip
	// WITH A UNIT (driver applied) for the given schedule+date with at least
	// `seats` free seats (nil → the passenger goes to the waiting pool).
	FindForUpdate(ctx context.Context, tx pgx.Tx, scheduleID uuid.UUID, date time.Time, seats int) (*domain.TripInstance, error)

	// ListBookableUnits lists the bookable trips with a unit and at least one
	// free seat for schedule+date, oldest first (seat map).
	ListBookableUnits(ctx context.Context, scheduleID uuid.UUID, date time.Time) ([]*domain.TripInstance, error)

	// ListUnitTrips lists the non-cancelled trips with a unit for schedule+date.
	ListUnitTrips(ctx context.Context, scheduleID uuid.UUID, date time.Time) ([]*domain.TripInstance, error)

	// FindPending returns the schedule+date waiting pool (trip without unit,
	// SCHEDULED/OPEN). FindPendingForUpdate locks it.
	FindPending(ctx context.Context, scheduleID uuid.UUID, date time.Time) (*domain.TripInstance, error)
	FindPendingForUpdate(ctx context.Context, tx pgx.Tx, scheduleID uuid.UUID, date time.Time) (*domain.TripInstance, error)

	// ListPendingNeedingUnitNotice lists waiting pools with passengers that
	// depart after `after` and were never notified to drivers, or gained
	// passengers since a notice older than `renotifyBefore`.
	ListPendingNeedingUnitNotice(ctx context.Context, after, renotifyBefore time.Time, limit int) ([]*domain.TripInstance, error)

	// ListPendingWithPassengers lists waiting pools with passengers for date
	// departing after `after` (alternatives offered to drivers).
	ListPendingWithPassengers(ctx context.Context, date time.Time, after time.Time) ([]*domain.TripInstance, error)

	// MarkUnitRequestNotified records a "unit needed" notice to drivers.
	MarkUnitRequestNotified(ctx context.Context, tx pgx.Tx, id uuid.UUID, passengers int, at time.Time) error

	// OccupiedSeats lists the numbered seats sold on a trip (tx may be nil).
	OccupiedSeats(ctx context.Context, tx pgx.Tx, tripID uuid.UUID) ([]int, error)
	// FindNotStarted lists trips still waiting to start (SCHEDULED, OPEN,
	// LOCKED) whose departure is at or before `departedBefore`.
	FindNotStarted(ctx context.Context, departedBefore time.Time, limit int) ([]*domain.TripInstance, error)
	// FindDueDepartureNotice lists units (with driver, not closed) whose
	// departure is in (now-window, now] and whose passengers were not told
	// yet how long the driver waits.
	FindDueDepartureNotice(ctx context.Context, now time.Time, window time.Duration, limit int) ([]*domain.TripInstance, error)
	// MarkDepartureNotified sets departure_notice_at once; false if it was set.
	MarkDepartureNotified(ctx context.Context, tx pgx.Tx, id uuid.UUID, at time.Time) (bool, error)
	// SeatsByBooking returns the seat numbers of each booking on a trip.
	SeatsByBooking(ctx context.Context, tripID uuid.UUID) (map[uuid.UUID][]int, error)

	// ReserveSeats stores the booking's seats; a seat already sold on the trip
	// returns domain.ErrSeatsUnavailable.
	ReserveSeats(ctx context.Context, tx pgx.Tx, tripID, bookingID uuid.UUID, seats []int) error

	// ReleaseBookingSeats frees the booking's seats (it no longer holds a place).
	ReleaseBookingSeats(ctx context.Context, tx pgx.Tx, bookingID uuid.UUID) error

	// FindDueMinPassengersCheck lists SCHEDULED/OPEN trips not yet checked
	// whose departure (service time zone) is at or before `until`.
	FindDueMinPassengersCheck(ctx context.Context, until time.Time, limit int) ([]*domain.TripInstance, error)

	// MarkMinPassengersChecked records that the trip reached its minimum.
	MarkMinPassengersChecked(ctx context.Context, tx pgx.Tx, id uuid.UUID, at time.Time) error

	// GetMinState returns when the trip was confirmed (min check passed or
	// driver accepted) and when the driver was asked to decide; tx may be nil.
	GetMinState(ctx context.Context, tx pgx.Tx, id uuid.UUID) (*MinState, error)

	// MarkMinDecisionRequested records that the driver was asked to confirm a
	// trip below the minimum.
	MarkMinDecisionRequested(ctx context.Context, tx pgx.Tx, id uuid.UUID, at time.Time) error

	// SetMinDecision stores the driver's answer (ACCEPTED | DECLINED).
	SetMinDecision(ctx context.Context, tx pgx.Tx, id uuid.UUID, decision string) error

	// HasConfirmedTrip reports whether schedule+date has a running trip that
	// already passed the minimum-passengers check.
	HasConfirmedTrip(ctx context.Context, scheduleID uuid.UUID, date time.Time) (bool, error)

	// FindByID returns a trip by ID.
	FindByID(ctx context.Context, id uuid.UUID) (*domain.TripInstance, error)

	// FindByIDForUpdate returns a trip locked with FOR UPDATE.
	FindByIDForUpdate(ctx context.Context, tx pgx.Tx, id uuid.UUID) (*domain.TripInstance, error)

	// Create inserts a new trip_instance within tx.
	Create(ctx context.Context, tx pgx.Tx, t *domain.TripInstance) error

	// IncrementPassengers atomically adds seats to passengers_count.
	IncrementPassengers(ctx context.Context, tx pgx.Tx, tripID uuid.UUID, seats int) error

	// DecrementPassengers atomically subtracts seats from passengers_count (min 0).
	DecrementPassengers(ctx context.Context, tx pgx.Tx, tripID uuid.UUID, seats int) error

	// UpdateStatus atomically transitions the trip status using CAS.
	UpdateStatus(ctx context.Context, tx pgx.Tx, id uuid.UUID, fromStatus, toStatus domain.TripStatus) error

	// UpdateDriver updates vehicle and driver assignment.
	UpdateDriver(ctx context.Context, tx pgx.Tx, id uuid.UUID, vehicleID, driverID uuid.UUID) error

	// SetStartedAt marks the trip as started.
	SetStartedAt(ctx context.Context, tx pgx.Tx, id uuid.UUID, startedAt time.Time) error

	// SetCompletedAt marks the trip as completed.
	SetCompletedAt(ctx context.Context, tx pgx.Tx, id uuid.UUID, completedAt time.Time) error

	// SetCancelled marks the trip as cancelled.
	SetCancelled(ctx context.Context, tx pgx.Tx, id uuid.UUID, reason string, cancelledAt time.Time) error

	// SetLockedAt records when seat sales were closed.
	SetLockedAt(ctx context.Context, tx pgx.Tx, id uuid.UUID, lockedAt time.Time) error

	// FindByDriver returns the driver's trips with departure_date in [from, to], ordered by departure.
	FindByDriver(ctx context.Context, driverID uuid.UUID, from, to time.Time) ([]*domain.TripInstance, error)

	// FindNextForDriver returns the driver's current or next trip: IN_PROGRESS first,
	// then LOCKED, then the earliest SCHEDULED/OPEN trip departing at or after notBefore
	// (wall-clock in the service time zone). Returns nil if none.
	FindNextForDriver(ctx context.Context, driverID uuid.UUID, notBefore time.Time) (*domain.TripInstance, error)

	// FindActiveForDriver returns the driver's IN_PROGRESS (else LOCKED) trip, or nil.
	FindActiveForDriver(ctx context.Context, driverID uuid.UUID) (*domain.TripInstance, error)

	// InsertStopEvent records an ARRIVED/DEPARTED event within tx.
	InsertStopEvent(ctx context.Context, tx pgx.Tx, evt *domain.TripStopEvent) error

	// ListStopEvents returns the trip's stop events ordered by created_at.
	ListStopEvents(ctx context.Context, tripInstanceID uuid.UUID) ([]*domain.TripStopEvent, error)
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

	// ExistsSince reports whether an event of eventType for aggregateID, whose
	// payload driverId equals driverID, was written at or after `since`.
	ExistsSince(ctx context.Context, tx pgx.Tx, aggregateID uuid.UUID, eventType, driverID string, since time.Time) (bool, error)
}

// ── Idempotency Repository ──────────────────────────────────────────

type IdempotencyRepository interface {
	// Get retrieves a cached idempotency response.
	Get(ctx context.Context, key string) (*IdempotencyEntry, error)

	// Create inserts a new PROCESSING entry.
	Create(ctx context.Context, key string, userID uuid.UUID, requestHash string) error

	// SetCompleted stores the response for a completed request.
	SetCompleted(ctx context.Context, key string, statusCode int, body []byte) error

	// SetFailed marks an entry as failed (allows retry).
	SetFailed(ctx context.Context, key string, statusCode int, body []byte) error

	// CleanupExpired removes expired entries.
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

// ── External clients ────────────────────────────────────────────────

type FareQuote struct {
	ID        uuid.UUID       `json:"id"`
	RouteID   uuid.UUID       `json:"routeId"`
	Seats     int             `json:"seats"`
	Total     decimal.Decimal `json:"total"`
	Currency  string          `json:"currency"`
	ExpiresAt time.Time       `json:"expiresAt"`
}

type MatchResult struct {
	VehicleID uuid.UUID `json:"vehicleId"`
	DriverID  uuid.UUID `json:"driverId"`
	Capacity  int       `json:"capacity"`
}

// MinState is the minimum-passengers state of a trip.
type MinState struct {
	CheckedAt           *time.Time // confirmed (minimum reached, late take or driver accepted)
	DecisionRequestedAt *time.Time // driver asked to confirm a trip below the minimum
	Decision            *string    // ACCEPTED | DECLINED
}
