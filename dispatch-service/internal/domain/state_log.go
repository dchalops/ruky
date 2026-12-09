package domain

import (
	"time"

	"github.com/google/uuid"
)

// DispatchStateLog records a state transition for audit.
type DispatchStateLog struct {
	ID          uuid.UUID              `json:"id"`
	RequestID   uuid.UUID              `json:"request_id"`
	FromStatus  *string                `json:"from_status,omitempty"`
	ToStatus    string                 `json:"to_status"`
	TriggeredBy string                 `json:"triggered_by"`
	ActorID     *uuid.UUID             `json:"actor_id,omitempty"`
	Metadata    map[string]interface{} `json:"metadata,omitempty"`
	CreatedAt   time.Time              `json:"created_at"`
}
