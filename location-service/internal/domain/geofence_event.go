package domain

import (
	"time"

	"github.com/google/uuid"
)

type GeofenceEventType string

const (
	GeofenceEnter GeofenceEventType = "ENTER"
	GeofenceExit  GeofenceEventType = "EXIT"
)

// DBValue maps the domain event type to the geofence_event_type enum
// stored in location_db ('ENTERED' / 'EXITED').
func (t GeofenceEventType) DBValue() string {
	if t == GeofenceExit {
		return "EXITED"
	}
	return "ENTERED"
}

type GeofenceEvent struct {
	ID             int64             `json:"id"`
	DriverID       uuid.UUID         `json:"driverId"`
	TripInstanceID uuid.UUID         `json:"tripInstanceId"`
	StopID         uuid.UUID         `json:"stopId"`
	EventType      GeofenceEventType `json:"eventType"`
	Lat            float64           `json:"lat"`
	Lng            float64           `json:"lng"`
	RecordedAt     time.Time         `json:"recordedAt"`
}
