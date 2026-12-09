package postgres

import (
	"context"
	"encoding/json"
	"fmt"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/ruky-ec/dispatch-service/internal/domain"
	"github.com/ruky-ec/dispatch-service/internal/repository"
	"github.com/shopspring/decimal"
)

type QuoteRepo struct {
	pool *pgxpool.Pool
}

func NewQuoteRepo(pool *pgxpool.Pool) repository.QuoteRepository {
	return &QuoteRepo{pool: pool}
}

func (r *QuoteRepo) Create(ctx context.Context, tx pgx.Tx, quote *domain.DispatchQuote) error {
	breakdown, _ := json.Marshal(quote.FareBreakdown)
	err := tx.QueryRow(ctx, `
		INSERT INTO dispatch_quotes (
			user_id, category_id, origin, destination,
			pickup_eta_seconds, trip_duration_seconds, trip_distance_km,
			fare, currency, surge_multiplier, breakdown, expires_at, scheduled_at
		) VALUES (
			$1, $2,
			ST_SetSRID(ST_MakePoint($3, $4), 4326),
			ST_SetSRID(ST_MakePoint($5, $6), 4326),
			$7, $8, $9, $10, $11, $12, $13, $14, $15
		) RETURNING id, created_at`,
		quote.PassengerID, quote.CategoryID,
		quote.OriginLng, quote.OriginLat,
		quote.DestLng, quote.DestLat,
		quote.PickupETASeconds, quote.DurationSeconds, quote.DistanceKm,
		quote.Fare, quote.Currency, quote.SurgeMultiplier,
		breakdown, quote.ExpiresAt, quote.ScheduledAt,
	).Scan(&quote.ID, &quote.CreatedAt)
	return err
}

func (r *QuoteRepo) GetByID(ctx context.Context, id uuid.UUID) (*domain.DispatchQuote, error) {
	return r.scanQuote(r.pool.QueryRow(ctx, quoteSelectSQL+" WHERE q.id = $1", id))
}

func (r *QuoteRepo) GetByIDForUpdate(ctx context.Context, tx pgx.Tx, id uuid.UUID) (*domain.DispatchQuote, error) {
	return r.scanQuote(tx.QueryRow(ctx, quoteSelectSQL+" WHERE q.id = $1 FOR UPDATE", id))
}

const quoteSelectSQL = `
	SELECT
		q.id, q.user_id, q.category_id,
		ST_Y(q.origin) AS origin_lat, ST_X(q.origin) AS origin_lng,
		ST_Y(q.destination) AS dest_lat, ST_X(q.destination) AS dest_lng,
		q.pickup_eta_seconds, q.trip_duration_seconds, q.trip_distance_km,
		q.fare, q.currency, q.surge_multiplier, q.breakdown,
		q.expires_at, q.created_at, q.scheduled_at
	FROM dispatch_quotes q`

func (r *QuoteRepo) scanQuote(row pgx.Row) (*domain.DispatchQuote, error) {
	var q domain.DispatchQuote
	var breakdownJSON []byte
	var fare, surge decimal.Decimal

	err := row.Scan(
		&q.ID, &q.PassengerID, &q.CategoryID,
		&q.OriginLat, &q.OriginLng,
		&q.DestLat, &q.DestLng,
		&q.PickupETASeconds, &q.DurationSeconds, &q.DistanceKm,
		&fare, &q.Currency, &surge, &breakdownJSON,
		&q.ExpiresAt, &q.CreatedAt, &q.ScheduledAt,
	)
	if err != nil {
		if err == pgx.ErrNoRows {
			return nil, nil
		}
		return nil, fmt.Errorf("scan quote: %w", err)
	}

	q.Fare = fare
	q.SurgeMultiplier = surge
	_ = json.Unmarshal(breakdownJSON, &q.FareBreakdown)
	return &q, nil
}
