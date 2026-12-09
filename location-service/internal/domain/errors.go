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
	// Location
	ErrInvalidCoordinates = NewAppError("INVALID_COORDINATES", "Coordenadas inválidas", http.StatusBadRequest, "Las coordenadas proporcionadas no son válidas (lat: -90..90, lng: -180..180)")
	ErrAccuracyTooLow     = NewAppError("ACCURACY_TOO_LOW", "Precisión insuficiente", http.StatusBadRequest, "La precisión del GPS excede el límite máximo permitido (100m)")
	ErrTripNotFound       = NewAppError("TRIP_NOT_FOUND", "Viaje no encontrado", http.StatusNotFound, "El viaje especificado no existe")
	ErrUnauthorizedTracking = NewAppError("UNAUTHORIZED_TRACKING", "Seguimiento no autorizado", http.StatusForbidden, "No tienes permiso para seguir este viaje")
	ErrDriverNotFound     = NewAppError("DRIVER_NOT_FOUND", "Conductor no encontrado", http.StatusNotFound, "El conductor especificado no está en línea")
	ErrTeleportationDetected = NewAppError("TELEPORTATION_DETECTED", "Teletransportación detectada", http.StatusBadRequest, "La velocidad implícita excede el máximo permitido")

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
