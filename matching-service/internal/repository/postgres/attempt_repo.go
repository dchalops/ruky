package postgres

import (
	"context"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/ruky-app/matching-service/internal/domain"
	"github.com/ruky-app/matching-service/internal/repository"
)

type AttemptRepo struct {
	pool *pgxpool.Pool
}

func NewAttemptRepo(pool *pgxpool.Pool) repository.AssignmentAttemptRepository {
	return &AttemptRepo{pool: pool}
}

func (r *AttemptRepo) Insert(ctx context.Context, tx pgx.Tx, a *domain.AssignmentAttempt) error {
	_, err := tx.Exec(ctx, `
		INSERT INTO assignment_attempts (id, booking_id, trip_instance_id, outcome, error_detail, duration_ms, created_at)
		VALUES ($1,$2,$3,$4,$5,$6,NOW())`,
		a.ID, a.BookingID, a.TripInstanceID, a.Outcome, a.ErrorDetail, a.DurationMs,
	)
	return err
}
