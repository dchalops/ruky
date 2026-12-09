package postgres

import (
	"context"
	"encoding/json"
	"math"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/ruky-app/booking-service/internal/domain"
	"github.com/ruky-app/booking-service/internal/repository"
)

type OutboxRepo struct {
	pool *pgxpool.Pool
}

func NewOutboxRepo(pool *pgxpool.Pool) repository.OutboxRepository {
	return &OutboxRepo{pool: pool}
}

func (r *OutboxRepo) Insert(ctx context.Context, tx pgx.Tx, evt *domain.OutboxEvent) error {
	payload, _ := json.Marshal(evt.Payload)
	_, err := tx.Exec(ctx, `
		INSERT INTO outbox_events (aggregate_type,aggregate_id,event_type,payload,status,attempts,created_at)
		VALUES ($1,$2,$3,$4,'PENDING',0,NOW())`,
		evt.AggregateType, evt.AggregateID, evt.EventType, payload,
	)
	return err
}

func (r *OutboxRepo) ExistsSince(ctx context.Context, tx pgx.Tx, aggregateID uuid.UUID, eventType, driverID string, since time.Time) (bool, error) {
	var exists bool
	err := tx.QueryRow(ctx, `
		SELECT EXISTS(
			SELECT 1 FROM outbox_events
			WHERE aggregate_id=$1 AND event_type=$2
			  AND payload->>'driverId'=$3 AND created_at >= $4
		)`, aggregateID, eventType, driverID, since).Scan(&exists)
	return exists, err
}

func (r *OutboxRepo) ClaimBatch(ctx context.Context, batchSize int, workerID string) ([]*domain.OutboxEvent, error) {
	rows, err := r.pool.Query(ctx, `
		UPDATE outbox_events
		SET status='PROCESSING', processed_at=NOW()
		WHERE id IN (
			SELECT id FROM outbox_events
			WHERE status='PENDING'
			  AND (scheduled_at IS NULL OR scheduled_at <= NOW())
			ORDER BY created_at ASC
			LIMIT $1
			FOR UPDATE SKIP LOCKED
		)
		RETURNING id,aggregate_type,aggregate_id,event_type,payload,status,attempts,
			last_error,scheduled_at,created_at,processed_at`, batchSize)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	var events []*domain.OutboxEvent
	for rows.Next() {
		evt, err := scanOutboxEvent(rows)
		if err != nil {
			return nil, err
		}
		events = append(events, evt)
	}
	return events, rows.Err()
}

func (r *OutboxRepo) MarkProcessed(ctx context.Context, id int64) error {
	_, err := r.pool.Exec(ctx, `
		UPDATE outbox_events SET status='PROCESSED', processed_at=NOW() WHERE id=$1`, id)
	return err
}

func (r *OutboxRepo) MarkFailed(ctx context.Context, id int64, attempts int, lastError string, maxAttempts int) error {
	if attempts >= maxAttempts {
		_, err := r.pool.Exec(ctx, `
			UPDATE outbox_events SET status='DEAD_LETTER', attempts=$2, last_error=$3
			WHERE id=$1`, id, attempts, lastError)
		return err
	}

	delaySec := math.Pow(2, float64(attempts))
	if delaySec > 120 {
		delaySec = 120
	}
	scheduledAt := time.Now().Add(time.Duration(delaySec) * time.Second)

	_, err := r.pool.Exec(ctx, `
		UPDATE outbox_events SET status='PENDING', attempts=$2, last_error=$3, scheduled_at=$4
		WHERE id=$1`, id, attempts, lastError, scheduledAt)
	return err
}

func (r *OutboxRepo) OldestPendingAge(ctx context.Context) (float64, error) {
	var age *float64
	err := r.pool.QueryRow(ctx, `
		SELECT EXTRACT(EPOCH FROM (NOW() - MIN(created_at)))
		FROM outbox_events WHERE status='PENDING'`).Scan(&age)
	if err != nil || age == nil {
		return 0, err
	}
	return *age, nil
}

func (r *OutboxRepo) CleanupProcessed(ctx context.Context) (int64, error) {
	tag, err := r.pool.Exec(ctx, `
		DELETE FROM outbox_events
		WHERE status='PROCESSED' AND processed_at < NOW() - INTERVAL '7 days'`)
	if err != nil {
		return 0, err
	}
	return tag.RowsAffected(), nil
}

func scanOutboxEvent(rows pgx.Rows) (*domain.OutboxEvent, error) {
	var evt domain.OutboxEvent
	var payload []byte
	err := rows.Scan(
		&evt.ID, &evt.AggregateType, &evt.AggregateID, &evt.EventType, &payload,
		&evt.Status, &evt.Attempts, &evt.LastError, &evt.ScheduledAt,
		&evt.CreatedAt, &evt.ProcessedAt,
	)
	if err != nil {
		return nil, err
	}
	_ = json.Unmarshal(payload, &evt.Payload)
	return &evt, nil
}
