package postgres

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/ruky-app/booking-service/internal/domain"
	"github.com/ruky-app/booking-service/internal/repository"
)

type TripRepo struct {
	pool *pgxpool.Pool
}

func NewTripRepo(pool *pgxpool.Pool) repository.TripRepository {
	return &TripRepo{pool: pool}
}

func (r *TripRepo) FindForUpdate(ctx context.Context, tx pgx.Tx, scheduleID uuid.UUID, date time.Time, seats int) (*domain.TripInstance, error) {
	row := tx.QueryRow(ctx, `
		SELECT `+tripColumns+`
		FROM trip_instances
		WHERE schedule_id=$1 AND departure_date=$2 AND status IN ('SCHEDULED','OPEN','LOCKED')
		  AND driver_id IS NOT NULL
		  AND capacity - passengers_count >= $3
		ORDER BY created_at
		LIMIT 1
		FOR UPDATE NOWAIT`, scheduleID, date, seats)
	return r.scanTrip(row)
}

func (r *TripRepo) queryTrips(ctx context.Context, q string, args ...any) ([]*domain.TripInstance, error) {
	rows, err := r.pool.Query(ctx, q, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var trips []*domain.TripInstance
	for rows.Next() {
		t, err := r.scanTrip(rows)
		if err != nil {
			return nil, err
		}
		if t != nil {
			trips = append(trips, t)
		}
	}
	return trips, rows.Err()
}

func (r *TripRepo) ListBookableUnits(ctx context.Context, scheduleID uuid.UUID, date time.Time) ([]*domain.TripInstance, error) {
	return r.queryTrips(ctx, `
		SELECT `+tripColumns+`
		FROM trip_instances
		WHERE schedule_id=$1 AND departure_date=$2 AND status IN ('SCHEDULED','OPEN')
		  AND driver_id IS NOT NULL AND capacity - passengers_count >= 1
		ORDER BY created_at`, scheduleID, date)
}

func (r *TripRepo) ListUnitTrips(ctx context.Context, scheduleID uuid.UUID, date time.Time) ([]*domain.TripInstance, error) {
	return r.queryTrips(ctx, `
		SELECT `+tripColumns+`
		FROM trip_instances
		WHERE schedule_id=$1 AND departure_date=$2 AND driver_id IS NOT NULL
		  AND status IN ('SCHEDULED','OPEN','LOCKED','IN_PROGRESS')
		ORDER BY created_at`, scheduleID, date)
}

const pendingWhere = `schedule_id=$1 AND departure_date=$2 AND driver_id IS NULL AND status IN ('SCHEDULED','OPEN')`

func (r *TripRepo) FindPending(ctx context.Context, scheduleID uuid.UUID, date time.Time) (*domain.TripInstance, error) {
	row := r.pool.QueryRow(ctx, `SELECT `+tripColumns+` FROM trip_instances WHERE `+pendingWhere+`
		ORDER BY created_at LIMIT 1`, scheduleID, date)
	return r.scanTrip(row)
}

func (r *TripRepo) FindPendingForUpdate(ctx context.Context, tx pgx.Tx, scheduleID uuid.UUID, date time.Time) (*domain.TripInstance, error) {
	row := tx.QueryRow(ctx, `SELECT `+tripColumns+` FROM trip_instances WHERE `+pendingWhere+`
		ORDER BY created_at LIMIT 1 FOR UPDATE`, scheduleID, date)
	return r.scanTrip(row)
}

const departureAt = `((departure_date + departure_time) AT TIME ZONE 'America/Guayaquil')`

func (r *TripRepo) ListPendingNeedingUnitNotice(ctx context.Context, after, renotifyBefore time.Time, limit int) ([]*domain.TripInstance, error) {
	return r.queryTrips(ctx, `
		SELECT `+tripColumns+`
		FROM trip_instances
		WHERE driver_id IS NULL AND status IN ('SCHEDULED','OPEN') AND passengers_count > 0
		  AND `+departureAt+` > $1
		  AND (unit_request_notified_at IS NULL
		       OR (passengers_count > unit_request_notified_passengers AND unit_request_notified_at < $2))
		ORDER BY departure_date, departure_time
		LIMIT $3`, after, renotifyBefore, limit)
}

func (r *TripRepo) ListPendingWithPassengers(ctx context.Context, date time.Time, after time.Time) ([]*domain.TripInstance, error) {
	return r.queryTrips(ctx, `
		SELECT `+tripColumns+`
		FROM trip_instances
		WHERE driver_id IS NULL AND status IN ('SCHEDULED','OPEN') AND passengers_count > 0
		  AND departure_date=$1 AND `+departureAt+` > $2
		ORDER BY departure_time`, date, after)
}

func (r *TripRepo) MarkUnitRequestNotified(ctx context.Context, tx pgx.Tx, id uuid.UUID, passengers int, at time.Time) error {
	_, err := tx.Exec(ctx, `
		UPDATE trip_instances SET unit_request_notified_at=$2, unit_request_notified_passengers=$3, updated_at=NOW()
		WHERE id=$1`, id, at, passengers)
	return err
}

func (r *TripRepo) OccupiedSeats(ctx context.Context, tx pgx.Tx, tripID uuid.UUID) ([]int, error) {
	const q = `SELECT seat_number FROM booking_seats WHERE trip_instance_id=$1 ORDER BY seat_number`
	var rows pgx.Rows
	var err error
	if tx != nil {
		rows, err = tx.Query(ctx, q, tripID)
	} else {
		rows, err = r.pool.Query(ctx, q, tripID)
	}
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	seats := []int{}
	for rows.Next() {
		var n int16
		if err := rows.Scan(&n); err != nil {
			return nil, err
		}
		seats = append(seats, int(n))
	}
	return seats, rows.Err()
}

func (r *TripRepo) SeatsByBooking(ctx context.Context, tripID uuid.UUID) (map[uuid.UUID][]int, error) {
	rows, err := r.pool.Query(ctx, `
		SELECT booking_id, seat_number FROM booking_seats
		WHERE trip_instance_id=$1 ORDER BY seat_number`, tripID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := map[uuid.UUID][]int{}
	for rows.Next() {
		var id uuid.UUID
		var n int16
		if err := rows.Scan(&id, &n); err != nil {
			return nil, err
		}
		out[id] = append(out[id], int(n))
	}
	return out, rows.Err()
}

func (r *TripRepo) ReserveSeats(ctx context.Context, tx pgx.Tx, tripID, bookingID uuid.UUID, seats []int) error {
	for _, n := range seats {
		_, err := tx.Exec(ctx, `
			INSERT INTO booking_seats (trip_instance_id, seat_number, booking_id)
			VALUES ($1,$2,$3)`, tripID, n, bookingID)
		if err != nil {
			var pgErr *pgconn.PgError
			if errors.As(err, &pgErr) && pgErr.Code == "23505" {
				return domain.ErrSeatsUnavailable
			}
			return err
		}
	}
	return nil
}

func (r *TripRepo) FindDueMinPassengersCheck(ctx context.Context, until time.Time, limit int) ([]*domain.TripInstance, error) {
	rows, err := r.pool.Query(ctx, `
		SELECT `+tripColumns+`
		FROM trip_instances
		WHERE status IN ('SCHEDULED','OPEN') AND min_passengers_checked_at IS NULL
		  AND ((departure_date + departure_time) AT TIME ZONE 'America/Guayaquil') <= $1
		ORDER BY departure_date, departure_time
		LIMIT $2`, until, limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var trips []*domain.TripInstance
	for rows.Next() {
		t, err := r.scanTrip(rows)
		if err != nil {
			return nil, err
		}
		if t != nil {
			trips = append(trips, t)
		}
	}
	return trips, rows.Err()
}

func (r *TripRepo) FindNotStarted(ctx context.Context, departedBefore time.Time, limit int) ([]*domain.TripInstance, error) {
	rows, err := r.pool.Query(ctx, `
		SELECT `+tripColumns+`
		FROM trip_instances
		WHERE status IN ('SCHEDULED','OPEN','LOCKED')
		  AND ((departure_date + departure_time) AT TIME ZONE 'America/Guayaquil') <= $1
		ORDER BY departure_date, departure_time
		LIMIT $2`, departedBefore, limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var trips []*domain.TripInstance
	for rows.Next() {
		t, err := r.scanTrip(rows)
		if err != nil {
			return nil, err
		}
		if t != nil {
			trips = append(trips, t)
		}
	}
	return trips, rows.Err()
}

func (r *TripRepo) FindDueDepartureNotice(ctx context.Context, now time.Time, window time.Duration, limit int) ([]*domain.TripInstance, error) {
	rows, err := r.pool.Query(ctx, `
		SELECT `+tripColumns+`
		FROM trip_instances
		WHERE driver_id IS NOT NULL
		  AND departure_notice_at IS NULL
		  AND status IN ('SCHEDULED','OPEN','LOCKED','IN_PROGRESS')
		  AND ((departure_date + departure_time) AT TIME ZONE 'America/Guayaquil') <= $1
		  AND ((departure_date + departure_time) AT TIME ZONE 'America/Guayaquil') > $2
		ORDER BY departure_date, departure_time
		LIMIT $3`, now, now.Add(-window), limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var trips []*domain.TripInstance
	for rows.Next() {
		t, err := r.scanTrip(rows)
		if err != nil {
			return nil, err
		}
		if t != nil {
			trips = append(trips, t)
		}
	}
	return trips, rows.Err()
}

func (r *TripRepo) MarkDepartureNotified(ctx context.Context, tx pgx.Tx, id uuid.UUID, at time.Time) (bool, error) {
	tag, err := tx.Exec(ctx, `
		UPDATE trip_instances SET departure_notice_at=$2, updated_at=NOW()
		WHERE id=$1 AND departure_notice_at IS NULL`, id, at)
	if err != nil {
		return false, err
	}
	return tag.RowsAffected() == 1, nil
}

func (r *TripRepo) MarkMinPassengersChecked(ctx context.Context, tx pgx.Tx, id uuid.UUID, at time.Time) error {
	_, err := tx.Exec(ctx, `
		UPDATE trip_instances SET min_passengers_checked_at=$2, updated_at=NOW() WHERE id=$1`, id, at)
	return err
}

func (r *TripRepo) GetMinState(ctx context.Context, tx pgx.Tx, id uuid.UUID) (*repository.MinState, error) {
	const q = `SELECT min_passengers_checked_at, min_decision_requested_at, min_decision FROM trip_instances WHERE id=$1`
	var row pgx.Row
	if tx != nil {
		row = tx.QueryRow(ctx, q, id)
	} else {
		row = r.pool.QueryRow(ctx, q, id)
	}
	var st repository.MinState
	if err := row.Scan(&st.CheckedAt, &st.DecisionRequestedAt, &st.Decision); err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return nil, nil
		}
		return nil, err
	}
	return &st, nil
}

func (r *TripRepo) MarkMinDecisionRequested(ctx context.Context, tx pgx.Tx, id uuid.UUID, at time.Time) error {
	_, err := tx.Exec(ctx, `UPDATE trip_instances SET min_decision_requested_at=$2, updated_at=NOW() WHERE id=$1`, id, at)
	return err
}

func (r *TripRepo) SetMinDecision(ctx context.Context, tx pgx.Tx, id uuid.UUID, decision string) error {
	_, err := tx.Exec(ctx, `UPDATE trip_instances SET min_decision=$2, updated_at=NOW() WHERE id=$1`, id, decision)
	return err
}

func (r *TripRepo) HasConfirmedTrip(ctx context.Context, scheduleID uuid.UUID, date time.Time) (bool, error) {
	var ok bool
	err := r.pool.QueryRow(ctx, `
		SELECT EXISTS (
			SELECT 1 FROM trip_instances
			WHERE schedule_id=$1 AND departure_date=$2
			  AND status IN ('SCHEDULED','OPEN','LOCKED','IN_PROGRESS')
			  AND min_passengers_checked_at IS NOT NULL)`, scheduleID, date).Scan(&ok)
	return ok, err
}

func (r *TripRepo) ReleaseBookingSeats(ctx context.Context, tx pgx.Tx, bookingID uuid.UUID) error {
	_, err := tx.Exec(ctx, `DELETE FROM booking_seats WHERE booking_id=$1`, bookingID)
	return err
}

func (r *TripRepo) FindByID(ctx context.Context, id uuid.UUID) (*domain.TripInstance, error) {
	row := r.pool.QueryRow(ctx, `
		SELECT id,route_id,schedule_id,vehicle_id,driver_id,departure_date,departure_time,
			status,passengers_count,capacity,locked_at,started_at,completed_at,
			cancelled_at,cancel_reason,created_at,updated_at
		FROM trip_instances WHERE id=$1`, id)
	return r.scanTrip(row)
}

func (r *TripRepo) FindByIDForUpdate(ctx context.Context, tx pgx.Tx, id uuid.UUID) (*domain.TripInstance, error) {
	row := tx.QueryRow(ctx, `
		SELECT id,route_id,schedule_id,vehicle_id,driver_id,departure_date,departure_time,
			status,passengers_count,capacity,locked_at,started_at,completed_at,
			cancelled_at,cancel_reason,created_at,updated_at
		FROM trip_instances WHERE id=$1 FOR UPDATE`, id)
	return r.scanTrip(row)
}

func (r *TripRepo) Create(ctx context.Context, tx pgx.Tx, t *domain.TripInstance) error {
	_, err := tx.Exec(ctx, `
		INSERT INTO trip_instances (id,route_id,schedule_id,vehicle_id,driver_id,
			departure_date,departure_time,status,passengers_count,capacity,created_at,updated_at)
		VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,NOW(),NOW())`,
		t.ID, t.RouteID, t.ScheduleID, t.VehicleID, t.DriverID,
		t.DepartureDate, t.DepartureTime, t.Status, t.PassengersCount, t.Capacity,
	)
	return err
}

func (r *TripRepo) IncrementPassengers(ctx context.Context, tx pgx.Tx, tripID uuid.UUID, seats int) error {
	_, err := tx.Exec(ctx, `
		UPDATE trip_instances SET passengers_count = passengers_count + $2, updated_at=NOW()
		WHERE id=$1`, tripID, seats)
	return err
}

func (r *TripRepo) DecrementPassengers(ctx context.Context, tx pgx.Tx, tripID uuid.UUID, seats int) error {
	_, err := tx.Exec(ctx, `
		UPDATE trip_instances SET passengers_count = GREATEST(passengers_count - $2, 0), updated_at=NOW()
		WHERE id=$1`, tripID, seats)
	return err
}

func (r *TripRepo) UpdateStatus(ctx context.Context, tx pgx.Tx, id uuid.UUID, from, to domain.TripStatus) error {
	tag, err := tx.Exec(ctx, `
		UPDATE trip_instances SET status=$3, updated_at=NOW()
		WHERE id=$1 AND status=$2`, id, from, to)
	if err != nil {
		return err
	}
	if tag.RowsAffected() == 0 {
		return fmt.Errorf("trip status CAS failed: expected %s", from)
	}
	return nil
}

func (r *TripRepo) UpdateDriver(ctx context.Context, tx pgx.Tx, id uuid.UUID, vehicleID, driverID uuid.UUID) error {
	_, err := tx.Exec(ctx, `
		UPDATE trip_instances SET vehicle_id=$2, driver_id=$3, updated_at=NOW()
		WHERE id=$1`, id, vehicleID, driverID)
	return err
}

func (r *TripRepo) SetStartedAt(ctx context.Context, tx pgx.Tx, id uuid.UUID, startedAt time.Time) error {
	_, err := tx.Exec(ctx, `
		UPDATE trip_instances SET started_at=$2, updated_at=NOW() WHERE id=$1`, id, startedAt)
	return err
}

func (r *TripRepo) SetCompletedAt(ctx context.Context, tx pgx.Tx, id uuid.UUID, completedAt time.Time) error {
	_, err := tx.Exec(ctx, `
		UPDATE trip_instances SET completed_at=$2, updated_at=NOW() WHERE id=$1`, id, completedAt)
	return err
}

func (r *TripRepo) SetCancelled(ctx context.Context, tx pgx.Tx, id uuid.UUID, reason string, cancelledAt time.Time) error {
	_, err := tx.Exec(ctx, `
		UPDATE trip_instances SET status='CANCELLED', cancel_reason=$2, cancelled_at=$3, updated_at=NOW()
		WHERE id=$1`, id, reason, cancelledAt)
	return err
}

func (r *TripRepo) SetLockedAt(ctx context.Context, tx pgx.Tx, id uuid.UUID, lockedAt time.Time) error {
	_, err := tx.Exec(ctx, `
		UPDATE trip_instances SET locked_at=$2, updated_at=NOW() WHERE id=$1`, id, lockedAt)
	return err
}

const tripColumns = `id,route_id,schedule_id,vehicle_id,driver_id,departure_date,departure_time,
	status,passengers_count,capacity,locked_at,started_at,completed_at,
	cancelled_at,cancel_reason,created_at,updated_at`

func (r *TripRepo) FindByDriver(ctx context.Context, driverID uuid.UUID, from, to time.Time) ([]*domain.TripInstance, error) {
	rows, err := r.pool.Query(ctx, `
		SELECT `+tripColumns+`
		FROM trip_instances
		WHERE driver_id=$1 AND departure_date BETWEEN $2::date AND $3::date
		ORDER BY departure_date, departure_time`,
		driverID, from.Format("2006-01-02"), to.Format("2006-01-02"))
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	result := []*domain.TripInstance{}
	for rows.Next() {
		t, err := r.scanTrip(rows)
		if err != nil {
			return nil, err
		}
		result = append(result, t)
	}
	return result, rows.Err()
}

func (r *TripRepo) FindNextForDriver(ctx context.Context, driverID uuid.UUID, notBefore time.Time) (*domain.TripInstance, error) {
	// notBefore is compared as a wall-clock timestamp (departure_date + departure_time
	// are stored without time zone, in the service zone).
	row := r.pool.QueryRow(ctx, `
		SELECT `+tripColumns+`
		FROM trip_instances
		WHERE driver_id=$1
		  AND (status IN ('IN_PROGRESS','LOCKED')
		       OR (status IN ('SCHEDULED','OPEN') AND departure_date + departure_time >= $2::timestamp))
		ORDER BY CASE status WHEN 'IN_PROGRESS' THEN 0 WHEN 'LOCKED' THEN 1 ELSE 2 END,
		         departure_date, departure_time
		LIMIT 1`, driverID, notBefore.Format("2006-01-02 15:04:05"))
	return r.scanTrip(row)
}

func (r *TripRepo) FindActiveForDriver(ctx context.Context, driverID uuid.UUID) (*domain.TripInstance, error) {
	row := r.pool.QueryRow(ctx, `
		SELECT `+tripColumns+`
		FROM trip_instances
		WHERE driver_id=$1 AND status IN ('IN_PROGRESS','LOCKED')
		ORDER BY CASE status WHEN 'IN_PROGRESS' THEN 0 ELSE 1 END, departure_date, departure_time
		LIMIT 1`, driverID)
	return r.scanTrip(row)
}

func (r *TripRepo) InsertStopEvent(ctx context.Context, tx pgx.Tx, evt *domain.TripStopEvent) error {
	if evt.ID == uuid.Nil {
		evt.ID = uuid.New()
	}
	return tx.QueryRow(ctx, `
		INSERT INTO trip_stop_events (id,trip_instance_id,stop_id,event,actor_id,created_at)
		VALUES ($1,$2,$3,$4,$5,NOW())
		RETURNING created_at`,
		evt.ID, evt.TripInstanceID, evt.StopID, string(evt.Event), evt.ActorID,
	).Scan(&evt.CreatedAt)
}

func (r *TripRepo) ListStopEvents(ctx context.Context, tripInstanceID uuid.UUID) ([]*domain.TripStopEvent, error) {
	rows, err := r.pool.Query(ctx, `
		SELECT id,trip_instance_id,stop_id,event,actor_id,created_at
		FROM trip_stop_events WHERE trip_instance_id=$1
		ORDER BY created_at, id`, tripInstanceID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	result := []*domain.TripStopEvent{}
	for rows.Next() {
		var e domain.TripStopEvent
		var event string
		if err := rows.Scan(&e.ID, &e.TripInstanceID, &e.StopID, &event, &e.ActorID, &e.CreatedAt); err != nil {
			return nil, err
		}
		e.Event = domain.StopEventType(event)
		result = append(result, &e)
	}
	return result, rows.Err()
}

// IsLockNotAvailable checks if the error is a PostgreSQL "could not obtain lock" error (55P03).
func IsLockNotAvailable(err error) bool {
	var pgErr *pgconn.PgError
	if errors.As(err, &pgErr) {
		return pgErr.Code == "55P03"
	}
	return strings.Contains(err.Error(), "could not obtain lock")
}

func (r *TripRepo) scanTrip(row pgx.Row) (*domain.TripInstance, error) {
	var t domain.TripInstance
	err := row.Scan(
		&t.ID, &t.RouteID, &t.ScheduleID, &t.VehicleID, &t.DriverID,
		&t.DepartureDate, &t.DepartureTime, &t.Status, &t.PassengersCount, &t.Capacity,
		&t.LockedAt, &t.StartedAt, &t.CompletedAt, &t.CancelledAt, &t.CancelReason,
		&t.CreatedAt, &t.UpdatedAt,
	)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	return &t, nil
}
