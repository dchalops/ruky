package redis

import (
	"context"
	"fmt"
	"math/rand"
	"time"

	"github.com/google/uuid"
	goredis "github.com/redis/go-redis/v9"
	"github.com/ruky-app/matching-service/internal/domain"
	"github.com/ruky-app/matching-service/internal/repository"
)

var releaseScript = goredis.NewScript(`
	if redis.call("GET", KEYS[1]) == ARGV[1] then
		return redis.call("DEL", KEYS[1])
	else
		return 0
	end
`)

type LockManager struct {
	client *goredis.Client
}

func NewLockManager(client *goredis.Client) repository.LockManager {
	return &LockManager{client: client}
}

func (lm *LockManager) Acquire(
	ctx context.Context,
	key string,
	ttl time.Duration,
	maxRetries int,
	baseDelay, maxDelay time.Duration,
) (string, error) {
	token := uuid.New().String()
	lockKey := "dlock:" + key

	for attempt := 0; attempt <= maxRetries; attempt++ {
		ok, err := lm.client.SetNX(ctx, lockKey, token, ttl).Result()
		if err != nil {
			return "", fmt.Errorf("redis SETNX error: %w", err)
		}
		if ok {
			return token, nil
		}

		if attempt < maxRetries {
			delay := baseDelay * time.Duration(1<<uint(attempt))
			if delay > maxDelay {
				delay = maxDelay
			}
			jitter := time.Duration(rand.Int63n(int64(delay) / 2))
			delay = delay + jitter - (delay / 4)

			select {
			case <-ctx.Done():
				return "", ctx.Err()
			case <-time.After(delay):
				continue
			}
		}
	}

	return "", domain.ErrLockTimeout
}

func (lm *LockManager) Release(ctx context.Context, key string, token string) error {
	lockKey := "dlock:" + key
	result, err := releaseScript.Run(ctx, lm.client, []string{lockKey}, token).Int64()
	if err != nil {
		return fmt.Errorf("redis release error: %w", err)
	}
	if result == 0 {
		return domain.ErrLockNotHeld
	}
	return nil
}
