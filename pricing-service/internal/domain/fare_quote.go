package domain

import (
	"time"

	"github.com/google/uuid"
	"github.com/shopspring/decimal"
)

// ── Quote Type ──────────────────────────────────────────────────────

type QuoteType string

const (
	QuoteShared  QuoteType = "SHARED"
	QuotePrivate QuoteType = "PRIVATE"
)

// ── Fare Quote Entity ───────────────────────────────────────────────

type FareQuote struct {
	ID                 uuid.UUID       `json:"id"`
	QuoteType          QuoteType       `json:"quoteType"`
	InputHash          string          `json:"inputHash"`
	RouteID            *uuid.UUID      `json:"routeId,omitempty"`
	PickupStopID       *uuid.UUID      `json:"pickupStopId,omitempty"`
	DropoffStopID      *uuid.UUID      `json:"dropoffStopId,omitempty"`
	OriginLat          *float64        `json:"originLat,omitempty"`
	OriginLng          *float64        `json:"originLng,omitempty"`
	DestLat            *float64        `json:"destLat,omitempty"`
	DestLng            *float64        `json:"destLng,omitempty"`
	Seats              int             `json:"seats"`
	ExpectedPassengers *int            `json:"expectedPassengers,omitempty"`
	FarePerSeat        decimal.Decimal `json:"farePerSeat"`
	TotalFare          decimal.Decimal `json:"totalFare"`
	Currency           string          `json:"currency"`
	Breakdown          map[string]interface{} `json:"breakdown"`
	ExpiresAt          time.Time       `json:"expiresAt"`
	CreatedAt          time.Time       `json:"createdAt"`
}

// ── Fare Breakdown ──────────────────────────────────────────────────

type FareBreakdown struct {
	BaseFare             decimal.Decimal `json:"baseFare"`
	DistanceKm           decimal.Decimal `json:"distanceKm"`
	DistanceFee          decimal.Decimal `json:"distanceFee"`
	StopsCount           int             `json:"stopsCount,omitempty"`
	StopFee              decimal.Decimal `json:"stopFee,omitempty"`
	TimeCharge           decimal.Decimal `json:"timeCharge,omitempty"`
	OccupancyMultiplier  decimal.Decimal `json:"occupancyMultiplier,omitempty"`
	PeakMultiplier       decimal.Decimal `json:"peakMultiplier,omitempty"`
	HolidayMultiplier    decimal.Decimal `json:"holidayMultiplier,omitempty"`
	SurgeMultiplier      decimal.Decimal `json:"surgeMultiplier,omitempty"`
	CategoryMultiplier   decimal.Decimal `json:"categoryMultiplier,omitempty"`
	NightSurcharge       decimal.Decimal `json:"nightSurcharge,omitempty"`
	AirportFee           decimal.Decimal `json:"airportFee,omitempty"`
	PlatformFee          decimal.Decimal `json:"platformFee"`
	DriverEarning        decimal.Decimal `json:"driverEarning"`
}

// ── Fare Reconciliation ─────────────────────────────────────────────

type FareReconciliation struct {
	ID               uuid.UUID       `json:"id"`
	TripInstanceID   uuid.UUID       `json:"tripInstanceId"`
	OriginalFare     decimal.Decimal `json:"originalFare"`
	FinalFare        decimal.Decimal `json:"finalFare"`
	Delta            decimal.Decimal `json:"delta"`
	ActualPassengers int             `json:"actualPassengers"`
	ModelApplied     string          `json:"modelApplied"`
	CreatedAt        time.Time       `json:"createdAt"`
}

// ── Surge Cache Log ─────────────────────────────────────────────────

type SurgeCacheLog struct {
	ID          uuid.UUID       `json:"id"`
	ZoneID      *uuid.UUID      `json:"zoneId,omitempty"`
	Multiplier  decimal.Decimal `json:"multiplier"`
	DemandLevel *string         `json:"demandLevel,omitempty"`
	SupplyLevel *string         `json:"supplyLevel,omitempty"`
	ComputedAt  time.Time       `json:"computedAt"`
}
