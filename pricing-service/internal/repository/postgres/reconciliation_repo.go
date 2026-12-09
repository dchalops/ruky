package postgres

import (
	"context"
	"errors"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/ruky-app/pricing-service/internal/domain"
	"github.com/ruky-app/pricing-service/internal/repository"
	"github.com/shopspring/decimal"
)

type ReconciliationRepo struct {
	pool *pgxpool.Pool
}

func NewReconciliationRepo(pool *pgxpool.Pool) repository.FareReconciliationRepository {
	return &ReconciliationRepo{pool: pool}
}

func (r *ReconciliationRepo) Insert(ctx context.Context, tx pgx.Tx, rec *domain.FareReconciliation) error {
	_, err := tx.Exec(ctx, `
		INSERT INTO fare_reconciliations (id, trip_instance_id, original_fare, final_fare, delta, actual_passengers, model_applied, created_at)
		VALUES ($1,$2,$3,$4,$5,$6,$7,NOW())`,
		rec.ID, rec.TripInstanceID, rec.OriginalFare, rec.FinalFare, rec.Delta,
		rec.ActualPassengers, rec.ModelApplied,
	)
	return err
}

func (r *ReconciliationRepo) FindByTripInstanceID(ctx context.Context, tripInstanceID uuid.UUID) (*domain.FareReconciliation, error) {
	var rec domain.FareReconciliation
	var origFare, finalFare, delta string
	err := r.pool.QueryRow(ctx, `
		SELECT id, trip_instance_id, original_fare, final_fare, delta, actual_passengers, model_applied, created_at
		FROM fare_reconciliations WHERE trip_instance_id=$1`, tripInstanceID).Scan(
		&rec.ID, &rec.TripInstanceID, &origFare, &finalFare, &delta,
		&rec.ActualPassengers, &rec.ModelApplied, &rec.CreatedAt,
	)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	rec.OriginalFare, _ = decimal.NewFromString(origFare)
	rec.FinalFare, _ = decimal.NewFromString(finalFare)
	rec.Delta, _ = decimal.NewFromString(delta)
	return &rec, nil
}
