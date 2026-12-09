package domain

import (
	"time"

	"github.com/google/uuid"
)

type LocationPing struct {
	ID             int64      `json:"id"`
	DriverID       uuid.UUID  `json:"driverId"`
	TripInstanceID *uuid.UUID `json:"tripInstanceId,omitempty"`
	Lat            float64    `json:"lat"`
	Lng            float64    `json:"lng"`
	Heading        float64    `json:"heading"`
	Speed          float64    `json:"speed"`
	Accuracy       float64    `json:"accuracy"`
	RecordedAt     time.Time  `json:"recordedAt"`
}
