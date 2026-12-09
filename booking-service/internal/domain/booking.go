package domain

import (
	"time"

	"github.com/google/uuid"
	"github.com/shopspring/decimal"
)

// ── Booking Status ──────────────────────────────────────────────────

type BookingStatus string

const (
	BookingPendingPayment BookingStatus = "PENDING_PAYMENT"
	BookingPaid           BookingStatus = "PAID"
	BookingAssigned       BookingStatus = "ASSIGNED"
	BookingDriverOnWay    BookingStatus = "DRIVER_ON_WAY"
	BookingDriverArrived  BookingStatus = "DRIVER_ARRIVED"
	BookingOnBoard        BookingStatus = "ON_BOARD"
	BookingCompleted      BookingStatus = "COMPLETED"
	BookingCancelledClient BookingStatus = "CANCELLED_CLIENT"
	BookingCancelledSystem BookingStatus = "CANCELLED_SYSTEM"
	BookingNoShow         BookingStatus = "NO_SHOW"
	BookingRefunded       BookingStatus = "REFUNDED"
)

// validTransitions defines the state machine for bookings (Sección 2 Prompt 4).
var validTransitions = map[BookingStatus][]BookingStatus{
	BookingPendingPayment: {BookingPaid, BookingCancelledSystem, BookingCancelledClient},
	BookingPaid:           {BookingAssigned, BookingCancelledClient, BookingCancelledSystem},
	BookingAssigned:       {BookingDriverOnWay, BookingCancelledClient, BookingCancelledSystem},
	BookingDriverOnWay:    {BookingDriverArrived, BookingCancelledClient, BookingCancelledSystem},
	BookingDriverArrived:  {BookingOnBoard, BookingNoShow, BookingCancelledClient},
	BookingOnBoard:        {BookingCompleted, BookingCancelledSystem},
	BookingCompleted:      {BookingRefunded},
	BookingCancelledClient: {BookingRefunded},
	BookingCancelledSystem: {BookingRefunded},
	// NO_SHOW and REFUNDED are terminal
}

func (s BookingStatus) CanTransitionTo(target BookingStatus) bool {
	allowed, ok := validTransitions[s]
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

// ActiveBookingStatuses are the non-terminal, non-cancelled statuses
// (the "ACTIVE" filter used by dashboards).
var ActiveBookingStatuses = []BookingStatus{
	BookingPendingPayment, BookingPaid, BookingAssigned,
	BookingDriverOnWay, BookingDriverArrived, BookingOnBoard,
}

// bookingProgression is the happy-path order of a shared-route booking.
var bookingProgression = []BookingStatus{
	BookingPendingPayment, BookingPaid, BookingAssigned,
	BookingDriverOnWay, BookingDriverArrived, BookingOnBoard, BookingCompleted,
}

// ForwardPath returns the successive statuses needed to move from s to target
// along the happy path (excluding s, including target), validating every step
// against the state machine. ok is false when target is not ahead of s.
func (s BookingStatus) ForwardPath(target BookingStatus) (path []BookingStatus, ok bool) {
	from, to := -1, -1
	for i, st := range bookingProgression {
		if st == s {
			from = i
		}
		if st == target {
			to = i
		}
	}
	if from < 0 || to <= from {
		return nil, false
	}
	prev := s
	for _, st := range bookingProgression[from+1 : to+1] {
		if !prev.CanTransitionTo(st) {
			return nil, false
		}
		path = append(path, st)
		prev = st
	}
	return path, true
}

func (s BookingStatus) IsTerminal() bool {
	switch s {
	case BookingNoShow, BookingRefunded, BookingCompleted:
		return true
	}
	return false
}

func (s BookingStatus) IsCancelled() bool {
	switch s {
	case BookingCancelledClient, BookingCancelledSystem, BookingRefunded, BookingNoShow:
		return true
	}
	return false
}

// ── Booking Entity ──────────────────────────────────────────────────

type Booking struct {
	ID              uuid.UUID       `json:"id"`
	TripInstanceID  uuid.UUID       `json:"tripInstanceId"`
	UserID          uuid.UUID       `json:"userId"`
	Seats           int             `json:"seats"`
	SeatNumbers     []int           `json:"seatNumbers,omitempty"`
	PickupStopID    uuid.UUID       `json:"pickupStopId"`
	DropoffStopID   uuid.UUID       `json:"dropoffStopId"`
	Status          BookingStatus   `json:"status"`
	LockedFare      decimal.Decimal `json:"lockedFare"`
	FinalFare       *decimal.Decimal `json:"finalFare,omitempty"`
	Currency        string          `json:"currency"`
	PaymentID       *uuid.UUID      `json:"paymentId,omitempty"`
	PassengerNotes  *string         `json:"passengerNotes,omitempty"`
	IdempotencyKey  *string         `json:"idempotencyKey,omitempty"`
	CreatedAt       time.Time       `json:"createdAt"`
	UpdatedAt       time.Time       `json:"updatedAt"`
	DeletedAt       *time.Time      `json:"deletedAt,omitempty"`
}

// ── Booking View (read model: booking + trip data) ──────────────────

type BookingView struct {
	Booking
	RouteID       uuid.UUID  `json:"routeId"`
	ScheduleID    uuid.UUID  `json:"scheduleId"`
	VehicleID     *uuid.UUID `json:"vehicleId,omitempty"`
	DriverID      *uuid.UUID `json:"driverId,omitempty"`
	DepartureDate string     `json:"departureDate"` // YYYY-MM-DD
	DepartureTime string     `json:"departureTime"` // HH:MM
	TripStatus    string     `json:"tripStatus"`
}

// ── Booking State Log ───────────────────────────────────────────────

type TriggeredBy string

const (
	TriggeredByClient TriggeredBy = "CLIENT"
	TriggeredBySystem TriggeredBy = "SYSTEM"
	TriggeredByAdmin  TriggeredBy = "ADMIN"
	TriggeredByDriver TriggeredBy = "DRIVER"
)

type BookingStateLog struct {
	ID          uuid.UUID   `json:"id"`
	BookingID   uuid.UUID   `json:"bookingId"`
	FromStatus  *string     `json:"fromStatus"`
	ToStatus    string      `json:"toStatus"`
	TriggeredBy TriggeredBy `json:"triggeredBy"`
	ActorID     *uuid.UUID  `json:"actorId"`
	Metadata    map[string]interface{} `json:"metadata"`
	CreatedAt   time.Time   `json:"createdAt"`
}

// ── Cancellation ────────────────────────────────────────────────────

type CancellationPolicy string

const (
	PolicyFullRefund       CancellationPolicy = "FULL_REFUND"
	PolicyPartial30PctFee  CancellationPolicy = "PARTIAL_REFUND_30PCT_FEE"
	PolicyNoRefund70PctFee CancellationPolicy = "NO_REFUND_70PCT_FEE"
	PolicyAdminForceRefund CancellationPolicy = "ADMIN_FORCE_REFUND"
	PolicyNoShow           CancellationPolicy = "NO_SHOW"
)

type Cancellation struct {
	ID            uuid.UUID          `json:"id"`
	BookingID     uuid.UUID          `json:"bookingId"`
	CancelledBy   string             `json:"cancelledBy"`
	Reason        string             `json:"reason"`
	PolicyApplied CancellationPolicy `json:"policyApplied"`
	RefundAmount  decimal.Decimal    `json:"refundAmount"`
	FeeCharged    decimal.Decimal    `json:"feeCharged"`
	CreatedAt     time.Time          `json:"createdAt"`
}

// ── Booking Result (returned by create_booking) ─────────────────────

type BookingResult struct {
	BookingID      uuid.UUID       `json:"bookingId"`
	TripInstanceID uuid.UUID       `json:"tripInstanceId"`
	VehicleID      *uuid.UUID      `json:"vehicleId,omitempty"`
	DriverID       *uuid.UUID      `json:"driverId,omitempty"`
	Status         BookingStatus   `json:"status"`
	SeatNumbers    []int           `json:"seatNumbers"`
	// PendingUnit: booked in the waiting pool — no vehicle nor seat yet.
	PendingUnit    bool            `json:"pendingUnit"`
	LockedFare     decimal.Decimal `json:"lockedFare"`
	Currency       string          `json:"currency"`
	DepartureDate  string          `json:"departureDate"`
	DepartureTime  string          `json:"departureTime"`
}

// ── Cancellation Result ─────────────────────────────────────────────

type CancellationResult struct {
	BookingID    uuid.UUID          `json:"bookingId"`
	Status       BookingStatus      `json:"status"`
	Policy       CancellationPolicy `json:"policy"`
	RefundAmount decimal.Decimal    `json:"refundAmount"`
	FeeCharged   decimal.Decimal    `json:"feeCharged"`
	Currency     string             `json:"currency"`
	Message      string             `json:"message"`
}

// ── No-Show Result ──────────────────────────────────────────────────

type NoShowResult struct {
	BookingID      uuid.UUID       `json:"bookingId"`
	Status         BookingStatus   `json:"status"`
	NoShowFee      decimal.Decimal `json:"noShowFee"`
	DriverEarning  decimal.Decimal `json:"driverEarning"`
	RefundToClient decimal.Decimal `json:"refundToClient"`
	WaitMinutes    float64         `json:"waitMinutes"`
}
