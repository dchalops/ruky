package redis

import (
	"context"
	"encoding/json"
	"fmt"
	"time"

	goredis "github.com/redis/go-redis/v9"
	"github.com/ruky-app/pricing-service/internal/repository"
)

type PricingRuleCache struct {
	client *goredis.Client
}

func NewPricingRuleCache(client *goredis.Client) *PricingRuleCache {
	return &PricingRuleCache{client: client}
}

func (c *PricingRuleCache) GetPricingRule(ctx context.Context, key string) (*repository.PricingRule, error) {
	data, err := c.client.Get(ctx, "pricing_rule:"+key).Bytes()
	if err != nil {
		return nil, err
	}
	var rule repository.PricingRule
	if err := json.Unmarshal(data, &rule); err != nil {
		return nil, err
	}
	return &rule, nil
}

func (c *PricingRuleCache) SetPricingRule(ctx context.Context, key string, rule *repository.PricingRule) error {
	data, _ := json.Marshal(rule)
	return c.client.Set(ctx, "pricing_rule:"+key, data, 5*time.Minute).Err()
}

func (c *PricingRuleCache) InvalidatePricingRule(ctx context.Context, key string) error {
	return c.client.Del(ctx, "pricing_rule:"+key).Err()
}

// InvalidateAllPricingRules drops every cached shared pricing rule. A rule
// change can affect many routes (category/global rules), so it is cheaper to
// clear them all than to work out which route:date keys are affected.
func (c *PricingRuleCache) InvalidateAllPricingRules(ctx context.Context) (int, error) {
	deleted := 0
	iter := c.client.Scan(ctx, 0, "pricing_rule:*", 200).Iterator()
	batch := make([]string, 0, 200)
	flush := func() error {
		if len(batch) == 0 {
			return nil
		}
		n, err := c.client.Del(ctx, batch...).Result()
		deleted += int(n)
		batch = batch[:0]
		return err
	}
	for iter.Next(ctx) {
		batch = append(batch, iter.Val())
		if len(batch) == cap(batch) {
			if err := flush(); err != nil {
				return deleted, err
			}
		}
	}
	if err := iter.Err(); err != nil {
		return deleted, err
	}
	return deleted, flush()
}

func (c *PricingRuleCache) GetQuote(ctx context.Context, quoteID string) ([]byte, error) {
	return c.client.Get(ctx, "quote:"+quoteID).Bytes()
}

func (c *PricingRuleCache) SetQuote(ctx context.Context, quoteID string, data []byte, ttl time.Duration) error {
	return c.client.Set(ctx, "quote:"+quoteID, data, ttl).Err()
}

func (c *PricingRuleCache) GetMapboxRoute(ctx context.Context, originGH, destGH string) ([]byte, error) {
	key := fmt.Sprintf("mapbox:route:%s:%s", originGH, destGH)
	return c.client.Get(ctx, key).Bytes()
}

func (c *PricingRuleCache) SetMapboxRoute(ctx context.Context, originGH, destGH string, data []byte) error {
	key := fmt.Sprintf("mapbox:route:%s:%s", originGH, destGH)
	return c.client.Set(ctx, key, data, 30*time.Second).Err()
}

func (c *PricingRuleCache) GetSurgeZones(ctx context.Context, geohash6 string) ([]byte, error) {
	return c.client.Get(ctx, "surge:"+geohash6).Bytes()
}

func (c *PricingRuleCache) SetSurgeZones(ctx context.Context, geohash6 string, data []byte) error {
	return c.client.Set(ctx, "surge:"+geohash6, data, 30*time.Second).Err()
}
