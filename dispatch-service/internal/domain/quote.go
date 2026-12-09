package domain

import (
	"time"

	"github.com/google/uuid"
	"github.com/shopspring/decimal"
)

// FareBreakdown represents the detailed fare composition.
type FareBreakdown struct {
	BaseFare       decimal.Decimal `json:"base_fare"`
	PerKmCharge    decimal.Decimal `json:"per_km_charge"`
	PerMinCharge   decimal.Decimal `json:"per_min_charge"`
	SurgeCharge    decimal.Decimal `json:"surge_charge"`
	NightSurcharge decimal.Decimal `json:"night_surcharge"`
	AirportFee     decimal.Decimal `json:"airport_fee"`
	PlatformFee    decimal.Decimal `json:"platform_fee"`
}

// DispatchQuote represents a pre-dispatch fare quote.
type DispatchQuote struct {
	ID               uuid.UUID       `json:"id"`
	PassengerID      uuid.UUID       `json:"passenger_id"`
	OriginLat        float64         `json:"origin_lat"`
	OriginLng        float64         `json:"origin_lng"`
	DestLat          float64         `json:"dest_lat"`
	DestLng          float64         `json:"dest_lng"`
	DistanceKm       float64         `json:"distance_km"`
	DurationSeconds  int             `json:"duration_seconds"`
	PickupETASeconds int             `json:"pickup_eta_seconds"`
	Fare             decimal.Decimal `json:"fare"`
	Currency         string          `json:"currency"`
	SurgeMultiplier  decimal.Decimal `json:"surge_multiplier"`
	FareBreakdown    FareBreakdown   `json:"fare_breakdown"`
	CategoryID       *uuid.UUID      `json:"category_id,omitempty"`
	ScheduledAt      *time.Time      `json:"scheduled_at,omitempty"` // priced for this pickup time; nil = now
	ExpiresAt        time.Time       `json:"expires_at"`
	CreatedAt        time.Time       `json:"created_at"`
	// Not persisted: online drivers near the pickup when quoted (0 = the
	// request will still search for SearchWindowMinutes).
	DriversNearby       int `json:"-"`
	SearchWindowMinutes int `json:"-"`
}
