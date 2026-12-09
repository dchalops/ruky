package postgres

import (
	"context"
	"encoding/json"
	"errors"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/ruky-app/pricing-service/internal/domain"
	"github.com/ruky-app/pricing-service/internal/repository"
	"github.com/shopspring/decimal"
)

type FareQuoteRepo struct {
	pool *pgxpool.Pool
}

func NewFareQuoteRepo(pool *pgxpool.Pool) repository.FareQuoteRepository {
	return &FareQuoteRepo{pool: pool}
}

func (r *FareQuoteRepo) Insert(ctx context.Context, tx pgx.Tx, q *domain.FareQuote) error {
	breakdown, _ := json.Marshal(q.Breakdown)
	_, err := tx.Exec(ctx, `
		INSERT INTO fare_quotes (id, quote_type, input_hash, route_id, pickup_stop_id, dropoff_stop_id,
			seats, expected_passengers, fare_per_seat, total_fare, currency, breakdown, expires_at, created_at)
		VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,NOW())`,
		q.ID, q.QuoteType, q.InputHash, q.RouteID, q.PickupStopID, q.DropoffStopID,
		q.Seats, q.ExpectedPassengers, q.FarePerSeat, q.TotalFare, q.Currency,
		breakdown, q.ExpiresAt,
	)
	return err
}

func (r *FareQuoteRepo) FindByID(ctx context.Context, id uuid.UUID) (*domain.FareQuote, error) {
	var q domain.FareQuote
	var farePerSeat, totalFare string
	var breakdownBytes []byte
	err := r.pool.QueryRow(ctx, `
		SELECT id, quote_type, input_hash, route_id, pickup_stop_id, dropoff_stop_id,
			seats, expected_passengers, fare_per_seat, total_fare, currency, breakdown, expires_at, created_at
		FROM fare_quotes WHERE id=$1`, id).Scan(
		&q.ID, &q.QuoteType, &q.InputHash, &q.RouteID, &q.PickupStopID, &q.DropoffStopID,
		&q.Seats, &q.ExpectedPassengers, &farePerSeat, &totalFare, &q.Currency,
		&breakdownBytes, &q.ExpiresAt, &q.CreatedAt,
	)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	q.FarePerSeat, _ = decimal.NewFromString(farePerSeat)
	q.TotalFare, _ = decimal.NewFromString(totalFare)
	_ = json.Unmarshal(breakdownBytes, &q.Breakdown)
	return &q, nil
}

func (r *FareQuoteRepo) FindByInputHash(ctx context.Context, hash string) (*domain.FareQuote, error) {
	var q domain.FareQuote
	var farePerSeat, totalFare string
	var breakdownBytes []byte
	err := r.pool.QueryRow(ctx, `
		SELECT id, quote_type, input_hash, route_id, pickup_stop_id, dropoff_stop_id,
			seats, expected_passengers, fare_per_seat, total_fare, currency, breakdown, expires_at, created_at
		FROM fare_quotes WHERE input_hash=$1 AND expires_at > NOW()
		ORDER BY created_at DESC LIMIT 1`, hash).Scan(
		&q.ID, &q.QuoteType, &q.InputHash, &q.RouteID, &q.PickupStopID, &q.DropoffStopID,
		&q.Seats, &q.ExpectedPassengers, &farePerSeat, &totalFare, &q.Currency,
		&breakdownBytes, &q.ExpiresAt, &q.CreatedAt,
	)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	q.FarePerSeat, _ = decimal.NewFromString(farePerSeat)
	q.TotalFare, _ = decimal.NewFromString(totalFare)
	_ = json.Unmarshal(breakdownBytes, &q.Breakdown)
	return &q, nil
}
