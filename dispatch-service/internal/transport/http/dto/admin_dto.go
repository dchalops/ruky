package dto

import (
	"math"
	"time"

	"github.com/ruky-ec/dispatch-service/internal/domain"
	"github.com/shopspring/decimal"
)

// Back-office DTOs consumed by admin-bff / admin-web (camelCase).

type AdminMetricsResponse struct {
	ActiveTrips         int     `json:"activeTrips"`
	AvgPickupEtaSeconds float64 `json:"avgPickupEtaSeconds"`
	AcceptanceRate      float64 `json:"acceptanceRate"`
	CancellationRate    float64 `json:"cancellationRate"`
}

func NewAdminMetrics(m *domain.DispatchMetrics) AdminMetricsResponse {
	return AdminMetricsResponse{
		ActiveTrips:         m.ActiveTrips,
		AvgPickupEtaSeconds: math.Round(m.AvgPickupETASeconds),
		AcceptanceRate:      round4(m.AcceptanceRate),
		CancellationRate:    round4(m.CancellationRate),
	}
}

// AdminRequestItem is a row of GET /dispatch/admin/requests.
// fare is the amount payable (final fare if set, else the quoted fare), 2 decimals.
type AdminRequestItem struct {
	ID            string  `json:"id"`
	PassengerID   string  `json:"passengerId"`
	DriverID      *string `json:"driverId,omitempty"`
	Status        string  `json:"status"`
	OriginAddress string  `json:"originAddress"`
	DestAddress   string  `json:"destAddress"`
	Fare          string  `json:"fare"`
	ScheduledAt   *string `json:"scheduledAt"` // null for on-demand
	CreatedAt     string  `json:"createdAt"`
}

type AdminRequestListResponse struct {
	Items []AdminRequestItem `json:"items"`
	Total int                `json:"total"`
	Page  int                `json:"page"`
	Limit int                `json:"limit"`
}

// AdminRequestDetail is GET /dispatch/admin/requests/:id: the list item plus
// coordinates, fares, cancellation data and lifecycle timestamps.
type AdminRequestDetail struct {
	AdminRequestItem
	QuoteID             string  `json:"quoteId"`
	VehicleID           *string `json:"vehicleId,omitempty"`
	QuotedFare          string  `json:"quotedFare"`
	FinalFare           *string `json:"finalFare"`
	Currency            string  `json:"currency"`
	OriginLat           float64 `json:"originLat"`
	OriginLng           float64 `json:"originLng"`
	DestLat             float64 `json:"destLat"`
	DestLng             float64 `json:"destLng"`
	DistanceKm          float64 `json:"distanceKm"`
	TripDurationSeconds int     `json:"tripDurationSeconds"`
	PickupEtaSeconds    int     `json:"pickupEtaSeconds"`
	PaymentMethodID     *string `json:"paymentMethodId"`
	CancelReason        *string `json:"cancelReason"`
	CancelledBy         *string `json:"cancelledBy"`
	CancellationFee     *string `json:"cancellationFee"`
	AssignedAt          *string `json:"assignedAt"`
	ArrivedAt           *string `json:"arrivedAt"`
	StartedAt           *string `json:"startedAt"`
	CompletedAt         *string `json:"completedAt"`
	CancelledAt         *string `json:"cancelledAt"`
	UpdatedAt           string  `json:"updatedAt"`
}

func NewAdminRequestItem(r *domain.DispatchRequest) AdminRequestItem {
	return AdminRequestItem{
		ID:            r.ID.String(),
		PassengerID:   r.PassengerID.String(),
		DriverID:      uuidStr(r.DriverID),
		Status:        string(r.Status),
		OriginAddress: r.OriginAddress,
		DestAddress:   r.DestAddress,
		Fare:          r.PayableFare().StringFixed(2),
		ScheduledAt:   timeStr(r.ScheduledAt),
		CreatedAt:     r.CreatedAt.UTC().Format(time.RFC3339),
	}
}

func NewAdminRequestList(items []*domain.DispatchRequest, total, page, limit int) AdminRequestListResponse {
	out := make([]AdminRequestItem, 0, len(items))
	for _, r := range items {
		out = append(out, NewAdminRequestItem(r))
	}
	return AdminRequestListResponse{Items: out, Total: total, Page: page, Limit: limit}
}

func NewAdminRequestDetail(r *domain.DispatchRequest) AdminRequestDetail {
	currency := r.Currency
	if currency == "" {
		currency = "USD"
	}
	return AdminRequestDetail{
		AdminRequestItem:    NewAdminRequestItem(r),
		QuoteID:             r.QuoteID.String(),
		VehicleID:           uuidStr(r.VehicleID),
		QuotedFare:          r.Fare.StringFixed(2),
		FinalFare:           moneyStrPtr(r.FinalFare),
		Currency:            currency,
		OriginLat:           r.OriginLat,
		OriginLng:           r.OriginLng,
		DestLat:             r.DestLat,
		DestLng:             r.DestLng,
		DistanceKm:          r.DistanceKm,
		TripDurationSeconds: r.DurationSeconds,
		PickupEtaSeconds:    r.PickupETASecs,
		PaymentMethodID:     uuidStr(r.PaymentMethodID),
		CancelReason:        r.CancelReason,
		CancelledBy:         r.CancelledBy,
		CancellationFee:     moneyStrPtr(r.CancellationFee),
		AssignedAt:          timeStr(r.AssignedAt),
		ArrivedAt:           timeStr(r.ArrivedAt),
		StartedAt:           timeStr(r.StartedAt),
		CompletedAt:         timeStr(r.CompletedAt),
		CancelledAt:         timeStr(r.CancelledAt),
		UpdatedAt:           r.UpdatedAt.UTC().Format(time.RFC3339),
	}
}

func moneyStrPtr(d *decimal.Decimal) *string {
	if d == nil {
		return nil
	}
	s := d.StringFixed(2)
	return &s
}

func round4(v float64) float64 { return math.Round(v*10000) / 10000 }
