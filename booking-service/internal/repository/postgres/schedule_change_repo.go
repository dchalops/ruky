package postgres

import (
	"context"
	"errors"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/ruky-app/booking-service/internal/domain"
)

// ScheduleChangeRepo stores drivers' schedule change requests.
type ScheduleChangeRepo struct {
	pool *pgxpool.Pool
}

func NewScheduleChangeRepo(pool *pgxpool.Pool) *ScheduleChangeRepo {
	return &ScheduleChangeRepo{pool: pool}
}

const scrColumns = `id, trip_instance_id, driver_id, route_id, from_schedule_id, from_date,
	from_time::text, to_schedule_id, to_date, to_time::text, reason, status, admin_note,
	decided_by, decided_at, created_at`

func scanSCR(row pgx.Row) (*domain.ScheduleChangeRequest, error) {
	var r domain.ScheduleChangeRequest
	err := row.Scan(&r.ID, &r.TripInstanceID, &r.DriverID, &r.RouteID, &r.FromScheduleID, &r.FromDate,
		&r.FromTime, &r.ToScheduleID, &r.ToDate, &r.ToTime, &r.Reason, &r.Status, &r.AdminNote,
		&r.DecidedBy, &r.DecidedAt, &r.CreatedAt)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	return &r, nil
}

// Create inserts a PENDING request; domain.ErrScheduleChangePending when the
// trip already has one.
func (r *ScheduleChangeRepo) Create(ctx context.Context, req *domain.ScheduleChangeRequest) error {
	_, err := r.pool.Exec(ctx, `
		INSERT INTO schedule_change_requests (id, trip_instance_id, driver_id, route_id,
			from_schedule_id, from_date, from_time, to_schedule_id, to_date, to_time, reason, status, created_at)
		VALUES ($1,$2,$3,$4,$5,$6,$7::time,$8,$9,$10::time,$11,'PENDING',$12)`,
		req.ID, req.TripInstanceID, req.DriverID, req.RouteID, req.FromScheduleID, req.FromDate,
		req.FromTime, req.ToScheduleID, req.ToDate, req.ToTime, req.Reason, req.CreatedAt)
	var pgErr *pgconn.PgError
	if errors.As(err, &pgErr) && pgErr.Code == "23505" {
		return domain.ErrScheduleChangePending
	}
	return err
}

func (r *ScheduleChangeRepo) FindForUpdate(ctx context.Context, tx pgx.Tx, id uuid.UUID) (*domain.ScheduleChangeRequest, error) {
	return scanSCR(tx.QueryRow(ctx, `SELECT `+scrColumns+` FROM schedule_change_requests WHERE id=$1 FOR UPDATE`, id))
}

func (r *ScheduleChangeRepo) SetDecision(ctx context.Context, tx pgx.Tx, id uuid.UUID, status string, note *string, by uuid.UUID, at time.Time) error {
	_, err := tx.Exec(ctx, `
		UPDATE schedule_change_requests SET status=$2, admin_note=$3, decided_by=$4, decided_at=$5 WHERE id=$1`,
		id, status, note, by, at)
	return err
}

// List: by status ("" = all) and/or driver (nil = all), newest first.
func (r *ScheduleChangeRepo) List(ctx context.Context, status string, driverID *uuid.UUID, limit int) ([]*domain.ScheduleChangeRequest, error) {
	rows, err := r.pool.Query(ctx, `
		SELECT `+scrColumns+` FROM schedule_change_requests
		WHERE ($1 = '' OR status = $1) AND ($2::uuid IS NULL OR driver_id = $2)
		ORDER BY created_at DESC LIMIT $3`, status, driverID, limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []*domain.ScheduleChangeRequest{}
	for rows.Next() {
		req, err := scanSCR(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, req)
	}
	return out, rows.Err()
}

// MoveTrip moves a unit to another schedule/date and resets the per-departure
// checks (minimum passengers, driver decision, departure notice).
func (r *ScheduleChangeRepo) MoveTrip(ctx context.Context, tx pgx.Tx, tripID, scheduleID uuid.UUID, date time.Time, hhmm string) error {
	_, err := tx.Exec(ctx, `
		UPDATE trip_instances
		SET schedule_id=$2, departure_date=$3, departure_time=$4::time,
		    min_passengers_checked_at=NULL, min_decision_requested_at=NULL, min_decision=NULL,
		    departure_notice_at=NULL, updated_at=NOW()
		WHERE id=$1`, tripID, scheduleID, date.Format("2006-01-02"), hhmm)
	return err
}
