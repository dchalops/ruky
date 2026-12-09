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
