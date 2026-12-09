package client

import (
	"context"

	"github.com/google/uuid"
	"github.com/shopspring/decimal"
)

// ── Pricing Client ──────────────────────────────────────────────────

type PricingClient interface {
	GetPrivateQuote(ctx context.Context, req *QuoteRequest) (*QuoteResponse, error)
}

type QuoteRequest struct {
	OriginLat  float64    `json:"origin_lat"`
	OriginLng  float64    `json:"origin_lng"`
	DestLat    float64    `json:"dest_lat"`
	DestLng    float64    `json:"dest_lng"`
	CategoryID *uuid.UUID `json:"category_id,omitempty"`
	DateTime   string     `json:"date_time"`
}

type QuoteResponse struct {
	DistanceKm      float64         `json:"distance_km"`
	DurationSeconds int             `json:"duration_seconds"`
	Fare            decimal.Decimal `json:"fare"`
	Currency        string          `json:"currency"`
	SurgeMultiplier decimal.Decimal `json:"surge_multiplier"`
	Breakdown       FareBreakdown   `json:"breakdown"`
}

type FareBreakdown struct {
	BaseFare       decimal.Decimal `json:"base_fare"`
	PerKmCharge    decimal.Decimal `json:"per_km_charge"`
	PerMinCharge   decimal.Decimal `json:"per_min_charge"`
	SurgeCharge    decimal.Decimal `json:"surge_charge"`
	NightSurcharge decimal.Decimal `json:"night_surcharge"`
	AirportFee     decimal.Decimal `json:"airport_fee"`
	PlatformFee    decimal.Decimal `json:"platform_fee"`
}

// ── Location Client ─────────────────────────────────────────────────

type LocationClient interface {
	GetNearbyDrivers(ctx context.Context, lat, lng, radiusKm float64, limit int, categoryID *uuid.UUID) ([]NearbyDriver, error)
}

type NearbyDriver struct {
	DriverID     uuid.UUID  `json:"driver_id"`
	Lat          float64    `json:"lat"`
	Lng          float64    `json:"lng"`
	Heading      float64    `json:"heading"`
	Speed        float64    `json:"speed"`
	DistanceKm   float64    `json:"distance_km"`
	CategoryID   *uuid.UUID `json:"category_id,omitempty"`
	VehiclePlate string     `json:"vehicle_plate"`
}

// ── Payment Client ──────────────────────────────────────────────────

type PaymentClient interface {
	PreAuthorize(ctx context.Context, req *PaymentRequest) (*PaymentResponse, error)
	Capture(ctx context.Context, paymentID uuid.UUID, amount decimal.Decimal) error
	Refund(ctx context.Context, paymentID uuid.UUID) error
}

type PaymentRequest struct {
	UserID          uuid.UUID       `json:"user_id"`
	Amount          decimal.Decimal `json:"amount"`
	Currency        string          `json:"currency"`
	PaymentMethodID *uuid.UUID      `json:"payment_method_id,omitempty"`
	Description     string          `json:"description"`
}

type PaymentResponse struct {
	PaymentID uuid.UUID `json:"payment_id"`
	Status    string    `json:"status"`
}
