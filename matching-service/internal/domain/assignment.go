package domain

import (
	"time"

	"github.com/google/uuid"
)

// ── Assignment Outcome ────────────────────────────────────────────

type AssignmentOutcome string

const (
	OutcomeSuccess      AssignmentOutcome = "SUCCESS"
	OutcomeCapacityFull AssignmentOutcome = "CAPACITY_FULL"
	OutcomeNoVehicle    AssignmentOutcome = "NO_VEHICLE"
	OutcomeLockTimeout  AssignmentOutcome = "LOCK_TIMEOUT"
	OutcomeError        AssignmentOutcome = "ERROR"
)

// ── Audit Action ──────────────────────────────────────────────────

type AuditAction string

const (
	AuditAssigned   AuditAction = "ASSIGNED"
	AuditReassigned AuditAction = "REASSIGNED"
	AuditUnassigned AuditAction = "UNASSIGNED"
)

// ── Assignment Entity ─────────────────────────────────────────────

type Assignment struct {
	ID             uuid.UUID  `json:"id"`
	BookingID      uuid.UUID  `json:"bookingId"`
	TripInstanceID uuid.UUID  `json:"tripInstanceId"`
	VehicleID      *uuid.UUID `json:"vehicleId,omitempty"`
	DriverID       *uuid.UUID `json:"driverId,omitempty"`
	SequenceInTrip int        `json:"sequenceInTrip"`
	AssignedAt     time.Time  `json:"assignedAt"`
	ReassignedAt   *time.Time `json:"reassignedAt,omitempty"`
	ReassignedBy   *uuid.UUID `json:"reassignedBy,omitempty"`
	CreatedAt      time.Time  `json:"createdAt"`
	UpdatedAt      time.Time  `json:"updatedAt"`
}

// ── Assignment Attempt ────────────────────────────────────────────

type AssignmentAttempt struct {
	ID             uuid.UUID         `json:"id"`
	BookingID      uuid.UUID         `json:"bookingId"`
	TripInstanceID *uuid.UUID        `json:"tripInstanceId,omitempty"`
	Outcome        AssignmentOutcome `json:"outcome"`
	ErrorDetail    *string           `json:"errorDetail,omitempty"`
	DurationMs     *int              `json:"durationMs,omitempty"`
	CreatedAt      time.Time         `json:"createdAt"`
}

// ── Matching Audit Log ────────────────────────────────────────────

type MatchingAuditLog struct {
	ID        uuid.UUID   `json:"id"`
	BookingID uuid.UUID   `json:"bookingId"`
	Action    AuditAction `json:"action"`
	FromTrip  *uuid.UUID  `json:"fromTrip,omitempty"`
	ToTrip    *uuid.UUID  `json:"toTrip,omitempty"`
	ActorID   uuid.UUID   `json:"actorId"`
	Reason    *string     `json:"reason,omitempty"`
	CreatedAt time.Time   `json:"createdAt"`
}

// ── Match Result (returned by match use case) ─────────────────────

type MatchResult struct {
	AssignmentID   uuid.UUID  `json:"assignmentId"`
	BookingID      uuid.UUID  `json:"bookingId"`
	TripInstanceID uuid.UUID  `json:"tripInstanceId"`
	VehicleID      *uuid.UUID `json:"vehicleId,omitempty"`
	DriverID       *uuid.UUID `json:"driverId,omitempty"`
	Capacity       int        `json:"capacity"`
	PassengerCount int        `json:"passengerCount"`
	IsNewTrip      bool       `json:"isNewTrip"`
}
