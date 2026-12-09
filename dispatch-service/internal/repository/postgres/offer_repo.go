package postgres

import (
	"context"
	"fmt"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/ruky-ec/dispatch-service/internal/domain"
	"github.com/ruky-ec/dispatch-service/internal/repository"
)

type OfferRepo struct {
	pool *pgxpool.Pool
}

func NewOfferRepo(pool *pgxpool.Pool) repository.OfferRepository {
	return &OfferRepo{pool: pool}
}

func (r *OfferRepo) Create(ctx context.Context, tx pgx.Tx, offer *domain.DispatchOffer) error {
	err := tx.QueryRow(ctx, `
		INSERT INTO dispatch_offers (
			request_id, driver_id, status, score, expires_at, pickup_eta_seconds
		) VALUES ($1, $2, $3, $4, $5, $6)
		RETURNING id, offered_at`,
		offer.RequestID, offer.DriverID, offer.Status, offer.Score, offer.ExpiresAt, offer.PickupETASeconds,
	).Scan(&offer.ID, &offer.CreatedAt)
	return err
}

func (r *OfferRepo) GetByID(ctx context.Context, id uuid.UUID) (*domain.DispatchOffer, error) {
	return r.scanOffer(r.pool.QueryRow(ctx, offerSelectSQL+" WHERE do2.id = $1", id))
}

func (r *OfferRepo) UpdateStatus(ctx context.Context, tx pgx.Tx, id uuid.UUID, status domain.OfferStatus) error {
	now := time.Now()
	tag, err := tx.Exec(ctx, `
		UPDATE dispatch_offers SET status = $2, responded_at = $3 WHERE id = $1`,
		id, status, now,
	)
	if err != nil {
		return fmt.Errorf("update offer status: %w", err)
	}
	if tag.RowsAffected() == 0 {
		return fmt.Errorf("offer %s not found for update", id)
	}
	return nil
}

func (r *OfferRepo) RespondIfPending(ctx context.Context, tx pgx.Tx, id uuid.UUID, status domain.OfferStatus, reason *string) (bool, error) {
	tag, err := tx.Exec(ctx, `
		UPDATE dispatch_offers
		SET status = $2, responded_at = NOW(), rejection_reason = COALESCE($3, rejection_reason)
		WHERE id = $1 AND status = 'PENDING'`,
		id, status, reason,
	)
	if err != nil {
		return false, fmt.Errorf("respond offer: %w", err)
	}
	return tag.RowsAffected() == 1, nil
}

func (r *OfferRepo) SetStatusForDriver(ctx context.Context, tx pgx.Tx, requestID, driverID uuid.UUID, status domain.OfferStatus, reason string) error {
	_, err := tx.Exec(ctx, `
		UPDATE dispatch_offers
		SET status = $3, rejection_reason = $4, responded_at = COALESCE(responded_at, NOW())
		WHERE request_id = $1 AND driver_id = $2`,
		requestID, driverID, status, reason,
	)
	if err != nil {
		return fmt.Errorf("set offer status for driver: %w", err)
	}
	return nil
}

func (r *OfferRepo) GetPendingByRequestID(ctx context.Context, requestID uuid.UUID) ([]*domain.DispatchOffer, error) {
	rows, err := r.pool.Query(ctx, offerSelectSQL+" WHERE do2.request_id = $1 AND do2.status = 'PENDING'", requestID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	var offers []*domain.DispatchOffer
	for rows.Next() {
		offer, err := scanOfferRow(rows)
		if err != nil {
			return nil, err
		}
		offers = append(offers, offer)
	}
	return offers, rows.Err()
}

func (r *OfferRepo) GetByRequestAndDriver(ctx context.Context, requestID, driverID uuid.UUID) (*domain.DispatchOffer, error) {
	return r.scanOffer(r.pool.QueryRow(ctx,
		offerSelectSQL+" WHERE do2.request_id = $1 AND do2.driver_id = $2 ORDER BY do2.offered_at DESC LIMIT 1", requestID, driverID))
}

func (r *OfferRepo) ExpirePendingOffers(ctx context.Context, requestID uuid.UUID) error {
	_, err := r.pool.Exec(ctx, `
		UPDATE dispatch_offers
		SET status = 'EXPIRED', responded_at = NOW()
		WHERE request_id = $1 AND status = 'PENDING'`, requestID)
	return err
}

const offerSelectSQL = `
	SELECT
		do2.id, do2.request_id, do2.driver_id, do2.status, do2.score,
		do2.offered_at, do2.responded_at, do2.rejection_reason, do2.expires_at,
		COALESCE(do2.pickup_eta_seconds, 0)
	FROM dispatch_offers do2`

func (r *OfferRepo) scanOffer(row pgx.Row) (*domain.DispatchOffer, error) {
	var o domain.DispatchOffer
	var score *float64

	err := row.Scan(
		&o.ID, &o.RequestID, &o.DriverID, &o.Status, &score,
		&o.CreatedAt, &o.RespondedAt, &o.RejectionReason, &o.ExpiresAt,
		&o.PickupETASeconds,
	)
	if err != nil {
		if err == pgx.ErrNoRows {
			return nil, nil
		}
		return nil, fmt.Errorf("scan offer: %w", err)
	}

	if score != nil {
		o.Score = *score
	}
	return &o, nil
}

func scanOfferRow(rows pgx.Rows) (*domain.DispatchOffer, error) {
	var o domain.DispatchOffer
	var score *float64

	err := rows.Scan(
		&o.ID, &o.RequestID, &o.DriverID, &o.Status, &score,
		&o.CreatedAt, &o.RespondedAt, &o.RejectionReason, &o.ExpiresAt,
		&o.PickupETASeconds,
	)
	if err != nil {
		return nil, fmt.Errorf("scan offer row: %w", err)
	}
	if score != nil {
		o.Score = *score
	}
	return &o, nil
}
