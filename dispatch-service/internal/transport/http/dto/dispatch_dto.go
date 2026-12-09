package dto

import "github.com/shopspring/decimal"

// ── Request DTOs ────────────────────────────────────────────────────

type QuoteRequest struct {
	OriginLat  float64 `json:"origin_lat" validate:"required,latitude"`
	OriginLng  float64 `json:"origin_lng" validate:"required,longitude"`
	DestLat    float64 `json:"dest_lat" validate:"required,latitude"`
	DestLng    float64 `json:"dest_lng" validate:"required,longitude"`
	CategoryID string  `json:"category_id,omitempty"`
	// ScheduledAt (RFC3339) prices the ride for a later pickup and does not
	// require drivers online now. Same window as the request (30 min .. 7 days).
	ScheduledAt *string `json:"scheduled_at,omitempty"`
}

type CreateRequestDTO struct {
	QuoteID         string `json:"quote_id" validate:"required,uuid4"`
	OriginAddress   string `json:"origin_address" validate:"required,max=500"`
	DestAddress     string `json:"dest_address" validate:"required,max=500"`
	PaymentMethodID string `json:"payment_method_id,omitempty" validate:"omitempty,uuid"`
	// ScheduledAt (RFC3339) books the ride for later; nil/empty = on-demand.
	// Validated in the use case (30 min .. 7 days ahead, INVALID_SCHEDULE).
	ScheduledAt *string `json:"scheduled_at,omitempty"`
}

// CancelRequestDTO is the (optional) body of passenger and driver cancel calls.
type CancelRequestDTO struct {
	Reason string `json:"reason" validate:"max=500"`
}

type ChangeDestDTO struct {
	NewDestLat     float64 `json:"new_dest_lat" validate:"required,latitude"`
	NewDestLng     float64 `json:"new_dest_lng" validate:"required,longitude"`
	NewDestAddress string  `json:"new_dest_address" validate:"required"`
}

type ConfirmChangeDTO struct {
	ChangeID string `json:"change_id" validate:"required"`
}

type OfferRespondDTO struct {
	Accepted bool `json:"accepted"`
}

// ── Response DTOs ───────────────────────────────────────────────────

type QuoteResponse struct {
	QuoteID             string          `json:"quote_id"`
	PickupETASeconds    int             `json:"pickup_eta_seconds"`
	TripDurationSeconds int             `json:"trip_duration_seconds"`
	DistanceKm          float64         `json:"distance_km"`
	Fare                decimal.Decimal `json:"fare"`
	Currency            string          `json:"currency"`
	Breakdown           BreakdownDTO    `json:"breakdown"`
	SurgeMultiplier     decimal.Decimal `json:"surge_multiplier"`
	ScheduledAt         *string         `json:"scheduled_at"` // null = priced for now
	ExpiresAt           string          `json:"expires_at"`
	// DriversNearby: online drivers near the pickup now. With 0 the ride can
	// still be requested: it searches for SearchWindowMinutes (growing radius)
	// and is cancelled with no fee if nobody accepts.
	DriversNearby       int `json:"drivers_nearby"`
	SearchWindowMinutes int `json:"search_window_minutes"`
}

type BreakdownDTO struct {
	BaseFare       decimal.Decimal `json:"base_fare"`
	PerKmCharge    decimal.Decimal `json:"per_km_charge"`
	PerMinCharge   decimal.Decimal `json:"per_min_charge"`
	SurgeCharge    decimal.Decimal `json:"surge_charge"`
	NightSurcharge decimal.Decimal `json:"night_surcharge"`
	AirportFee     decimal.Decimal `json:"airport_fee"`
	PlatformFee    decimal.Decimal `json:"platform_fee"`
}

type RequestResponse struct {
	RequestID   string  `json:"request_id"`
	Status      string  `json:"status"`
	ScheduledAt *string `json:"scheduled_at"` // null for on-demand
	CreatedAt   string  `json:"created_at"`
}

// RequestListResponse is GET /dispatch/requests/me (passenger history).
type RequestListResponse struct {
	Items []RequestDetailResponse `json:"items"`
	Total int                     `json:"total"`
	Page  int                     `json:"page"`
	Limit int                     `json:"limit"`
}

type WSEvent struct {
	Type    string      `json:"type"`
	Payload interface{} `json:"payload"`
}
