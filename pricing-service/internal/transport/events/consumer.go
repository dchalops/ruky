package events

import (
	"context"
	"encoding/json"
	"fmt"

	amqp "github.com/rabbitmq/amqp091-go"
	"github.com/ruky-app/pricing-service/internal/repository/redis"
	"go.uber.org/zap"
)

// ═════════════════════════════════════════════════════════════════════
// Consumer — Listens for catalog events to invalidate pricing rule cache
// ═════════════════════════════════════════════════════════════════════

type EventConsumer struct {
	log               *zap.Logger
	conn              *amqp.Connection
	pricingRuleCache  *redis.PricingRuleCache
}

func NewEventConsumer(
	log *zap.Logger,
	conn *amqp.Connection,
	pricingRuleCache *redis.PricingRuleCache,
) *EventConsumer {
	return &EventConsumer{
		log:              log,
		conn:             conn,
		pricingRuleCache: pricingRuleCache,
	}
}

func (c *EventConsumer) Start(ctx context.Context) error {
	ch, err := c.conn.Channel()
	if err != nil {
		return fmt.Errorf("open channel: %w", err)
	}

	// Declare queues and bind to exchanges
	queues := []struct {
		queue    string
		exchange string
		key      string
	}{
		{"pricing.rule.updated", "catalog.events", "pricing-rule.updated"},
	}

	for _, q := range queues {
		if _, err := ch.QueueDeclare(q.queue, true, false, false, false, nil); err != nil {
			return fmt.Errorf("declare queue %s: %w", q.queue, err)
		}
		// Ensure exchange exists
		_ = ch.ExchangeDeclare(q.exchange, "topic", true, false, false, false, nil)
		if err := ch.QueueBind(q.queue, q.key, q.exchange, false, nil); err != nil {
			return fmt.Errorf("bind queue %s: %w", q.queue, err)
		}
	}

	// pricing-rule.updated consumer
	go c.consume(ctx, ch, "pricing.rule.updated", c.handlePricingRuleUpdated)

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
				_ = msg.Nack(false, true) // requeue
			} else {
				_ = msg.Ack(false)
			}
		}
	}
}

// ─── Pricing Rule Updated ──────────────────────────────────────────
// catalog-service publishes {event, timestamp, data:{ruleId, ruleKey, mode,
// routeId, categoryId, ...}} on catalog.events. Any rule change may affect
// several routes (category / global rules), so all cached rules are dropped.
func (c *EventConsumer) handlePricingRuleUpdated(ctx context.Context, body []byte) error {
	type rulePayload struct {
		RuleID  string `json:"ruleId"`
		RuleKey string `json:"ruleKey"`
		RouteID string `json:"routeId"`
	}
	var evt struct {
		Data    *rulePayload `json:"data"`
		Payload *rulePayload `json:"payload"` // legacy envelope
	}
	if err := json.Unmarshal(body, &evt); err != nil {
		return fmt.Errorf("unmarshal: %w", err)
	}
	p := evt.Data
	if p == nil {
		p = evt.Payload
	}
	if p == nil {
		p = &rulePayload{}
	}

	n, err := c.pricingRuleCache.InvalidateAllPricingRules(ctx)
	if err != nil {
		c.log.Warn("failed to invalidate pricing rule cache", zap.String("ruleId", p.RuleID), zap.Error(err))
		return nil // cache entries expire on their own (5 min TTL)
	}

	c.log.Info("pricing rule updated — cache invalidated",
		zap.String("ruleId", p.RuleID),
		zap.String("ruleKey", p.RuleKey),
		zap.String("routeId", p.RouteID),
		zap.Int("keysDeleted", n),
	)
	return nil
}
