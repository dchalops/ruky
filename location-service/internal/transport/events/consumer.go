package events

import (
	"context"
	"encoding/json"
	"fmt"

	amqp "github.com/rabbitmq/amqp091-go"
	locws "github.com/ruky-app/location-service/internal/websocket"
	"github.com/ruky-app/location-service/internal/usecase"
	"go.uber.org/zap"
)

type EventConsumer struct {
	log        *zap.Logger
	conn       *amqp.Connection
	hub        *locws.Hub
	geofenceUC *usecase.GeofenceCheckUseCase
}

func NewEventConsumer(
	log *zap.Logger,
	conn *amqp.Connection,
	hub *locws.Hub,
	geofenceUC *usecase.GeofenceCheckUseCase,
) *EventConsumer {
	return &EventConsumer{
		log: log, conn: conn,
		hub: hub, geofenceUC: geofenceUC,
	}
}

func (c *EventConsumer) Start(ctx context.Context) error {
	ch, err := c.conn.Channel()
	if err != nil {
		return fmt.Errorf("open channel: %w", err)
	}

	// Declare queues and bind to booking.events exchange
	queues := []struct {
		queue    string
		exchange string
		key      string
	}{
		{"location.trip.started", "booking.events", "trip.started"},
		{"location.trip.completed", "booking.events", "trip.completed"},
	}

	for _, q := range queues {
		if _, err := ch.QueueDeclare(q.queue, true, false, false, false, nil); err != nil {
			return fmt.Errorf("declare queue %s: %w", q.queue, err)
		}
		_ = ch.ExchangeDeclare(q.exchange, "topic", true, false, false, false, nil)
		if err := ch.QueueBind(q.queue, q.key, q.exchange, false, nil); err != nil {
			return fmt.Errorf("bind queue %s: %w", q.queue, err)
		}
	}

	go c.consume(ctx, ch, "location.trip.started", c.handleTripStarted)
	go c.consume(ctx, ch, "location.trip.completed", c.handleTripCompleted)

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

// handleTripStarted broadcasts trip start to WS room.
func (c *EventConsumer) handleTripStarted(_ context.Context, body []byte) error {
	var evt struct {
		Payload struct {
			TripInstanceID string `json:"tripInstanceId"`
			DriverID       string `json:"driverId"`
		} `json:"payload"`
	}
	if err := json.Unmarshal(body, &evt); err != nil {
		return fmt.Errorf("unmarshal: %w", err)
	}

	c.hub.Broadcast(evt.Payload.TripInstanceID, map[string]interface{}{
		"type": "trip_started",
		"payload": map[string]interface{}{
			"tripInstanceId": evt.Payload.TripInstanceID,
			"driverId":       evt.Payload.DriverID,
		},
	})

	c.log.Info("trip started event broadcast",
		zap.String("tripId", evt.Payload.TripInstanceID),
	)
	return nil
}

// handleTripCompleted broadcasts trip completion and cleans up geofence state.
func (c *EventConsumer) handleTripCompleted(_ context.Context, body []byte) error {
	var evt struct {
		Payload struct {
			TripInstanceID string `json:"tripInstanceId"`
		} `json:"payload"`
	}
	if err := json.Unmarshal(body, &evt); err != nil {
		return fmt.Errorf("unmarshal: %w", err)
	}

	c.hub.Broadcast(evt.Payload.TripInstanceID, map[string]interface{}{
		"type": "trip_completed",
		"payload": map[string]interface{}{
			"tripInstanceId": evt.Payload.TripInstanceID,
		},
	})

	// Cleanup geofence state
	if c.geofenceUC != nil {
		c.geofenceUC.CleanupTrip(evt.Payload.TripInstanceID)
	}

	c.log.Info("trip completed event broadcast + geofence cleanup",
		zap.String("tripId", evt.Payload.TripInstanceID),
	)
	return nil
}
