package events

import (
	"context"
	"encoding/json"
	"fmt"

	"github.com/google/uuid"
	amqp "github.com/rabbitmq/amqp091-go"
	"github.com/ruky-app/matching-service/internal/domain"
	"github.com/ruky-app/matching-service/internal/repository"
	"go.uber.org/zap"
)

type EventConsumer struct {
	log        *zap.Logger
	conn       *amqp.Connection
	assignRepo repository.AssignmentRepository
	tripRepo   repository.TripInstanceRepository
	outboxRepo repository.OutboxRepository
	txMgr      repository.TxManager
}

func NewEventConsumer(
	log *zap.Logger, conn *amqp.Connection,
	assignRepo repository.AssignmentRepository,
	tripRepo repository.TripInstanceRepository,
	outboxRepo repository.OutboxRepository,
	txMgr repository.TxManager,
) *EventConsumer {
	return &EventConsumer{
		log: log, conn: conn, assignRepo: assignRepo,
		tripRepo: tripRepo, outboxRepo: outboxRepo, txMgr: txMgr,
	}
}

func (c *EventConsumer) Start(ctx context.Context) error {
	ch, err := c.conn.Channel()
	if err != nil {
		return fmt.Errorf("open channel: %w", err)
	}

	// Listen for booking.cancelled → release assignment
	if _, err := ch.QueueDeclare("matching.booking.cancelled", true, false, false, false, nil); err != nil {
		return fmt.Errorf("declare queue: %w", err)
	}
	_ = ch.ExchangeDeclare("booking.events", "topic", true, false, false, false, nil)
	if err := ch.QueueBind("matching.booking.cancelled", "booking.cancelled", "booking.events", false, nil); err != nil {
		return fmt.Errorf("bind queue: %w", err)
	}

	go c.consume(ctx, ch, "matching.booking.cancelled", c.handleBookingCancelled)

	c.log.Info("event consumers started")
	return nil
}

func (c *EventConsumer) consume(ctx context.Context, ch *amqp.Channel, queue string, handler func(context.Context, []byte) error) {
	msgs, err := ch.Consume(queue, "", false, false, false, false, nil)
	if err != nil {
		c.log.Error("consume failed", zap.String("queue", queue), zap.Error(err))
		return
	}
	for {
		select {
		case <-ctx.Done():
			return
		case msg, ok := <-msgs:
			if !ok {
				return
			}
			if err := handler(ctx, msg.Body); err != nil {
				c.log.Error("handle event failed", zap.String("queue", queue), zap.Error(err))
				_ = msg.Nack(false, true)
			} else {
				_ = msg.Ack(false)
			}
		}
	}
}

func (c *EventConsumer) handleBookingCancelled(ctx context.Context, body []byte) error {
	var evt struct {
		Payload struct {
			BookingID string `json:"bookingId"`
			Seats     int    `json:"seats"`
		} `json:"payload"`
	}
	if err := json.Unmarshal(body, &evt); err != nil {
		return fmt.Errorf("unmarshal: %w", err)
	}

	bookingID, _ := uuid.Parse(evt.Payload.BookingID)

	assignment, err := c.assignRepo.FindByBookingID(ctx, bookingID)
	if err != nil || assignment == nil {
		c.log.Warn("booking cancelled: no assignment found", zap.String("bookingId", bookingID.String()))
		return nil
	}

	tx, err := c.txMgr.Begin(ctx)
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx)

	seats := evt.Payload.Seats
	if seats <= 0 {
		seats = 1
	}

	if err := c.tripRepo.DecrementPassengers(ctx, tx, assignment.TripInstanceID, seats); err != nil {
		return fmt.Errorf("decrement passengers: %w", err)
	}

	_ = c.outboxRepo.Insert(ctx, tx, &domain.OutboxEvent{
		AggregateType: "assignment",
		AggregateID:   assignment.ID,
		EventType:     "match.released",
		Payload: map[string]interface{}{
			"assignmentId":   assignment.ID.String(),
			"bookingId":      bookingID.String(),
			"tripInstanceId": assignment.TripInstanceID.String(),
		},
		Status: domain.OutboxPending,
	})

	return tx.Commit(ctx)
}
