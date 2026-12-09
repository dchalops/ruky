package dto

import "github.com/google/uuid"

type SharedQuoteRequest struct {
	RouteID            uuid.UUID `json:"routeId" validate:"required"`
	PickupStopID       uuid.UUID `json:"pickupStopId" validate:"required"`
	DropoffStopID      uuid.UUID `json:"dropoffStopId" validate:"required"`
	Seats              int       `json:"seats" validate:"required,min=1"`
	ExpectedPassengers int       `json:"expectedPassengers" validate:"required,min=1"`
	ScheduleID         uuid.UUID `json:"scheduleId" validate:"required"`
	Date               string    `json:"date" validate:"required"` // YYYY-MM-DD
}

type PrivateQuoteRequest struct {
	OriginLat         float64   `json:"originLat" validate:"required"`
	OriginLng         float64   `json:"originLng" validate:"required"`
	DestLat           float64   `json:"destLat" validate:"required"`
	DestLng           float64   `json:"destLng" validate:"required"`
	CategoryID        uuid.UUID `json:"categoryId" validate:"required"`
	DateTimeRequested string    `json:"dateTimeRequested" validate:"required"`
}

type ReconcileRequest struct {
	TripInstanceID   uuid.UUID `json:"tripInstanceId" validate:"required"`
	ActualPassengers int       `json:"actualPassengers" validate:"required,min=1"`
}
