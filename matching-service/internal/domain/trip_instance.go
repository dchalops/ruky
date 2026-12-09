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
	CreatedAt       time.Time  `json:"createdAt"`
	UpdatedAt       time.Time  `json:"updatedAt"`
}

func (t *TripInstance) AvailableSeats() int {
	return t.Capacity - t.PassengersCount
}

func (t *TripInstance) DepartureDateTime() time.Time {
	return time.Date(
		t.DepartureDate.Year(), t.DepartureDate.Month(), t.DepartureDate.Day(),
		t.DepartureTime.Hour(), t.DepartureTime.Minute(), t.DepartureTime.Second(), 0,
		t.DepartureDate.Location(),
	)
}
