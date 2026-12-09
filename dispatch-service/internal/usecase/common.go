package usecase

import (
	"github.com/ruky-ec/dispatch-service/internal/client"
	"context"
	"time"

	"github.com/google/uuid"
	"github.com/ruky-ec/dispatch-service/internal/domain"
	"github.com/ruky-ec/dispatch-service/internal/repository"
	"github.com/shopspring/decimal"
)

// Broadcaster pushes real-time messages to the WebSocket room of a request
// (/ws/dispatch/request/:id). Implemented by *websocket.Hub.
type Broadcaster interface {
	Broadcast(requestID string, payload interface{})
}

// adminRoles may read any dispatch request (support / back-office, and
// SERVICE tokens such as admin-bff's).
var adminRoles = map[string]bool{"ADMIN": true, "SUPER_ADMIN": true, "SUPPORT": true, "SERVICE": true}

// wsMessage builds the standard WS envelope: {"type": T, "payload": {...}}.
// Every payload carries request_id and status so clients can always re-sync.
func wsMessage(msgType string, requestID uuid.UUID, status domain.DispatchRequestStatus, extra map[string]interface{}) map[string]interface{} {
	payload := map[string]interface{}{
		"request_id": requestID.String(),
		"status":     string(status),
	}
	for k, v := range extra {
		payload[k] = v
	}
	return map[string]interface{}{"type": msgType, "payload": payload}
}

// money formats an amount for event payloads ("7.40").
func money(d decimal.Decimal) string { return d.StringFixed(2) }

// moneyFloat rounds an amount to cents for JSON numbers.
func moneyFloat(d decimal.Decimal) float64 { return d.Round(2).InexactFloat64() }

func rfc3339(t time.Time) string { return t.UTC().Format(time.RFC3339) }

func uuidPtrString(id *uuid.UUID) interface{} {
	if id == nil {
		return nil
	}
	return id.String()
}

// canViewRequest implements read access to a request: the passenger, the
// assigned driver, back-office roles, or a driver holding a live (PENDING or
// ACCEPTED) offer for it.
func canViewRequest(ctx context.Context, offerRepo repository.OfferRepository, req *domain.DispatchRequest, userID uuid.UUID, role string) bool {
	if req.PassengerID == userID || req.IsAssignedTo(userID) || adminRoles[role] {
		return true
	}
	if offerRepo == nil {
		return false
	}
	offer, err := offerRepo.GetByRequestAndDriver(ctx, req.ID, userID)
	if err != nil || offer == nil {
		return false
	}
	return offer.Status == domain.OfferStatusPending || offer.Status == domain.OfferStatusAccepted
}

// settingsAware use cases read admin-editable settings (search window).
type settingsAware interface{ setSettings(client.SettingsClient) }

// UseSettings gives the admin-editable settings to the use cases that need them.
func UseSettings(s client.SettingsClient, useCases ...interface{}) {
	for _, u := range useCases {
		if a, ok := u.(settingsAware); ok {
			a.setSettings(s)
		}
	}
}
