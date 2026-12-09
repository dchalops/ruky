package usecase

import (
	"context"

	"github.com/google/uuid"
)

// BookingClient communicates with booking-service for trip validation.
type BookingClient interface {
	// ValidateBookingAccess checks if a user has access to track a trip.
	ValidateBookingAccess(ctx context.Context, tripID, userID uuid.UUID) (bool, error)

	// GetTripStops returns the stops for a trip with their geofence radii.
	GetTripStops(ctx context.Context, tripID uuid.UUID) ([]GeofenceStop, error)
}

// GeofenceStop represents a stop with its geofence circle.
type GeofenceStop struct {
	StopID   uuid.UUID `json:"stopId"`
	Lat      float64   `json:"lat"`
	Lng      float64   `json:"lng"`
	RadiusKm float64   `json:"radiusKm"`
}
