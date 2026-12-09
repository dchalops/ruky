package domain

import (
	"time"

	"github.com/google/uuid"
)

type DriverStatus struct {
	DriverID       uuid.UUID  `json:"driverId"`
	Lat            float64    `json:"lat"`
	Lng            float64    `json:"lng"`
	Heading        float64    `json:"heading"`
	Speed          float64    `json:"speed"`
	TripInstanceID *uuid.UUID `json:"tripInstanceId,omitempty"`
	// DispatchRequestID is the private-ride request the driver is serving
	// (dispatch-service), when known.
	DispatchRequestID string     `json:"dispatchRequestId,omitempty"`
	CategoryID        *uuid.UUID `json:"categoryId,omitempty"`
	VehiclePlate      string     `json:"vehiclePlate,omitempty"`
	LastPingAt        time.Time  `json:"lastPingAt"`
}

type NearbyDriver struct {
	DriverID     uuid.UUID  `json:"driverId"`
	Lat          float64    `json:"lat"`
	Lng          float64    `json:"lng"`
	Heading      float64    `json:"heading"`
	Speed        float64    `json:"speed"`
	CategoryID   *uuid.UUID `json:"categoryId,omitempty"`
	VehiclePlate string     `json:"vehiclePlate,omitempty"`
	DistanceKm   float64    `json:"distanceKm"`
}
