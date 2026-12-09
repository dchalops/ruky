package domain

import (
	"errors"
	"fmt"
	"net/http"
)

// AppError represents a typed business error with RFC 7807 fields.
type AppError struct {
	Type     string `json:"type"`
	Title    string `json:"title"`
	Status   int    `json:"status"`
	Detail   string `json:"detail"`
	Instance string `json:"instance,omitempty"`
}

func (e *AppError) Error() string {
	return fmt.Sprintf("[%d] %s: %s", e.Status, e.Type, e.Detail)
}

func NewAppError(errType, title string, status int, detail string) *AppError {
	return &AppError{Type: errType, Title: title, Status: status, Detail: detail}
}

// ── Sentinel errors ─────────────────────────────────────────────────

var (
	// Booking
	ErrInvalidSeats          = NewAppError("INVALID_SEATS", "Asientos inválidos", http.StatusBadRequest, "seats debe estar entre 1 y 4")
	ErrStopNotFound          = NewAppError("STOP_NOT_FOUND", "Parada no encontrada", http.StatusNotFound, "La parada especificada no existe")
	ErrInvalidStopCombination = NewAppError("INVALID_STOP_COMBINATION", "Combinación de paradas inválida", http.StatusBadRequest, "Las paradas no pertenecen a esta ruta o el orden es incorrecto")
	ErrScheduleNotFound      = NewAppError("SCHEDULE_NOT_FOUND", "Horario no encontrado", http.StatusNotFound, "El horario especificado no existe")
	ErrInvalidDate           = NewAppError("INVALID_DATE", "Fecha inválida", http.StatusBadRequest, "No se puede reservar en fecha pasada")
	ErrDepartureLockActive   = NewAppError("DEPARTURE_LOCK_ACTIVE", "Ventana de reserva cerrada", http.StatusConflict, "La ventana de reserva ha cerrado (< 2 min para salida)")
	ErrDuplicateBooking      = NewAppError("DUPLICATE_BOOKING", "Reserva duplicada", http.StatusConflict, "Ya tienes una reserva en este viaje")
	ErrQuoteNotFound         = NewAppError("QUOTE_NOT_FOUND", "Cotización no encontrada", http.StatusNotFound, "La cotización especificada no existe")
	ErrFareExpired           = NewAppError("FARE_EXPIRED", "Cotización expirada", http.StatusGone, "La cotización ha expirado. Solicita una nueva.")
	ErrQuoteMismatch         = NewAppError("QUOTE_MISMATCH", "Cotización no coincide", http.StatusBadRequest, "La cotización no coincide con los parámetros de la reserva")

	// Capacity
	ErrCapacityFull      = NewAppError("CAPACITY_FULL", "Sin asientos disponibles", http.StatusConflict, "No hay asientos disponibles")
	ErrSeatsUnavailable    = NewAppError("SEATS_UNAVAILABLE", "Asientos ocupados", http.StatusConflict, "Uno o más de los asientos elegidos ya fueron reservados. Elige otros.")
	ErrCashNotAllowed        = NewAppError("CASH_NOT_ALLOWED", "Paga para reservar", http.StatusBadRequest, "Las rutas compartidas se pagan al reservar: elige transferencia, tarjeta o saldo a favor. El efectivo es solo para carreras privadas.")
	ErrTransferProofRequired = NewAppError("TRANSFER_PROOF_REQUIRED", "Falta el comprobante", http.StatusBadRequest, "Para pagar por transferencia ingresa el número de la transferencia o sube el comprobante")
	ErrInvalidSeatNumbers  = NewAppError("INVALID_SEAT_NUMBERS", "Asientos inválidos", http.StatusBadRequest, "seatNumbers debe tener tantos asientos distintos como seats, dentro de la capacidad del vehículo")
	ErrTripNotBookable          = NewAppError("TRIP_NOT_BOOKABLE", "Unidad no disponible", http.StatusConflict, "La unidad elegida ya no acepta reservas en este horario. Elige otra.")
	ErrSeatChoiceNeedsUnit      = NewAppError("SEAT_CHOICE_NEEDS_UNIT", "Sin unidad asignada", http.StatusConflict, "Este horario aún no tiene unidad: reserva tu puesto sin elegir asiento.")
	ErrApplicationClosed        = NewAppError("APPLICATION_CLOSED", "Postulación cerrada", http.StatusConflict, "Este horario ya salió: solo puedes tomar rutas antes de su hora de salida.")
	ErrDriverNotEligible        = NewAppError("DRIVER_NOT_ELIGIBLE", "Cuenta no habilitada", http.StatusForbidden, "Tu cuenta debe estar activa y con documentos aprobados (KYC) para tomar rutas.")
	ErrDriverNoVehicle          = NewAppError("DRIVER_NO_VEHICLE", "Sin vehículo activo", http.StatusConflict, "Necesitas un vehículo activo asignado para tomar una ruta.")
	ErrDriverScheduleConflict   = NewAppError("DRIVER_SCHEDULE_CONFLICT", "Horario en conflicto", http.StatusConflict, "Ya tienes otro viaje a menos de 2 horas de este horario.")
	ErrApplicationHasPassengers = NewAppError("APPLICATION_HAS_PASSENGERS", "Viaje con pasajeros", http.StatusConflict, "No puedes retirarte de un viaje que ya tiene pasajeros.")
	ErrScheduleClosedMinPassengers = NewAppError("SCHEDULE_CLOSED_MIN_PASSENGERS", "Horario sin salida", http.StatusConflict, "Este horario no alcanzó el mínimo de pasajeros y no saldrá. Elige otro horario.")
	ErrNoVehiclesAvailable = NewAppError("NO_VEHICLES_AVAILABLE", "Sin vehículos disponibles", http.StatusServiceUnavailable, "No hay vehículos disponibles para este horario")

	// Lock
	ErrLockTimeout = NewAppError("LOCK_TIMEOUT", "No se pudo adquirir el lock", http.StatusServiceUnavailable, "No se pudo adquirir el lock. Intente nuevamente.")
	ErrLockNotHeld = errors.New("cannot release lock not held by this owner")

	// Idempotency
	ErrIdempotencyKeyConflict  = NewAppError("IDEMPOTENCY_KEY_CONFLICT", "Conflicto de Idempotency-Key", 422, "Esta Idempotency-Key ya fue usada con un body diferente")
	ErrIdempotencyKeyInProgress = NewAppError("IDEMPOTENCY_KEY_IN_PROGRESS", "Solicitud en proceso", http.StatusConflict, "Una solicitud con esta Idempotency-Key está siendo procesada")
	ErrMissingIdempotencyKey   = NewAppError("MISSING_IDEMPOTENCY_KEY", "Header Idempotency-Key requerido", http.StatusBadRequest, "Este endpoint requiere el header Idempotency-Key (UUID v4)")

	// Booking state
	ErrBookingNotFound         = NewAppError("BOOKING_NOT_FOUND", "Reserva no encontrada", http.StatusNotFound, "La reserva especificada no existe")
	ErrBookingAlreadyCancelled = NewAppError("BOOKING_ALREADY_CANCELLED", "Reserva ya cancelada", http.StatusConflict, "Esta reserva ya fue cancelada o completada")
	ErrCancellationNotAllowed  = NewAppError("CANCELLATION_NOT_ALLOWED", "Cancelación no permitida", http.StatusConflict, "No se puede cancelar un viaje en curso")
	ErrCancellationWindowClosed = NewAppError("CANCELLATION_WINDOW_CLOSED", "Ventana de cancelación cerrada", http.StatusConflict, "El viaje ya partió. Contacta soporte si necesitas ayuda.")
	ErrInvalidStateTransition  = NewAppError("INVALID_STATE_TRANSITION", "Transición inválida", http.StatusBadRequest, "La transición de estado solicitada no es válida")
	ErrConflict                = NewAppError("CONFLICT", "Conflicto de estado", http.StatusConflict, "El estado del booking cambió. Intente de nuevo.")
	ErrForbidden               = NewAppError("FORBIDDEN", "Sin permisos", http.StatusForbidden, "No tienes permiso para realizar esta acción")

	// Trip
	ErrTripNotFound       = NewAppError("TRIP_NOT_FOUND", "Viaje no encontrado", http.StatusNotFound, "El viaje especificado no existe")
	ErrTripNotInProgress  = NewAppError("TRIP_NOT_IN_PROGRESS", "Viaje no activo", http.StatusConflict, "Solo se puede realizar esta operación durante un viaje activo")
	ErrDriverNotAssigned  = NewAppError("DRIVER_NOT_ASSIGNED", "Conductor no asignado", http.StatusForbidden, "No eres el conductor asignado a este viaje")
	ErrBookingNotOnTrip   = NewAppError("BOOKING_NOT_ON_TRIP", "Reserva no en viaje", http.StatusBadRequest, "Esta reserva no pertenece a este viaje")
	ErrNoShowWaitNotMet   = NewAppError("NO_SHOW_WAIT_NOT_MET", "Tiempo de espera no cumplido", http.StatusConflict, "Debes esperar el tiempo mínimo antes de marcar no-show")
	ErrTripNotLocked      = NewAppError("TRIP_NOT_LOCKED", "Viaje no bloqueado", http.StatusConflict, "El viaje debe estar en estado LOCKED para iniciar")
	ErrTripNotStartable   = NewAppError("TRIP_NOT_STARTABLE", "Viaje no iniciable", http.StatusConflict, "Solo el conductor asignado puede iniciar el viaje")

	// Internal
	ErrInternal = NewAppError("INTERNAL_ERROR", "Error interno", http.StatusInternalServerError, "Error interno del servidor")
)

// IsAppError checks if err is an AppError and returns it.
func IsAppError(err error) (*AppError, bool) {
	var appErr *AppError
	if errors.As(err, &appErr) {
		return appErr, true
	}
	return nil, false
}

// ── Driver trip execution ───────────────────────────────────────────

var (
	ErrTripStartTooEarly      = NewAppError("TRIP_START_TOO_EARLY", "Aún no se puede iniciar", http.StatusConflict, "El viaje solo puede iniciarse cerca de la hora de salida")
	ErrStopNotOnRoute         = NewAppError("STOP_NOT_ON_ROUTE", "Parada no pertenece a la ruta", http.StatusNotFound, "La parada especificada no pertenece a la ruta de este viaje")
	ErrPassengersPendingAtStop = NewAppError("PASSENGERS_PENDING_AT_STOP", "Pasajeros pendientes en la parada", http.StatusConflict, "Hay pasajeros en esta parada sin abordar ni marcar como no-show")
	ErrNoUpcomingTrip         = NewAppError("NO_UPCOMING_TRIP", "Sin viajes próximos", http.StatusNotFound, "No tienes viajes asignados próximamente")
	ErrInvalidDateRange       = NewAppError("INVALID_DATE_RANGE", "Rango de fechas inválido", http.StatusBadRequest, "from/to deben tener formato YYYY-MM-DD, from <= to y un rango máximo de 31 días")
)
