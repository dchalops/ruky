package redis

import (
	"context"
	"crypto/sha256"
	"errors"
	"fmt"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/ruky-app/booking-service/internal/repository"
)

// IdempotencyRepo uses PostgreSQL for durable idempotency (Prompt 4 §8B).
type IdempotencyRepo struct {
	pool *pgxpool.Pool
}

func NewIdempotencyRepo(pool *pgxpool.Pool) repository.IdempotencyRepository {
	return &IdempotencyRepo{pool: pool}
}

func (r *IdempotencyRepo) Get(ctx context.Context, key string) (*repository.IdempotencyEntry, error) {
	var entry repository.IdempotencyEntry
	var body []byte
	err := r.pool.QueryRow(ctx, `
		SELECT key,user_id,request_hash,status,response_status,response_body,expires_at
		FROM idempotency_keys WHERE key=$1 AND expires_at > NOW()`, key).Scan(
		&entry.Key, &entry.UserID, &entry.RequestHash, &entry.Status,
		&entry.ResponseStatus, &body, &entry.ExpiresAt,
	)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	entry.ResponseBody = body
	return &entry, nil
}

func (r *IdempotencyRepo) Create(ctx context.Context, key string, userID uuid.UUID, requestHash string) error {
	_, err := r.pool.Exec(ctx, `
		INSERT INTO idempotency_keys (key,user_id,request_hash,status,response_status,response_body,created_at,expires_at)
		VALUES ($1,$2,$3,'PROCESSING',0,'{}',NOW(),NOW()+INTERVAL '24 hours')`,
		key, userID, requestHash,
	)
	if err != nil {
		return fmt.Errorf("create idempotency entry: %w", err)
	}
	return nil
}

func (r *IdempotencyRepo) SetCompleted(ctx context.Context, key string, statusCode int, body []byte) error {
	_, err := r.pool.Exec(ctx, `
		UPDATE idempotency_keys SET status='COMPLETED', response_status=$2, response_body=$3
		WHERE key=$1`, key, statusCode, body)
	return err
}

func (r *IdempotencyRepo) SetFailed(ctx context.Context, key string, statusCode int, body []byte) error {
	_, err := r.pool.Exec(ctx, `
		UPDATE idempotency_keys SET status='FAILED', response_status=$2, response_body=$3
		WHERE key=$1`, key, statusCode, body)
	return err
}

func (r *IdempotencyRepo) CleanupExpired(ctx context.Context) (int64, error) {
	tag, err := r.pool.Exec(ctx, `DELETE FROM idempotency_keys WHERE expires_at < NOW()`)
	if err != nil {
		return 0, err
	}
	return tag.RowsAffected(), nil
}

// HashRequestBody returns a SHA-256 hex digest of the JSON body.
func HashRequestBody(body []byte) string {
	h := sha256.Sum256(body)
	return fmt.Sprintf("%x", h)
}
