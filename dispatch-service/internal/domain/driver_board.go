package domain

import (
	"net/http"
	"time"

	"github.com/google/uuid"
	"github.com/shopspring/decimal"
)

// DriverOffer is a pending offer as the driver app shows it (polling
// GET /dispatch/offers/me — push notifications are not required).
type DriverOffer struct {
	OfferID          uuid.UUID
	RequestID        uuid.UUID
	PickupETASeconds int
	ExpiresAt        time.Time
	PickupLat        float64
	PickupLng        float64
	DestLat          float64
	DestLng          float64
	PickupAddress    string
	DestAddress      string
	Fare             decimal.Decimal
	Currency         string
	DistanceKm       float64
	ScheduledAt      *time.Time
}

// Outbox events of scheduled-ride reservations (passenger push).
const (
	EventScheduledReserved = "dispatch.scheduled_reserved"
	EventScheduledReleased = "dispatch.scheduled_released"
)

var (
	ErrScheduledNotAvailable = NewAppError("SCHEDULED_NOT_AVAILABLE", "Carrera no disponible", http.StatusConflict,
		"Otro conductor ya tomó esta carrera o el pasajero la canceló.")
	ErrScheduledTooLate = NewAppError("SCHEDULED_TOO_LATE", "Carrera por iniciar", http.StatusConflict,
		"Esta carrera ya está por empezar: se ofrece a los conductores cercanos en línea.")
	ErrScheduledConflict = NewAppError("SCHEDULED_CONFLICT", "Horario ocupado", http.StatusConflict,
		"Ya tomaste otra carrera programada cerca de esa hora.")
	ErrNotReservedByDriver = NewAppError("NOT_RESERVED_BY_DRIVER", "No es tu carrera", http.StatusForbidden,
		"Esta carrera programada no la tomaste tú.")
	ErrDriverNotEligible = NewAppError("DRIVER_ACCESS_BLOCKED", "Cuenta no habilitada", http.StatusForbidden,
		"Tu cuenta no está habilitada para tomar carreras.")
)
