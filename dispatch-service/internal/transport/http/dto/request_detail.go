package dto

import (
	"time"

	"github.com/google/uuid"
	"github.com/ruky-ec/dispatch-service/internal/domain"
	"github.com/shopspring/decimal"
)

// RequestDetailResponse is returned by GET /dispatch/request/:id,
// GET /dispatch/trips/:id and every driver trip action. Money amounts are JSON
// numbers rounded to cents; timestamps are RFC3339 (UTC).
type RequestDetailResponse struct {
	ID                  string   `json:"id"`
	RequestID           string   `json:"request_id"`
	QuoteID             string   `json:"quote_id"`
	PassengerID         string   `json:"passenger_id"`
	DriverID            *string  `json:"driver_id"`
	VehicleID           *string  `json:"vehicle_id"`
	Status              string   `json:"status"`
	OriginLat           float64  `json:"origin_lat"`
	OriginLng           float64  `json:"origin_lng"`
	OriginAddress       string   `json:"origin_address"`
	DestLat             float64  `json:"dest_lat"`
	DestLng             float64  `json:"dest_lng"`
	DestAddress         string   `json:"dest_address"`
	Fare                float64  `json:"fare"`
	FinalFare           *float64 `json:"final_fare"`
	Currency            string   `json:"currency"`
	DistanceKm          float64  `json:"distance_km"`
	TripDurationSeconds int      `json:"trip_duration_seconds"`
	PickupETASeconds    int      `json:"pickup_eta_seconds"`
	PaymentMethodID     *string  `json:"payment_method_id"`
	CancelReason        *string  `json:"cancel_reason"`
	CancelledBy         *string  `json:"cancelled_by"`
	CancellationFee     *float64 `json:"cancellation_fee"`
	// Promotion voucher applied at completion and what the driver collects.
	PromoDiscount   float64 `json:"promo_discount"`
	AmountToCollect float64 `json:"amount_to_collect"`
	AssignedAt      *string `json:"assigned_at"`
	ArrivedAt       *string `json:"arrived_at"`
	StartedAt       *string `json:"started_at"`
	CompletedAt     *string `json:"completed_at"`
	CancelledAt     *string `json:"cancelled_at"`
	ScheduledAt     *string `json:"scheduled_at"` // null for on-demand
	CreatedAt       string  `json:"created_at"`
	UpdatedAt       string  `json:"updated_at"`
}

// NewRequestDetail maps a domain request to its HTTP representation.
func NewRequestDetail(r *domain.DispatchRequest) RequestDetailResponse {
	currency := r.Currency
	if currency == "" {
		currency = "USD"
	}
	return RequestDetailResponse{
		ID:                  r.ID.String(),
		RequestID:           r.ID.String(),
		QuoteID:             r.QuoteID.String(),
		PassengerID:         r.PassengerID.String(),
		DriverID:            uuidStr(r.DriverID),
		VehicleID:           uuidStr(r.VehicleID),
		Status:              string(r.Status),
		OriginLat:           r.OriginLat,
		OriginLng:           r.OriginLng,
		OriginAddress:       r.OriginAddress,
		DestLat:             r.DestLat,
		DestLng:             r.DestLng,
		DestAddress:         r.DestAddress,
		Fare:                cents(r.Fare),
		FinalFare:           centsPtr(r.FinalFare),
		Currency:            currency,
		DistanceKm:          r.DistanceKm,
		TripDurationSeconds: r.DurationSeconds,
		PickupETASeconds:    r.PickupETASecs,
		PaymentMethodID:     uuidStr(r.PaymentMethodID),
		CancelReason:        r.CancelReason,
		CancelledBy:         r.CancelledBy,
		CancellationFee:     centsPtr(r.CancellationFee),
		PromoDiscount:       r.PromoDiscount.Round(2).InexactFloat64(),
		AmountToCollect:     r.PayableFare().Sub(r.PromoDiscount).Round(2).InexactFloat64(),
		AssignedAt:          timeStr(r.AssignedAt),
		ArrivedAt:           timeStr(r.ArrivedAt),
		StartedAt:           timeStr(r.StartedAt),
		CompletedAt:         timeStr(r.CompletedAt),
		CancelledAt:         timeStr(r.CancelledAt),
		ScheduledAt:         timeStr(r.ScheduledAt),
		CreatedAt:           r.CreatedAt.UTC().Format(time.RFC3339),
		UpdatedAt:           r.UpdatedAt.UTC().Format(time.RFC3339),
	}
}

// NewRequestList maps a page of requests to the passenger list response.
func NewRequestList(items []*domain.DispatchRequest, total, page, limit int) RequestListResponse {
	out := make([]RequestDetailResponse, 0, len(items))
	for _, r := range items {
		out = append(out, NewRequestDetail(r))
	}
	return RequestListResponse{Items: out, Total: total, Page: page, Limit: limit}
}

// TimeStr formats an optional timestamp as RFC3339 UTC (nil -> nil).
func TimeStr(t *time.Time) *string { return timeStr(t) }

func cents(d decimal.Decimal) float64 { return d.Round(2).InexactFloat64() }

func centsPtr(d *decimal.Decimal) *float64 {
	if d == nil {
		return nil
	}
	v := cents(*d)
	return &v
}

func uuidStr(id *uuid.UUID) *string {
	if id == nil {
		return nil
	}
	s := id.String()
	return &s
}

func timeStr(t *time.Time) *string {
	if t == nil {
		return nil
	}
	s := t.UTC().Format(time.RFC3339)
	return &s
}
