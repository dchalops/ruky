package domain

import (
	"time"

	"github.com/google/uuid"
)

// ── Stop events (driver progress along the route) ──────────────────

type StopEventType string

const (
	StopEventArrived  StopEventType = "ARRIVED"
	StopEventDeparted StopEventType = "DEPARTED"
)

// TripStopEvent records the driver arriving at / departing from a route stop
// during an IN_PROGRESS trip (table trip_stop_events).
type TripStopEvent struct {
	ID             uuid.UUID     `json:"id"`
	TripInstanceID uuid.UUID     `json:"tripInstanceId"`
	StopID         uuid.UUID     `json:"stopId"`
	Event          StopEventType `json:"event"`
	ActorID        *uuid.UUID    `json:"actorId,omitempty"`
	CreatedAt      time.Time     `json:"createdAt"`
}

// ── Catalog data (owned by catalog-service) ─────────────────────────

type RouteInfo struct {
	ID              uuid.UUID `json:"id"`
	Name            string    `json:"name"`
	OriginName      string    `json:"originName"`
	DestinationName string    `json:"destinationName"`
	ShortName       *string   `json:"shortName"`
	MinPassengers   *int      `json:"minPassengers"` // nil → TRIP_MIN_PASSENGERS_DEFAULT
}

type RouteStop struct {
	ID       uuid.UUID `json:"id"`
	Name     string    `json:"name"`
	Sequence int       `json:"sequence"`
	Lat      float64   `json:"lat"`
	Lng      float64   `json:"lng"`
	Address  *string   `json:"address,omitempty"`
}

type ScheduleInfo struct {
	ID            uuid.UUID `json:"id"`
	RouteID       uuid.UUID `json:"routeId"`
	DepartureTime string    `json:"departureTime"` // HH:mm (service time zone)
	Capacity      int       `json:"capacity"`
}

// ── Driver trip view (GET /trips/:id) ───────────────────────────────

// Driver-facing passenger statuses (simplified from BookingStatus).
const (
	PassengerPendingPayment = "PENDING_PAYMENT"
	PassengerConfirmed      = "CONFIRMED"
	PassengerBoarded        = "BOARDED"
	PassengerAlighted       = "ALIGHTED"
	PassengerNoShow         = "NO_SHOW"
)

// PassengerStatusFor maps a booking status to the simplified status shown in
// the driver app. Returns "" for bookings that must not be listed (cancelled).
func PassengerStatusFor(s BookingStatus) string {
	switch s {
	case BookingPendingPayment:
		return PassengerPendingPayment
	case BookingPaid, BookingAssigned, BookingDriverOnWay, BookingDriverArrived:
		return PassengerConfirmed
	case BookingOnBoard:
		return PassengerBoarded
	case BookingCompleted:
		return PassengerAlighted
	case BookingNoShow:
		return PassengerNoShow
	}
	return ""
}

// Stop progress statuses.
const (
	StopPending  = "PENDING"
	StopArrived  = "ARRIVED"
	StopDeparted = "DEPARTED"
)

type TripStopView struct {
	ID             uuid.UUID  `json:"id"`
	Name           string     `json:"name"`
	Lat            float64    `json:"lat"`
	Lng            float64    `json:"lng"`
	Order          int        `json:"order"` // catalog sequence
	Address        *string    `json:"address,omitempty"`
	Status         string     `json:"status"` // PENDING | ARRIVED | DEPARTED
	ArrivedAt      *time.Time `json:"arrivedAt,omitempty"`
	DepartedAt     *time.Time `json:"departedAt,omitempty"`
	BoardingCount  int        `json:"boardingCount"`  // seats boarding here
	AlightingCount int        `json:"alightingCount"` // seats alighting here
}

type TripPassengerView struct {
	BookingID         uuid.UUID     `json:"bookingId"`
	UserID            uuid.UUID     `json:"userId"`
	PassengerName     string        `json:"passengerName"`      // "Ana P." (user-service)
	PassengerAvatar   *string       `json:"passengerAvatarUrl"` // nil when unknown
	SeatNumbers       []int         `json:"seatNumbers"`        // empty in the waiting pool
	BoardingStopID    uuid.UUID     `json:"boardingStopId"`
	BoardingStopName  string        `json:"boardingStopName"`
	AlightingStopID   uuid.UUID     `json:"alightingStopId"`
	AlightingStopName string        `json:"alightingStopName"`
	Passengers        int           `json:"passengers"` // seats
	Status            string        `json:"status"`     // driver-facing, see PassengerStatusFor
	BookingStatus     BookingStatus `json:"bookingStatus"`
	ArrivedAt         *time.Time    `json:"arrivedAt,omitempty"` // when DRIVER_ARRIVED started (no-show timer)
	PassengerNotes    *string       `json:"passengerNotes,omitempty"`
}

type DriverTripView struct {
	ID               uuid.UUID           `json:"id"`
	RouteID          uuid.UUID           `json:"routeId"`
	RouteName        string              `json:"routeName"`
	ScheduleID       uuid.UUID           `json:"scheduleId"`
	VehicleID        *uuid.UUID          `json:"vehicleId,omitempty"`
	DriverID         *uuid.UUID          `json:"driverId,omitempty"`
	VehiclePlate     *string             `json:"vehiclePlate"`
	DepartureDate    string              `json:"departureDate"` // YYYY-MM-DD
	DepartureTime    string              `json:"departureTime"` // HH:MM
	Status           TripStatus          `json:"status"`
	PassengersCount  int                 `json:"passengersCount"`
	Capacity         int                 `json:"capacity"`
	StartedAt        *time.Time          `json:"startedAt,omitempty"`
	CompletedAt      *time.Time          `json:"completedAt,omitempty"`
	CurrentStopIndex *int                `json:"currentStopIndex"`
	StopsAvailable   bool                `json:"stopsAvailable"` // false when catalog-service was unreachable
	NoShowWaitMin    int                 `json:"noShowWaitMinutes"`
	Stops            []TripStopView      `json:"stops"`
	Passengers       []TripPassengerView `json:"passengers"`
}

// ── Driver work plan (next-trip / schedule) ─────────────────────────

type DriverTripSummary struct {
	TripInstanceID   uuid.UUID  `json:"tripInstanceId"`
	RouteID          uuid.UUID  `json:"routeId"`
	RouteName        string     `json:"routeName"`
	ScheduleID       uuid.UUID  `json:"scheduleId"`
	VehicleID        *uuid.UUID `json:"vehicleId,omitempty"`
	VehiclePlate     *string    `json:"vehiclePlate"`
	DepartureDate    string     `json:"departureDate"`
	DepartureTime    string     `json:"departureTime"`
	Status           TripStatus `json:"status"`
	PassengerCount   int        `json:"passengerCount"`
	TotalSeats       int        `json:"totalSeats"`
	BoardingStopName string     `json:"boardingStopName"` // first stop of the route
}
