package domain

import (
	"time"

	"github.com/google/uuid"
	"github.com/shopspring/decimal"
)

// DispatchRequestStatus represents the lifecycle state of a dispatch request.
type DispatchRequestStatus string

const (
	// StatusScheduled: booked for later (scheduled_at); no dispatch until the
	// activation job moves it to SEARCHING shortly before pickup time.
	StatusScheduled     DispatchRequestStatus = "SCHEDULED"
	StatusSearching     DispatchRequestStatus = "SEARCHING"
	StatusAssigned      DispatchRequestStatus = "ASSIGNED"
	StatusDriverArrived DispatchRequestStatus = "DRIVER_ARRIVED"
	StatusOnTrip        DispatchRequestStatus = "ON_TRIP"
	StatusCompleted     DispatchRequestStatus = "COMPLETED"
	StatusCancelled     DispatchRequestStatus = "CANCELLED"
)

// IsTerminal reports whether no further transitions are possible.
func (s DispatchRequestStatus) IsTerminal() bool {
	return s == StatusCompleted || s == StatusCancelled
}

// transitions is the dispatch request state machine (from -> allowed targets).
//
//	SCHEDULED      -> SEARCHING (activation job), CANCELLED (passenger, no fee)
//	SEARCHING      -> ASSIGNED, CANCELLED
//	ASSIGNED       -> DRIVER_ARRIVED, SEARCHING (driver backs out), CANCELLED
//	DRIVER_ARRIVED -> ON_TRIP, CANCELLED (no-show)
//	ON_TRIP        -> COMPLETED
var transitions = map[DispatchRequestStatus][]DispatchRequestStatus{
	StatusScheduled:     {StatusSearching, StatusCancelled},
	StatusSearching:     {StatusAssigned, StatusCancelled},
	StatusAssigned:      {StatusDriverArrived, StatusSearching, StatusCancelled},
	StatusDriverArrived: {StatusOnTrip, StatusCancelled},
	StatusOnTrip:        {StatusCompleted},
}

// CanTransitionTo reports whether s -> to is a valid state transition.
func (s DispatchRequestStatus) CanTransitionTo(to DispatchRequestStatus) bool {
	for _, t := range transitions[s] {
		if t == to {
			return true
		}
	}
	return false
}

// IsDriverActive reports whether a driver is currently committed to the request.
func (s DispatchRequestStatus) IsDriverActive() bool {
	return s == StatusAssigned || s == StatusDriverArrived || s == StatusOnTrip
}

// Actors that can trigger a state transition (dispatch_state_log.triggered_by,
// dispatch_requests.cancelled_by).
const (
	ActorClient = "CLIENT"
	ActorDriver = "DRIVER"
	ActorSystem = "SYSTEM"
)

// DispatchRequest represents a confirmed ride request.
type DispatchRequest struct {
	ID             uuid.UUID             `json:"id"`
	QuoteID        uuid.UUID             `json:"quote_id"`
	PassengerID    uuid.UUID             `json:"passenger_id"`
	DriverID       *uuid.UUID            `json:"driver_id,omitempty"`
	VehicleID      *uuid.UUID            `json:"vehicle_id,omitempty"`
	IdempotencyKey *string               `json:"idempotency_key,omitempty"`
	Status         DispatchRequestStatus `json:"status"`
	OriginLat      float64               `json:"origin_lat"`
	OriginLng      float64               `json:"origin_lng"`
	DestLat        float64               `json:"dest_lat"`
	DestLng        float64               `json:"dest_lng"`
	OriginAddress  string                `json:"origin_address"`
	DestAddress    string                `json:"dest_address"`
	Fare           decimal.Decimal       `json:"fare"`
	FinalFare      *decimal.Decimal      `json:"final_fare,omitempty"`
	// PromoDiscount: promotion voucher applied at completion; the driver
	// collects PayableFare - PromoDiscount and the platform pays the rest.
	PromoDiscount   decimal.Decimal  `json:"promo_discount"`
	Currency        string           `json:"currency"`
	DistanceKm      float64          `json:"distance_km"`
	DurationSeconds int              `json:"trip_duration_seconds"`
	PickupETASecs   int              `json:"pickup_eta_seconds"`
	ScheduledAt     *time.Time       `json:"scheduled_at"` // nil = on-demand
	CancelReason    *string          `json:"cancel_reason,omitempty"`
	CancelledBy     *string          `json:"cancelled_by,omitempty"`
	CancellationFee *decimal.Decimal `json:"cancellation_fee,omitempty"`
	PaymentMethodID *uuid.UUID       `json:"payment_method_id,omitempty"`
	PickupPolyline  *string          `json:"pickup_polyline,omitempty"`
	TripPolyline    *string          `json:"trip_polyline,omitempty"`
	AssignedAt      *time.Time       `json:"assigned_at,omitempty"`
	ArrivedAt       *time.Time       `json:"arrived_at,omitempty"`
	StartedAt       *time.Time       `json:"started_at,omitempty"`
	CompletedAt     *time.Time       `json:"completed_at,omitempty"`
	CancelledAt     *time.Time       `json:"cancelled_at,omitempty"`
	CreatedAt       time.Time        `json:"created_at"`
	UpdatedAt       time.Time        `json:"updated_at"`
}

// IsAssignedTo reports whether the given user is the assigned driver.
func (r *DispatchRequest) IsAssignedTo(driverID uuid.UUID) bool {
	return r.DriverID != nil && *r.DriverID == driverID
}

// PayableFare returns the fare the passenger pays on completion (ADR-008,
// upfront pricing): the quoted fare, or the re-quoted total if the passenger
// confirmed a destination change. Actual route distance/time never changes it.
func (r *DispatchRequest) PayableFare() decimal.Decimal {
	if r.FinalFare != nil && r.FinalFare.IsPositive() {
		return *r.FinalFare
	}
	return r.Fare
}
