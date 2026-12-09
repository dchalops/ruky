package postgres

import (
	"context"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/ruky-app/matching-service/internal/domain"
	"github.com/ruky-app/matching-service/internal/repository"
)

type AuditRepo struct {
	pool *pgxpool.Pool
}

func NewAuditRepo(pool *pgxpool.Pool) repository.AuditLogRepository {
	return &AuditRepo{pool: pool}
}

func (r *AuditRepo) Insert(ctx context.Context, tx pgx.Tx, log *domain.MatchingAuditLog) error {
	_, err := tx.Exec(ctx, `
		INSERT INTO matching_audit_log (id, booking_id, action, from_trip, to_trip, actor_id, reason, created_at)
		VALUES ($1,$2,$3,$4,$5,$6,$7,NOW())`,
		log.ID, log.BookingID, log.Action, log.FromTrip, log.ToTrip, log.ActorID, log.Reason,
	)
	return err
}

func (r *AuditRepo) FindByBookingID(ctx context.Context, bookingID uuid.UUID) ([]*domain.MatchingAuditLog, error) {
	rows, err := r.pool.Query(ctx, `
		SELECT id, booking_id, action, from_trip, to_trip, actor_id, reason, created_at
		FROM matching_audit_log WHERE booking_id=$1
		ORDER BY created_at DESC`, bookingID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	var result []*domain.MatchingAuditLog
	for rows.Next() {
		var log domain.MatchingAuditLog
		if err := rows.Scan(
			&log.ID, &log.BookingID, &log.Action, &log.FromTrip, &log.ToTrip,
			&log.ActorID, &log.Reason, &log.CreatedAt,
		); err != nil {
			return nil, err
		}
		result = append(result, &log)
	}
	return result, rows.Err()
}
