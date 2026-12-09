package postgres

import (
	"context"
	"fmt"
	"sort"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/ruky-ec/dispatch-service/internal/domain"
	"github.com/ruky-ec/dispatch-service/internal/repository"
	"github.com/shopspring/decimal"
)

type RequestRepo struct {
	pool *pgxpool.Pool
}

func NewRequestRepo(pool *pgxpool.Pool) repository.RequestRepository {
	return &RequestRepo{pool: pool}
}

func (r *RequestRepo) Create(ctx context.Context, tx pgx.Tx, req *domain.DispatchRequest) error {
	err := tx.QueryRow(ctx, `
		INSERT INTO dispatch_requests (
			quote_id, user_id, status, payment_method_id, idempotency_key,
			origin_address, dest_address, scheduled_at
		) VALUES ($1, $2, $3, $4, $5, NULLIF($6, ''), NULLIF($7, ''), $8)
		RETURNING id, created_at, updated_at`,
		req.QuoteID, req.PassengerID, req.Status, req.PaymentMethodID, req.IdempotencyKey,
		req.OriginAddress, req.DestAddress, req.ScheduledAt,
	).Scan(&req.ID, &req.CreatedAt, &req.UpdatedAt)
	return err
}

func (r *RequestRepo) GetByID(ctx context.Context, id uuid.UUID) (*domain.DispatchRequest, error) {
	return r.scanRequest(r.pool.QueryRow(ctx, requestSelectSQL+" WHERE dr.id = $1", id))
}

func (r *RequestRepo) GetByIDForUpdate(ctx context.Context, tx pgx.Tx, id uuid.UUID) (*domain.DispatchRequest, error) {
	return r.scanRequest(tx.QueryRow(ctx, requestSelectSQL+" WHERE dr.id = $1 FOR UPDATE OF dr", id))
}

func (r *RequestRepo) GetByIdempotencyKey(ctx context.Context, key string) (*domain.DispatchRequest, error) {
	return r.scanRequest(r.pool.QueryRow(ctx, requestSelectSQL+" WHERE dr.idempotency_key = $1", key))
}

func (r *RequestRepo) GetActiveByDriver(ctx context.Context, driverID uuid.UUID) (*domain.DispatchRequest, error) {
	return r.scanRequest(r.pool.QueryRow(ctx, requestSelectSQL+`
		WHERE dr.assigned_driver_id = $1
		  AND dr.status IN ('ASSIGNED','DRIVER_ARRIVED','ON_TRIP')
		ORDER BY dr.created_at DESC
		LIMIT 1`, driverID))
}

func (r *RequestRepo) UpdateStatus(ctx context.Context, tx pgx.Tx, id uuid.UUID, status domain.DispatchRequestStatus, fields map[string]interface{}) error {
	setClauses := []string{"status = $2"}
	args := []interface{}{id, status}
	paramIdx := 3

	// Deterministic column order (stable SQL, easier to debug).
	cols := make([]string, 0, len(fields))
	for col := range fields {
		cols = append(cols, col)
	}
	sort.Strings(cols)

	for _, col := range cols {
		setClauses = append(setClauses, fmt.Sprintf("%s = $%d", col, paramIdx))
		args = append(args, fields[col])
		paramIdx++
	}

	query := fmt.Sprintf("UPDATE dispatch_requests SET %s WHERE id = $1", strings.Join(setClauses, ", "))
	tag, err := tx.Exec(ctx, query, args...)
	if err != nil {
		return fmt.Errorf("update request status: %w", err)
	}
	if tag.RowsAffected() == 0 {
		return fmt.Errorf("request %s not found for update", id)
	}
	return nil
}

func (r *RequestRepo) CompareAndSetStatus(ctx context.Context, tx pgx.Tx, id uuid.UUID, from, to domain.DispatchRequestStatus, fields map[string]interface{}) (bool, error) {
	setClauses := []string{"status = $3"}
	args := []interface{}{id, string(from), string(to)}

	cols := make([]string, 0, len(fields))
	for col := range fields {
		cols = append(cols, col)
	}
	sort.Strings(cols)
	for _, col := range cols {
		args = append(args, fields[col])
		setClauses = append(setClauses, fmt.Sprintf("%s = $%d", col, len(args)))
	}

	query := fmt.Sprintf(
		"UPDATE dispatch_requests SET %s WHERE id = $1 AND status = $2::dispatch_request_status",
		strings.Join(setClauses, ", "))
	tag, err := tx.Exec(ctx, query, args...)
	if err != nil {
		return false, fmt.Errorf("compare-and-set request status: %w", err)
	}
	return tag.RowsAffected() == 1, nil
}

func (r *RequestRepo) ListDueScheduled(ctx context.Context, dueBefore time.Time, limit int) ([]uuid.UUID, error) {
	rows, err := r.pool.Query(ctx, `
		SELECT id FROM dispatch_requests
		WHERE status = 'SCHEDULED' AND scheduled_at <= $1
		ORDER BY scheduled_at, id
		LIMIT $2`, dueBefore, limit)
	if err != nil {
		return nil, fmt.Errorf("list due scheduled requests: %w", err)
	}
	defer rows.Close()

	ids := make([]uuid.UUID, 0)
	for rows.Next() {
		var id uuid.UUID
		if err := rows.Scan(&id); err != nil {
			return nil, fmt.Errorf("scan due scheduled request: %w", err)
		}
		ids = append(ids, id)
	}
	return ids, rows.Err()
}

func (r *RequestRepo) List(ctx context.Context, f repository.RequestListFilter) ([]*domain.DispatchRequest, int, error) {
	conds := []string{}
	args := []interface{}{}
	if f.PassengerID != nil {
		args = append(args, *f.PassengerID)
		conds = append(conds, fmt.Sprintf("dr.user_id = $%d", len(args)))
	}
	if len(f.Statuses) > 0 {
		statuses := make([]string, len(f.Statuses))
		for i, s := range f.Statuses {
			statuses[i] = string(s)
		}
		args = append(args, statuses)
		conds = append(conds, fmt.Sprintf("dr.status::text = ANY($%d::text[])", len(args)))
	}
	where := ""
	if len(conds) > 0 {
		where = " WHERE " + strings.Join(conds, " AND ")
	}

	var total int
	if err := r.pool.QueryRow(ctx, "SELECT COUNT(*) FROM dispatch_requests dr"+where, args...).Scan(&total); err != nil {
		return nil, 0, fmt.Errorf("count requests: %w", err)
	}

	n := len(args)
	query := fmt.Sprintf("%s%s ORDER BY dr.created_at DESC, dr.id DESC LIMIT $%d OFFSET $%d",
		requestSelectSQL, where, n+1, n+2)
	rows, err := r.pool.Query(ctx, query, append(args, f.Limit, f.Offset)...)
	if err != nil {
		return nil, 0, fmt.Errorf("list requests: %w", err)
	}
	defer rows.Close()

	items := make([]*domain.DispatchRequest, 0, f.Limit)
	for rows.Next() {
		req, err := r.scanRequest(rows)
		if err != nil {
			return nil, 0, err
		}
		if req != nil {
			items = append(items, req)
		}
	}
	return items, total, rows.Err()
}

func (r *RequestRepo) UpdateDestination(ctx context.Context, tx pgx.Tx, id uuid.UUID, lat, lng float64, address string, finalFare decimal.Decimal) error {
	tag, err := tx.Exec(ctx, `
		UPDATE dispatch_requests
		SET dest_override = ST_SetSRID(ST_MakePoint($2, $3), 4326),
		    dest_address  = $4,
		    final_fare    = $5
		WHERE id = $1`,
		id, lng, lat, address, finalFare,
	)
	if err != nil {
		return fmt.Errorf("update request destination: %w", err)
	}
	if tag.RowsAffected() == 0 {
		return fmt.Errorf("request %s not found for destination update", id)
	}
	return nil
}

const requestSelectSQL = `
	SELECT
		dr.id, dr.quote_id, dr.user_id, dr.status,
		dr.payment_method_id, dr.assigned_driver_id, dr.assigned_vehicle_id,
		dr.final_fare, dr.idempotency_key,
		dq.fare, dq.currency, dq.trip_distance_km, dq.trip_duration_seconds, dq.pickup_eta_seconds,
		ST_Y(dq.origin) AS origin_lat, ST_X(dq.origin) AS origin_lng,
		ST_Y(COALESCE(dr.dest_override, dq.destination)) AS dest_lat,
		ST_X(COALESCE(dr.dest_override, dq.destination)) AS dest_lng,
		COALESCE(dr.origin_address, ''), COALESCE(dr.dest_address, ''),
		dr.cancel_reason, dr.cancelled_by, dr.cancellation_fee,
		dr.assigned_at, dr.arrived_at, dr.started_at, dr.completed_at, dr.cancelled_at,
		dr.scheduled_at, dr.created_at, dr.updated_at,
		COALESCE(dr.promo_discount, 0)
	FROM dispatch_requests dr
	JOIN dispatch_quotes dq ON dq.id = dr.quote_id`

func (r *RequestRepo) scanRequest(row pgx.Row) (*domain.DispatchRequest, error) {
	var req domain.DispatchRequest
	var fare, finalFare, cancelFee decimal.NullDecimal
	var distanceKm decimal.NullDecimal

	err := row.Scan(
		&req.ID, &req.QuoteID, &req.PassengerID, &req.Status,
		&req.PaymentMethodID, &req.DriverID, &req.VehicleID,
		&finalFare, &req.IdempotencyKey,
		&fare, &req.Currency, &distanceKm, &req.DurationSeconds, &req.PickupETASecs,
		&req.OriginLat, &req.OriginLng,
		&req.DestLat, &req.DestLng,
		&req.OriginAddress, &req.DestAddress,
		&req.CancelReason, &req.CancelledBy, &cancelFee,
		&req.AssignedAt, &req.ArrivedAt, &req.StartedAt, &req.CompletedAt, &req.CancelledAt,
		&req.ScheduledAt, &req.CreatedAt, &req.UpdatedAt,
		&req.PromoDiscount,
	)
	if err != nil {
		if err == pgx.ErrNoRows {
			return nil, nil
		}
		return nil, fmt.Errorf("scan request: %w", err)
	}

	if fare.Valid {
		req.Fare = fare.Decimal
	}
	if finalFare.Valid {
		v := finalFare.Decimal
		req.FinalFare = &v
	}
	if cancelFee.Valid {
		v := cancelFee.Decimal
		req.CancellationFee = &v
	}
	if distanceKm.Valid {
		req.DistanceKm = distanceKm.Decimal.InexactFloat64()
	}

	return &req, nil
}
