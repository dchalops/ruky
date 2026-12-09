package events

import (
	"context"
	"encoding/json"
	"fmt"
	"os"
	"time"

	amqp "github.com/rabbitmq/amqp091-go"
	"github.com/ruky-ec/dispatch-service/internal/config"
	"github.com/ruky-ec/dispatch-service/internal/domain"
	"github.com/ruky-ec/dispatch-service/internal/repository"
	"github.com/ruky-ec/dispatch-service/pkg/metrics"
	"go.uber.org/zap"
)

// ═════════════════════════════════════════════════════════════════════
// Outbox Worker — Polls outbox_events every 1s, publishes to RabbitMQ.
// Exchange: dispatch.events (topic)
// Events: dispatch.request_created, dispatch.new_offer,
//         dispatch.driver_assigned, dispatch.driver_arrived,
//         dispatch.trip_started, dispatch.completed, dispatch.cancelled
// ═════════════════════════════════════════════════════════════════════

type OutboxPublisher struct {
	cfg        *config.Config
	log        *zap.Logger
	outboxRepo repository.OutboxRepository
	conn       *amqp.Connection
	channel    *amqp.Channel
	workerID   string
}

func NewOutboxPublisher(
	cfg *config.Config,
	log *zap.Logger,
	outboxRepo repository.OutboxRepository,
	conn *amqp.Connection,
) (*OutboxPublisher, error) {
	ch, err := conn.Channel()
	if err != nil {
		return nil, fmt.Errorf("open channel: %w", err)
	}

	// Declare topic exchange
	if err := ch.ExchangeDeclare(cfg.RabbitMQExchange, "topic", true, false, false, false, nil); err != nil {
		return nil, fmt.Errorf("declare exchange: %w", err)
	}

	// Enable publisher confirms
	if err := ch.Confirm(false); err != nil {
		return nil, fmt.Errorf("enable confirms: %w", err)
	}

	hostname, _ := os.Hostname()
	workerID := fmt.Sprintf("%s-%d", hostname, os.Getpid())

	return &OutboxPublisher{
		cfg: cfg, log: log, outboxRepo: outboxRepo,
		conn: conn, channel: ch, workerID: workerID,
	}, nil
}

// Run starts the outbox worker loop. Blocks until ctx is cancelled.
func (p *OutboxPublisher) Run(ctx context.Context) {
	p.log.Info("outbox worker started", zap.String("workerID", p.workerID))

	for {
		select {
		case <-ctx.Done():
			p.log.Info("outbox worker stopping")
			return
		default:
		}

		processed, err := p.processBatch(ctx)
		if err != nil {
			p.log.Error("outbox worker error", zap.Error(err))
			metrics.OutboxWorkerErrors.Inc()
			time.Sleep(p.cfg.OutboxPollInterval * 5)
			continue
		}

		if processed == 0 {
			time.Sleep(p.cfg.OutboxPollInterval)
		}
		// If processed > 0, iterate immediately (may have more)
	}
}

func (p *OutboxPublisher) processBatch(ctx context.Context) (int, error) {
	// Claim batch atomically
	events, err := p.outboxRepo.ClaimBatch(ctx, p.cfg.OutboxBatchSize, p.workerID)
	if err != nil {
		return 0, fmt.Errorf("claim batch: %w", err)
	}
	if len(events) == 0 {
		return 0, nil
	}

	processed := 0

	// Publish each event
	for _, evt := range events {
		message := map[string]interface{}{
			"event_id":       evt.ID,
			"event_type":     evt.EventType,
			"aggregate_type": evt.AggregateType,
			"aggregate_id":   evt.AggregateID.String(),
			"payload":        evt.Payload,
			"timestamp":      evt.CreatedAt.Format(time.RFC3339),
			"metadata": map[string]string{
				"source_service": "dispatch-service",
			},
		}

		body, _ := json.Marshal(message)

		confirm, err := p.channel.PublishWithDeferredConfirmWithContext(ctx,
			p.cfg.RabbitMQExchange, // exchange
			evt.EventType,          // routing key
			true,                   // mandatory
			false,                  // immediate
			amqp.Publishing{
				ContentType:  "application/json",
				DeliveryMode: amqp.Persistent,
				MessageId:    fmt.Sprintf("%d", evt.ID),
				Timestamp:    evt.CreatedAt,
				Body:         body,
			},
		)

		if err != nil {
			p.handlePublishError(ctx, evt, err)
			continue
		}

		// Wait for broker confirm
		if confirm != nil {
			ok := confirm.Wait()
			if !ok {
				p.handlePublishError(ctx, evt, fmt.Errorf("publish NACK"))
				continue
			}
		}

		// Success
		if err := p.outboxRepo.MarkProcessed(ctx, evt.ID); err != nil {
			p.log.Error("mark processed failed", zap.Int64("eventId", evt.ID), zap.Error(err))
		}

		processed++
		metrics.OutboxEventsPublished.WithLabelValues(evt.EventType).Inc()
	}

	// Update lag metric
	lag, err := p.outboxRepo.OldestPendingAge(ctx)
	if err == nil {
		metrics.OutboxLag.Set(lag)
	}

	return processed, nil
}

func (p *OutboxPublisher) handlePublishError(ctx context.Context, evt *domain.OutboxEvent, err error) {
	newAttempts := evt.Attempts + 1

	if markErr := p.outboxRepo.MarkFailed(ctx, evt.ID, newAttempts, err.Error(), p.cfg.OutboxMaxAttempts); markErr != nil {
		p.log.Error("mark failed error", zap.Int64("eventId", evt.ID), zap.Error(markErr))
	}

	if newAttempts >= p.cfg.OutboxMaxAttempts {
		p.log.Error("event moved to DEAD_LETTER", zap.Int64("eventId", evt.ID), zap.String("type", evt.EventType))
		metrics.OutboxDeadLetters.WithLabelValues(evt.EventType).Inc()
	} else {
		p.log.Warn("event publish retry scheduled",
			zap.Int64("eventId", evt.ID),
			zap.Int("attempt", newAttempts),
			zap.Error(err),
		)
		metrics.OutboxRetries.WithLabelValues(evt.EventType).Inc()
	}
}

func (p *OutboxPublisher) Close() {
	if p.channel != nil {
		_ = p.channel.Close()
	}
}
