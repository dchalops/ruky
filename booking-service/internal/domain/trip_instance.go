package domain

import (
	"time"

	"github.com/google/uuid"
)

// ── Trip Status ─────────────────────────────────────────────────────

type TripStatus string

const (
	TripScheduled  TripStatus = "SCHEDULED"
	TripOpen       TripStatus = "OPEN"
	TripLocked     TripStatus = "LOCKED"
	TripInProgress TripStatus = "IN_PROGRESS"
	TripCompleted  TripStatus = "COMPLETED"
	TripCancelled  TripStatus = "CANCELLED"
)

var tripTransitions = map[TripStatus][]TripStatus{
	TripScheduled:  {TripOpen, TripCancelled},
	TripOpen:       {TripOpen, TripLocked, TripCancelled},
	TripLocked:     {TripInProgress, TripCancelled},
	TripInProgress: {TripCompleted, TripCancelled},
	// COMPLETED and CANCELLED are terminal
}

func (s TripStatus) CanTransitionTo(target TripStatus) bool {
	allowed, ok := tripTransitions[s]
	if !ok {
		return false
	}
	for _, a := range allowed {
		if a == target {
			return true
		}
	}
	return false
}

func (s TripStatus) IsTerminal() bool {
	return s == TripCompleted || s == TripCancelled
}

func (s TripStatus) AcceptsBookings() bool {
	return s == TripScheduled || s == TripOpen
}

// ── Trip Instance Entity ────────────────────────────────────────────

type TripInstance struct {
	ID              uuid.UUID  `json:"id"`
	RouteID         uuid.UUID  `json:"routeId"`
	ScheduleID      uuid.UUID  `json:"scheduleId"`
	VehicleID       *uuid.UUID `json:"vehicleId,omitempty"`
	DriverID        *uuid.UUID `json:"driverId,omitempty"`
	DepartureDate   time.Time  `json:"departureDate"`
	DepartureTime   time.Time  `json:"departureTime"`
	Status          TripStatus `json:"status"`
	PassengersCount int        `json:"passengersCount"`
	Capacity        int        `json:"capacity"`
	LockedAt        *time.Time `json:"lockedAt,omitempty"`
	StartedAt       *time.Time `json:"startedAt,omitempty"`
	CompletedAt     *time.Time `json:"completedAt,omitempty"`
	CancelledAt     *time.Time `json:"cancelledAt,omitempty"`
	CancelReason    *string    `json:"cancelReason,omitempty"`
	CreatedAt       time.Time  `json:"createdAt"`
	UpdatedAt       time.Time  `json:"updatedAt"`
}

func (t *TripInstance) AvailableSeats() int {
	return t.Capacity - t.PassengersCount
}

// ServiceLocation is the operating time zone (Quito, Ecuador: UTC-5, no DST).
// trip_instances.departure_date/departure_time are wall-clock values in this zone.
var ServiceLocation = time.FixedZone("America/Guayaquil", -5*60*60)

// DepartureDateTime combines departure_date and departure_time as an instant
// in the service time zone.
func (t *TripInstance) DepartureDateTime() time.Time {
	return time.Date(
		t.DepartureDate.Year(), t.DepartureDate.Month(), t.DepartureDate.Day(),
		t.DepartureTime.Hour(), t.DepartureTime.Minute(), t.DepartureTime.Second(), 0,
		ServiceLocation,
	)
}

// HasUnit reports whether a driver (with its vehicle) took this trip. Trips
// without a unit are the schedule's waiting pool: passengers booked a place
// but have no vehicle nor seat number yet.
func (t *TripInstance) HasUnit() bool { return t.DriverID != nil }

// Cancel / booking-cancellation reasons of the driver-application model.
const (
	// ReasonNoUnitAvailable: no driver took the schedule before the deadline.
	ReasonNoUnitAvailable = "NO_UNIT_AVAILABLE"
	// ReasonDriverWithdrew: the driver withdrew an application without passengers.
	ReasonDriverWithdrew = "DRIVER_WITHDREW"
	// ReasonTripNotStarted: the driver never started the trip
	// (TRIP_START_GRACE_MINUTES after departure); bookings refunded in full.
	ReasonTripNotStarted = "TRIP_NOT_STARTED"
)

// ReasonMinPassengersNotMet is the cancel_reason of trips that did not reach
// their route's minimum passengers by the check time.
const ReasonMinPassengersNotMet = "MIN_PASSENGERS_NOT_MET"

// IsAssignedDriver reports whether userID is the trip's assigned driver.
func (t *TripInstance) IsAssignedDriver(userID uuid.UUID) bool {
	return t.DriverID != nil && *t.DriverID == userID
}

// IsActive reports whether the trip is still operable (not completed/cancelled).
func (s TripStatus) IsActive() bool { return !s.IsTerminal() }
