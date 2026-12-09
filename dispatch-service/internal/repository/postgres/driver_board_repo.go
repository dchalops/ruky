package postgres

import (
	"context"
	"errors"
	"fmt"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/ruky-ec/dispatch-service/internal/domain"
	"github.com/shopspring/decimal"
)

// ── Driver board: pending offers + scheduled rides a driver can take ──
// Implemented on RequestRepo (shares requestSelectSQL / scanRequest).

// NewDriverBoardRepo returns the driver board repository (a RequestRepo).
func NewDriverBoardRepo(pool *pgxpool.Pool) *RequestRepo {
	return &RequestRepo{pool: pool}
}

// ListPendingOffersForDriver returns the driver's offers still PENDING and not
// expired, with the ride data the driver needs to decide.
func (r *RequestRepo) ListPendingOffersForDriver(ctx context.Context, driverID uuid.UUID, now time.Time) ([]*domain.DriverOffer, error) {
	rows, err := r.pool.Query(ctx, `
		SELECT o.id, o.request_id, o.pickup_eta_seconds, o.expires_at,
		       ST_Y(dq.origin), ST_X(dq.origin),
		       ST_Y(COALESCE(dr.dest_override, dq.destination)),
		       ST_X(COALESCE(dr.dest_override, dq.destination)),
		       COALESCE(dr.origin_address, ''), COALESCE(dr.dest_address, ''),
		       dq.fare, dq.currency, dq.trip_distance_km, dr.scheduled_at
		FROM dispatch_offers o
		JOIN dispatch_requests dr ON dr.id = o.request_id
		JOIN dispatch_quotes dq ON dq.id = dr.quote_id
		WHERE o.driver_id = $1 AND o.status = 'PENDING' AND o.expires_at > $2
		  AND dr.status = 'SEARCHING'
		ORDER BY o.expires_at`, driverID, now)
	if err != nil {
		return nil, fmt.Errorf("list driver offers: %w", err)
	}
	defer rows.Close()
	out := []*domain.DriverOffer{}
	for rows.Next() {
		var o domain.DriverOffer
		var fare, dist decimal.NullDecimal
		if err := rows.Scan(&o.OfferID, &o.RequestID, &o.PickupETASeconds, &o.ExpiresAt,
			&o.PickupLat, &o.PickupLng, &o.DestLat, &o.DestLng,
			&o.PickupAddress, &o.DestAddress, &fare, &o.Currency, &dist, &o.ScheduledAt); err != nil {
			return nil, fmt.Errorf("scan driver offer: %w", err)
		}
		if fare.Valid {
			o.Fare = fare.Decimal
		}
		if dist.Valid {
			o.DistanceKm, _ = dist.Decimal.Float64()
		}
		out = append(out, &o)
	}
	return out, rows.Err()
}

// ListAvailableScheduled returns SCHEDULED rides nobody has taken whose
// pickup is after `after`, soonest first.
func (r *RequestRepo) ListAvailableScheduled(ctx context.Context, after time.Time, limit int) ([]*domain.DispatchRequest, error) {
	return r.listRequests(ctx, requestSelectSQL+`
		WHERE dr.status = 'SCHEDULED' AND dr.scheduled_at > $1
		  AND NOT EXISTS (SELECT 1 FROM dispatch_scheduled_reservations s WHERE s.request_id = dr.id)
		ORDER BY dr.scheduled_at
		LIMIT $2`, after, limit)
}

// ListReservedByDriver returns the SCHEDULED rides the driver has taken.
func (r *RequestRepo) ListReservedByDriver(ctx context.Context, driverID uuid.UUID) ([]*domain.DispatchRequest, error) {
	return r.listRequests(ctx, requestSelectSQL+`
		JOIN dispatch_scheduled_reservations s ON s.request_id = dr.id
		WHERE s.driver_id = $1 AND dr.status = 'SCHEDULED'
		ORDER BY dr.scheduled_at`, driverID)
}

func (r *RequestRepo) listRequests(ctx context.Context, sql string, args ...interface{}) ([]*domain.DispatchRequest, error) {
	rows, err := r.pool.Query(ctx, sql, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []*domain.DispatchRequest{}
	for rows.Next() {
		req, err := r.scanRequest(rows)
		if err != nil {
			return nil, err
		}
		if req != nil {
			out = append(out, req)
		}
	}
	return out, rows.Err()
}

// Reserve records that driverID takes the request; false if already taken.
func (r *RequestRepo) Reserve(ctx context.Context, tx pgx.Tx, requestID, driverID uuid.UUID, at time.Time) (bool, error) {
	tag, err := tx.Exec(ctx, `
		INSERT INTO dispatch_scheduled_reservations (request_id, driver_id, reserved_at)
		VALUES ($1, $2, $3) ON CONFLICT (request_id) DO NOTHING`, requestID, driverID, at)
	if err != nil {
		return false, fmt.Errorf("reserve scheduled ride: %w", err)
	}
	return tag.RowsAffected() == 1, nil
}

// ReleaseReservation removes the driver's reservation; false if it was not theirs.
func (r *RequestRepo) ReleaseReservation(ctx context.Context, tx pgx.Tx, requestID, driverID uuid.UUID) (bool, error) {
	tag, err := tx.Exec(ctx, `
		DELETE FROM dispatch_scheduled_reservations WHERE request_id = $1 AND driver_id = $2`,
		requestID, driverID)
	if err != nil {
		return false, fmt.Errorf("release scheduled ride: %w", err)
	}
	return tag.RowsAffected() == 1, nil
}

// GetReservation returns the driver who took the request (nil if none).
func (r *RequestRepo) GetReservation(ctx context.Context, requestID uuid.UUID) (*uuid.UUID, error) {
	var id uuid.UUID
	err := r.pool.QueryRow(ctx, `
		SELECT driver_id FROM dispatch_scheduled_reservations WHERE request_id = $1`, requestID).Scan(&id)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, fmt.Errorf("get reservation: %w", err)
	}
	return &id, nil
}

// HasReservationNear reports whether the driver already took a scheduled ride
// whose pickup is within ±window of at (excluding requestID).
func (r *RequestRepo) HasReservationNear(ctx context.Context, driverID, requestID uuid.UUID, at time.Time, window time.Duration) (bool, error) {
	var n int
	err := r.pool.QueryRow(ctx, `
		SELECT COUNT(*) FROM dispatch_scheduled_reservations s
		JOIN dispatch_requests dr ON dr.id = s.request_id
		WHERE s.driver_id = $1 AND s.request_id <> $2 AND dr.status = 'SCHEDULED'
		  AND dr.scheduled_at BETWEEN $3 AND $4`,
		driverID, requestID, at.Add(-window), at.Add(window)).Scan(&n)
	if err != nil {
		return false, fmt.Errorf("check reservation conflict: %w", err)
	}
	return n > 0, nil
}
