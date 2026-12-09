package dto

import "github.com/google/uuid"

type CreateBookingRequest struct {
	RouteID    uuid.UUID `json:"routeId" validate:"required"`
	ScheduleID uuid.UUID `json:"scheduleId" validate:"required"`
	Date       string    `json:"date" validate:"required"` // YYYY-MM-DD
	Seats      int       `json:"seats" validate:"required,min=1,max=4"`
	// Optional chosen seats (1..capacity, as many as seats). Omitted → the
	// lowest free seats are assigned.
	SeatNumbers []int `json:"seatNumbers,omitempty" validate:"omitempty,max=4,dive,min=1,max=60"`
	// Optional unit chosen in the seat map (a driver's trip).
	TripInstanceID  *uuid.UUID `json:"tripInstanceId,omitempty"`
	PickupStopID    uuid.UUID  `json:"pickupStopId" validate:"required"`
	DropoffStopID   uuid.UUID  `json:"dropoffStopId" validate:"required"`
	FareQuoteID     uuid.UUID  `json:"fareQuoteId" validate:"required"`
	PaymentMethodID uuid.UUID  `json:"paymentMethodId" validate:"required"`
	PassengerNotes  *string    `json:"passengerNotes,omitempty" validate:"omitempty,max=500"`
	// Bank transfer (paymentMethodId = transfer id): the transfer number
	// and/or the receipt uploaded to POST /payments/transfer-receipts.
	TransferReference *string `json:"transferReference,omitempty" validate:"omitempty,max=60"`
	TransferReceiptID *string `json:"transferReceiptId,omitempty" validate:"omitempty,max=80"`
}

type CancelBookingRequest struct {
	Reason string `json:"reason" validate:"required,min=1,max=500"`
}

type TriggerSOSRequest struct {
	Lat     *float64 `json:"lat,omitempty" validate:"omitempty,latitude"`
	Lng     *float64 `json:"lng,omitempty" validate:"omitempty,longitude"`
	Message string   `json:"message,omitempty" validate:"omitempty,max=500"`
}

type MarkNoShowRequest struct {
	BookingID uuid.UUID `json:"bookingId" validate:"required"`
}

type BoardPassengerRequest struct {
	BookingID uuid.UUID `json:"bookingId" validate:"required"`
}

type PaginationQuery struct {
	Page    int `query:"page" validate:"omitempty,min=1"`
	PerPage int `query:"perPage" validate:"omitempty,min=1,max=100"`
}

type PaginatedResponse struct {
	Data interface{}    `json:"data"`
	Meta PaginationMeta `json:"meta"`
}

type PaginationMeta struct {
	Page    int `json:"page"`
	PerPage int `json:"perPage"`
	Total   int `json:"total"`
}
