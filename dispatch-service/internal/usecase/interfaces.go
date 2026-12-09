package usecase

import (
	"context"

	"github.com/google/uuid"
	"github.com/ruky-ec/dispatch-service/internal/domain"
	"github.com/ruky-ec/dispatch-service/internal/transport/http/dto"
)

// CreateQuoteUseCase generates a dispatch quote with pricing and ETA.
type CreateQuoteUseCase interface {
	Execute(ctx context.Context, userID uuid.UUID, req *dto.QuoteRequest) (*domain.DispatchQuote, error)
}

// CreateRequestUseCase confirms a ride request from a valid quote.
type CreateRequestUseCase interface {
	Execute(ctx context.Context, userID uuid.UUID, req *dto.CreateRequestDTO, idempotencyKey string) (*domain.DispatchRequest, error)
}

// AsyncDispatchUseCase runs the core dispatch algorithm (called as goroutine).
type AsyncDispatchUseCase interface {
	Run(ctx context.Context, requestID uuid.UUID)
	// ResumeSearching restarts (or expires) searches left by a restart.
	ResumeSearching(ctx context.Context) int
}

// RespondOfferUseCase handles driver accept/reject of an offer. Accepting
// assigns the driver to the request synchronously (SEARCHING -> ASSIGNED).
type RespondOfferUseCase interface {
	Execute(ctx context.Context, offerID, driverID uuid.UUID, accepted bool) error
}

// CancelRequestUseCase handles passenger-initiated cancellation.
type CancelRequestUseCase interface {
	Execute(ctx context.Context, requestID, userID uuid.UUID, reason string) (*CancelResult, error)
}

// ChangeDestinationUseCase handles mid-trip destination changes.
type ChangeDestinationUseCase interface {
	Execute(ctx context.Context, requestID, userID uuid.UUID, req *dto.ChangeDestDTO) (*ChangeDestResult, error)
	Confirm(ctx context.Context, requestID, userID uuid.UUID, changeID string) error
}

// GetRequestUseCase retrieves a request by ID (passenger, assigned driver,
// driver with a live offer, or back-office roles).
type GetRequestUseCase interface {
	Execute(ctx context.Context, requestID, userID uuid.UUID, role string) (*domain.DispatchRequest, error)
	// ListMine lists the caller's own requests (passenger history, incl. SCHEDULED).
	ListMine(ctx context.Context, userID uuid.UUID, page, limit int, statusCSV string) (*AdminRequestPage, error)
}

// DriverTripUseCase drives the private-trip lifecycle from the assigned
// driver's side:
//
//	ASSIGNED       --arrive-->   DRIVER_ARRIVED
//	DRIVER_ARRIVED --start-->    ON_TRIP
//	ON_TRIP        --complete--> COMPLETED      (fare finalized per ADR-008)
//	ASSIGNED       --cancel-->   SEARCHING      (driver backs out, re-dispatch)
//	DRIVER_ARRIVED --cancel-->   CANCELLED      (passenger no-show, after wait)
type DriverTripUseCase interface {
	Get(ctx context.Context, requestID, driverID uuid.UUID) (*domain.DispatchRequest, error)
	Arrive(ctx context.Context, requestID, driverID uuid.UUID) (*domain.DispatchRequest, error)
	Start(ctx context.Context, requestID, driverID uuid.UUID) (*domain.DispatchRequest, error)
	Complete(ctx context.Context, requestID, driverID uuid.UUID) (*domain.DispatchRequest, error)
	Cancel(ctx context.Context, requestID, driverID uuid.UUID, reason string) (*domain.DispatchRequest, error)
}

// ── Result types ────────────────────────────────────────────────────

type CancelResult struct {
	RequestID       string  `json:"request_id"`
	Status          string  `json:"status"`
	CancellationFee float64 `json:"cancellation_fee"`
	Currency        string  `json:"currency"`
	Reason          string  `json:"reason"`
}

type ChangeDestResult struct {
	ChangeID           string  `json:"change_id"`
	RequestID          string  `json:"request_id"`
	DeltaFare          float64 `json:"delta_fare"`
	NewTotal           float64 `json:"new_total"`
	Currency           string  `json:"currency"`
	NewDistanceKm      float64 `json:"new_distance_km"`
	NewDurationSeconds int     `json:"new_duration_seconds"`
	NewDestLat         float64 `json:"new_dest_lat"`
	NewDestLng         float64 `json:"new_dest_lng"`
	NewDestAddr        string  `json:"new_dest_address"`
	ExpiresAt          string  `json:"expires_at"`
}
