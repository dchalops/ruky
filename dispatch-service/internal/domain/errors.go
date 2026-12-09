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
	// Quote
	ErrQuoteExpired  = NewAppError("QUOTE_EXPIRED", "Cotizacion expirada", http.StatusGone, "La cotizacion ha expirado. Solicita una nueva.")
	ErrQuoteNotFound = NewAppError("QUOTE_NOT_FOUND", "Cotizacion no encontrada", http.StatusNotFound, "La cotizacion especificada no existe")

	// Request
	ErrRequestNotFound = NewAppError("REQUEST_NOT_FOUND", "Solicitud no encontrada", http.StatusNotFound, "La solicitud de viaje no existe")
	ErrInvalidStatus   = NewAppError("INVALID_STATUS", "Estado invalido", http.StatusConflict, "La transicion de estado solicitada no es valida")

	// Scheduled rides (detail is set per case with NewInvalidSchedule)
	ErrOriginOutsideZone = NewAppError("ORIGIN_OUTSIDE_ZONE", "Origen fuera de zona", http.StatusBadRequest, "Tu punto de recogida está fuera de la zona de servicio de Ruky (Quito y valles). Elige otro punto de partida.")
	ErrDestOutsideZone   = NewAppError("DESTINATION_OUTSIDE_ZONE", "Destino fuera de zona", http.StatusBadRequest, "El destino está fuera de la zona de servicio de Ruky (Quito y valles). Elige otro destino.")
	ErrInvalidSchedule = NewAppError("INVALID_SCHEDULE", "Horario inválido", http.StatusBadRequest, "La hora programada no es válida")

	// Offer
	ErrOfferNotFound = NewAppError("OFFER_NOT_FOUND", "Oferta no encontrada", http.StatusNotFound, "La oferta especificada no existe")
	ErrOfferExpired  = NewAppError("OFFER_EXPIRED", "Oferta expirada", http.StatusGone, "La oferta ha expirado")

	// Dispatch
	ErrNoDriversAvailable     = NewAppError("NO_DRIVERS_AVAILABLE", "Sin conductores disponibles", http.StatusServiceUnavailable, "No hay conductores en línea cerca de tu punto de recogida en este momento. Intenta en unos minutos o programa la carrera.")
	ErrDriverBusy             = NewAppError("DRIVER_BUSY", "Conductor ocupado", http.StatusConflict, "El conductor ya tiene un viaje asignado")
	ErrCancellationNotAllowed = NewAppError("CANCELLATION_NOT_ALLOWED", "Cancelacion no permitida", http.StatusConflict, "No se puede cancelar un viaje en este estado")

	// Idempotency
	ErrIdempotencyConflict   = NewAppError("IDEMPOTENCY_CONFLICT", "Conflicto de Idempotency-Key", 422, "Esta Idempotency-Key ya fue usada con un body diferente")
	ErrMissingIdempotencyKey = NewAppError("MISSING_IDEMPOTENCY_KEY", "Header Idempotency-Key requerido", http.StatusBadRequest, "Este endpoint requiere el header Idempotency-Key (UUID v4)")

	// Request / trip lifecycle
	ErrRequestNotAvailable = NewAppError("REQUEST_NOT_AVAILABLE", "Solicitud no disponible", http.StatusConflict, "La solicitud ya no esta disponible para ser aceptada")
	ErrNotAssignedDriver   = NewAppError("NOT_ASSIGNED_DRIVER", "No es el conductor asignado", http.StatusForbidden, "Solo el conductor asignado puede realizar esta operacion")
	ErrNoShowWaitNotMet    = NewAppError("NO_SHOW_WAIT_NOT_MET", "Tiempo de espera insuficiente", http.StatusUnprocessableEntity, "Debes esperar al pasajero antes de cancelar por no presentarse")
	ErrChangeNotFound      = NewAppError("CHANGE_NOT_FOUND", "Cambio no encontrado", http.StatusNotFound, "El cambio de destino especificado no existe")
	ErrChangeExpired       = NewAppError("CHANGE_EXPIRED", "Cambio expirado", http.StatusGone, "El cambio de destino ha expirado")

	// Auth
	ErrUnauthorized = NewAppError("UNAUTHORIZED", "No autorizado", http.StatusUnauthorized, "No tienes permiso para realizar esta accion")
	ErrForbidden    = NewAppError("FORBIDDEN", "Acceso denegado", http.StatusForbidden, "No tienes acceso a esta solicitud")

	// Internal
	ErrInternal = NewAppError("INTERNAL_ERROR", "Error interno", http.StatusInternalServerError, "Error interno del servidor")
)

// NewInvalidSchedule returns an INVALID_SCHEDULE (400) error with a specific detail.
func NewInvalidSchedule(detail string) *AppError {
	return NewAppError(ErrInvalidSchedule.Type, ErrInvalidSchedule.Title, ErrInvalidSchedule.Status, detail)
}

// IsAppError checks if err is an AppError and returns it.
func IsAppError(err error) (*AppError, bool) {
	var appErr *AppError
	if errors.As(err, &appErr) {
		return appErr, true
	}
	return nil, false
}
