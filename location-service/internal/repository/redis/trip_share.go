package redis

import (
	"context"
	"encoding/json"
	"errors"
	"time"

	goredis "github.com/redis/go-redis/v9"
	"github.com/ruky-app/location-service/internal/domain"
)

// TripShareRepo stores public trip links in Redis (`trip_share:{token}`,
// expiring with the link).
type TripShareRepo struct {
	rdb *goredis.Client
}

func NewTripShareRepo(rdb *goredis.Client) *TripShareRepo {
	return &TripShareRepo{rdb: rdb}
}

func shareKey(token string) string { return "trip_share:" + token }

func (r *TripShareRepo) Save(ctx context.Context, s *domain.TripShare) error {
	data, err := json.Marshal(s)
	if err != nil {
		return err
	}
	ttl := time.Until(s.ExpiresAt)
	if ttl <= 0 {
		ttl = time.Minute
	}
	return r.rdb.Set(ctx, shareKey(s.Token), data, ttl).Err()
}

// Get returns nil when the link does not exist or expired.
func (r *TripShareRepo) Get(ctx context.Context, token string) (*domain.TripShare, error) {
	data, err := r.rdb.Get(ctx, shareKey(token)).Bytes()
	if errors.Is(err, goredis.Nil) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	var s domain.TripShare
	if err := json.Unmarshal(data, &s); err != nil {
		return nil, err
	}
	return &s, nil
}

func (r *TripShareRepo) Delete(ctx context.Context, token string) error {
	return r.rdb.Del(ctx, shareKey(token)).Err()
}
