package domain

import (
	"net/http"
	"time"

	"github.com/google/uuid"
)

// Schedule change requests (driver asks, the panel decides).
const (
	ScheduleChangePending   = "PENDING"
	ScheduleChangeApproved  = "APPROVED"
	ScheduleChangeRejected  = "REJECTED"
	ScheduleChangeCancelled = "CANCELLED"
)

// ScheduleChangeRequest: a driver asks to move the unit of a route they took
// to another schedule (same route), with a reason. Only staff applies it.
type ScheduleChangeRequest struct {
	ID             uuid.UUID  `json:"id"`
	TripInstanceID uuid.UUID  `json:"tripInstanceId"`
	DriverID       uuid.UUID  `json:"driverId"`
	RouteID        uuid.UUID  `json:"routeId"`
	FromScheduleID uuid.UUID  `json:"fromScheduleId"`
	FromDate       time.Time  `json:"fromDate"`
	FromTime       string     `json:"fromTime"` // HH:MM[:SS]
	ToScheduleID   uuid.UUID  `json:"toScheduleId"`
	ToDate         time.Time  `json:"toDate"`
	ToTime         string     `json:"toTime"`
	Reason         string     `json:"reason"`
	Status         string     `json:"status"`
	AdminNote      *string    `json:"adminNote,omitempty"`
	DecidedBy      *uuid.UUID `json:"decidedBy,omitempty"`
	DecidedAt      *time.Time `json:"decidedAt,omitempty"`
	CreatedAt      time.Time  `json:"createdAt"`
}

var (
	ErrScheduleChangePending = NewAppError("SCHEDULE_CHANGE_PENDING", "Solicitud pendiente", http.StatusConflict,
		"Ya tienes una solicitud de cambio pendiente para esta ruta. Espera la respuesta de Ruky.")
	ErrScheduleChangeNotFound = NewAppError("SCHEDULE_CHANGE_NOT_FOUND", "Solicitud no encontrada", http.StatusNotFound,
		"No encontramos la solicitud de cambio de horario.")
	ErrScheduleChangeDecided = NewAppError("SCHEDULE_CHANGE_DECIDED", "Solicitud ya resuelta", http.StatusConflict,
		"Esta solicitud ya fue aprobada o rechazada.")
	ErrScheduleChangeReason = NewAppError("SCHEDULE_CHANGE_REASON", "Justificación requerida", http.StatusBadRequest,
		"Explica el motivo del cambio (al menos 10 caracteres).")
	ErrScheduleChangeSame = NewAppError("SCHEDULE_CHANGE_SAME", "Mismo horario", http.StatusBadRequest,
		"Elige un horario distinto al que ya tienes.")
	ErrScheduleChangeTooLate = NewAppError("SCHEDULE_CHANGE_TOO_LATE", "Fuera de plazo", http.StatusConflict,
		"La ruta ya salió o está por salir: ya no se puede cambiar su horario.")
)
