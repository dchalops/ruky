package dto

import "github.com/google/uuid"

type MatchRequest struct {
	BookingID  uuid.UUID `json:"bookingId" validate:"required"`
	RouteID    uuid.UUID `json:"routeId" validate:"required"`
	ScheduleID uuid.UUID `json:"scheduleId" validate:"required"`
	Date       string    `json:"date" validate:"required"`
	Seats      int       `json:"seats" validate:"required,min=1,max=4"`
}

type ReassignRequest struct {
	NewTripID uuid.UUID `json:"newTripId" validate:"required"`
	Reason    string    `json:"reason" validate:"required,min=1,max=500"`
	Seats     int       `json:"seats" validate:"required,min=1,max=4"`
}

// FindVehicleRequest is sent by booking-service when it opens a trip
// instance (booking-service owns trips; matching assigns vehicle+driver).
type FindVehicleRequest struct {
	RouteID           uuid.UUID   `json:"routeId" validate:"required"`
	ScheduleID        uuid.UUID   `json:"scheduleId" validate:"required"`
	Date              string      `json:"date" validate:"required"` // YYYY-MM-DD
	Seats             int         `json:"seats" validate:"omitempty,min=1,max=60"`
	ExcludeDriverIDs  []uuid.UUID `json:"excludeDriverIds"`
	ExcludeVehicleIDs []uuid.UUID `json:"excludeVehicleIds"`
	// DryRun previews the vehicle that would be assigned without recording a
	// reservation (passenger app shows the unit before booking).
	DryRun bool `json:"dryRun"`
}
