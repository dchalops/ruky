package domain

import (
	"errors"
	"fmt"
	"net/http"
)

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

var (
	// Capacity
	ErrCapacityFull        = NewAppError("CAPACITY_FULL", "Sin asientos disponibles", http.StatusConflict, "No hay asientos disponibles en este viaje")
	ErrNoVehiclesAvailable = NewAppError("NO_VEHICLES_AVAILABLE", "Sin vehículos disponibles", http.StatusConflict, "No hay vehículos disponibles para este horario")

	// Lock
	ErrLockTimeout = NewAppError("LOCK_TIMEOUT", "No se pudo adquirir el lock", http.StatusServiceUnavailable, "No se pudo adquirir el lock. Intente nuevamente.")
	ErrLockNotHeld = errors.New("cannot release lock not held by this owner")

	// Assignment
	ErrBookingAlreadyAssigned = NewAppError("BOOKING_ALREADY_ASSIGNED", "Booking ya asignado", http.StatusConflict, "Este booking ya tiene una asignación activa")
	ErrAssignmentNotFound     = NewAppError("ASSIGNMENT_NOT_FOUND", "Asignación no encontrada", http.StatusNotFound, "La asignación especificada no existe")
	ErrTripNotFound           = NewAppError("TRIP_NOT_FOUND", "Viaje no encontrado", http.StatusNotFound, "El viaje especificado no existe")
	ErrScheduleNotFound       = NewAppError("SCHEDULE_NOT_FOUND", "Horario no encontrado", http.StatusNotFound, "El horario no existe o no pertenece a la ruta")

	// Idempotency
	ErrIdempotencyKeyConflict   = NewAppError("IDEMPOTENCY_KEY_CONFLICT", "Conflicto de Idempotency-Key", 422, "Esta Idempotency-Key ya fue usada con un body diferente")
	ErrIdempotencyKeyInProgress = NewAppError("IDEMPOTENCY_KEY_IN_PROGRESS", "Solicitud en proceso", http.StatusConflict, "Una solicitud con esta Idempotency-Key está siendo procesada")
	ErrMissingIdempotencyKey    = NewAppError("MISSING_IDEMPOTENCY_KEY", "Header Idempotency-Key requerido", http.StatusBadRequest, "Este endpoint requiere el header Idempotency-Key (UUID v4)")

	// Validation
	ErrInvalidBookingID = NewAppError("INVALID_BOOKING_ID", "Booking ID inválido", http.StatusBadRequest, "El booking ID proporcionado no es válido")
	ErrInvalidTripID    = NewAppError("INVALID_TRIP_ID", "Trip ID inválido", http.StatusBadRequest, "El trip ID proporcionado no es válido")
	ErrForbidden        = NewAppError("FORBIDDEN", "Sin permisos", http.StatusForbidden, "No tienes permiso para realizar esta acción")

	// Internal
	ErrInternal = NewAppError("INTERNAL_ERROR", "Error interno", http.StatusInternalServerError, "Error interno del servidor")
)

func IsAppError(err error) (*AppError, bool) {
	var appErr *AppError
	if errors.As(err, &appErr) {
		return appErr, true
	}
	return nil, false
}
