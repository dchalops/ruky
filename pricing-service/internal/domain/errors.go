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
	// Pricing
	ErrNoPricingRule     = NewAppError("NO_PRICING_RULE", "Sin regla de tarifa", http.StatusNotFound, "No existe regla de tarifa activa para esta ruta en la fecha solicitada")
	ErrInvalidStops      = NewAppError("INVALID_STOPS", "Paradas inválidas", http.StatusBadRequest, "Las paradas especificadas no son válidas para esta ruta")
	ErrInvalidSchedule   = NewAppError("INVALID_SCHEDULE", "Horario inválido", http.StatusBadRequest, "El horario especificado no existe o no pertenece a esta ruta")
	ErrQuoteExpired      = NewAppError("QUOTE_EXPIRED", "Cotización expirada", http.StatusGone, "La cotización ha expirado. Solicita una nueva.")
	ErrQuoteNotFound     = NewAppError("QUOTE_NOT_FOUND", "Cotización no encontrada", http.StatusNotFound, "La cotización especificada no existe")
	ErrOriginOutsideZone = NewAppError("ORIGIN_OUTSIDE_ZONE", "Origen fuera de zona", http.StatusBadRequest, "El punto de origen no está dentro de una zona operativa de Ruky")
	ErrDestOutsideZone   = NewAppError("DESTINATION_OUTSIDE_ZONE", "Destino fuera de zona", http.StatusBadRequest, "El punto de destino no está dentro de una zona operativa de Ruky")
	ErrMapboxError       = NewAppError("MAPBOX_ERROR", "Error de cálculo de ruta", http.StatusServiceUnavailable, "Error al calcular la ruta. Intente nuevamente.")
	ErrCategoryNotFound  = NewAppError("CATEGORY_NOT_FOUND", "Categoría no encontrada", http.StatusNotFound, "La categoría de servicio no existe")
	ErrAlreadyReconciled = NewAppError("ALREADY_RECONCILED", "Ya reconciliado", http.StatusConflict, "Este viaje ya fue reconciliado")

	// Idempotency
	ErrIdempotencyKeyConflict   = NewAppError("IDEMPOTENCY_KEY_CONFLICT", "Conflicto de Idempotency-Key", 422, "Esta Idempotency-Key ya fue usada con un body diferente")
	ErrIdempotencyKeyInProgress = NewAppError("IDEMPOTENCY_KEY_IN_PROGRESS", "Solicitud en proceso", http.StatusConflict, "Una solicitud con esta Idempotency-Key está siendo procesada")
	ErrMissingIdempotencyKey    = NewAppError("MISSING_IDEMPOTENCY_KEY", "Header Idempotency-Key requerido", http.StatusBadRequest, "Este endpoint requiere el header Idempotency-Key (UUID v4)")

	// Lock
	ErrLockTimeout = NewAppError("LOCK_TIMEOUT", "No se pudo adquirir el lock", http.StatusServiceUnavailable, "No se pudo adquirir el lock. Intente nuevamente.")
	ErrLockNotHeld = errors.New("cannot release lock not held by this owner")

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
