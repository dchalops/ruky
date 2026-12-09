package domain

import (
	"time"

	"github.com/google/uuid"
)

type OutboxStatus string

const (
	OutboxPending    OutboxStatus = "PENDING"
	OutboxProcessing OutboxStatus = "PROCESSING"
	OutboxProcessed  OutboxStatus = "PROCESSED"
	OutboxDeadLetter OutboxStatus = "DEAD_LETTER"
)

type OutboxEvent struct {
	ID            int64                  `json:"id"`
	AggregateType string                 `json:"aggregateType"`
	AggregateID   uuid.UUID              `json:"aggregateId"`
	EventType     string                 `json:"eventType"`
	Payload       map[string]interface{} `json:"payload"`
	Status        OutboxStatus           `json:"status"`
	Attempts      int                    `json:"attempts"`
	LastError     *string                `json:"lastError,omitempty"`
	ScheduledAt   *time.Time             `json:"scheduledAt,omitempty"`
	CreatedAt     time.Time              `json:"createdAt"`
	ProcessedAt   *time.Time             `json:"processedAt,omitempty"`
}

// Aggregate types used in outbox_events.aggregate_type.
const (
	AggregateDispatchRequest = "DISPATCH_REQUEST"
	AggregateDispatchOffer   = "DISPATCH_OFFER"
)

// Outbox event types. The event type is also the RabbitMQ routing key on the
// dispatch.events topic exchange.
const (
	EventRequestCreated  = "dispatch.request_created"
	EventNewOffer        = "dispatch.new_offer"
	EventDriverAssigned  = "dispatch.driver_assigned"
	EventDriverArrived   = "dispatch.driver_arrived"
	EventTripStarted     = "dispatch.trip_started"
	EventCompleted       = "dispatch.completed"
	EventCancelled       = "dispatch.cancelled"
	EventDriverCancelled = "dispatch.driver_cancelled"
)

// WebSocket message types broadcast on /ws/dispatch/request/:id.
// Every message has the shape {"type": <WSType>, "payload": {...}} and every
// payload carries "request_id" and "status".
const (
	WSDriverFound        = "DRIVER_FOUND"
	WSDriverAccepted     = "DRIVER_ACCEPTED"
	WSDriverArrived      = "DRIVER_ARRIVED"
	WSOnTrip             = "ON_TRIP"
	WSCompleted          = "COMPLETED"
	WSCancelled          = "CANCELLED"
	WSDriverCancelled    = "DRIVER_CANCELLED"
	WSDestinationChanged = "DESTINATION_CHANGED"
	// WSSearchStarted: a SCHEDULED request was activated (now SEARCHING).
	WSSearchStarted = "SEARCH_STARTED"
)
