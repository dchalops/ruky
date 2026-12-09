package domain

import (
	"time"

	"github.com/google/uuid"
)

// OfferStatus represents the state of a dispatch offer.
type OfferStatus string

const (
	OfferStatusPending  OfferStatus = "PENDING"
	OfferStatusAccepted OfferStatus = "ACCEPTED"
	OfferStatusRejected OfferStatus = "REJECTED"
	OfferStatusExpired  OfferStatus = "EXPIRED"
)

// Rejection reasons stored on dispatch_offers.rejection_reason.
const (
	OfferReasonDriverRejected  = "DRIVER_REJECTED"
	OfferReasonDriverCancelled = "DRIVER_CANCELLED"
	OfferReasonRequestClosed   = "REQUEST_NOT_AVAILABLE"
)

// DispatchOffer represents an offer sent to a candidate driver.
type DispatchOffer struct {
	ID               uuid.UUID   `json:"id"`
	RequestID        uuid.UUID   `json:"request_id"`
	DriverID         uuid.UUID   `json:"driver_id"`
	Score            float64     `json:"score"`
	PickupETASeconds int         `json:"pickup_eta_seconds"`
	Status           OfferStatus `json:"status"`
	RejectionReason  *string     `json:"rejection_reason,omitempty"`
	ExpiresAt        time.Time   `json:"expires_at"`
	RespondedAt      *time.Time  `json:"responded_at,omitempty"`
	CreatedAt        time.Time   `json:"created_at"`
}
