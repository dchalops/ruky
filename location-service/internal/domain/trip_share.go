package domain

import (
	"time"

	"github.com/google/uuid"
)

// SharePoint is a labelled point of a shared trip (pickup / destination).
type SharePoint struct {
	Label string  `json:"label"`
	Lat   float64 `json:"lat"`
	Lng   float64 `json:"lng"`
}

// TripShare is a public, read-only link to follow a passenger's trip live
// (driver position, vehicle, pickup and destination). The display data was
// sent by the passenger; the driver comes from the source service.
type TripShare struct {
	Token       string      `json:"token"`
	Kind        string      `json:"kind"` // BOOKING | RIDE
	RefID       uuid.UUID   `json:"refId"`
	PassengerID uuid.UUID   `json:"passengerId"`
	SharedBy    string      `json:"sharedBy"`
	Title       string      `json:"title"`
	DriverName  string      `json:"driverName"`
	Vehicle     string      `json:"vehicle"`
	Plate       string      `json:"plate"`
	Origin      *SharePoint `json:"origin,omitempty"`
	Destination *SharePoint `json:"destination,omitempty"`
	CreatedAt   time.Time   `json:"createdAt"`
	ExpiresAt   time.Time   `json:"expiresAt"`
}
