package postgres

import (
	"context"
	"errors"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/ruky-app/matching-service/internal/domain"
	"github.com/ruky-app/matching-service/internal/repository"
)

type TripRepo struct {
	pool *pgxpool.Pool
}

func NewTripRepo(pool *pgxpool.Pool) repository.TripInstanceRepository {
	return &TripRepo{pool: pool}
}

// NewVehicleReservationRepo exposes the vehicle-assignment ledger kept in trip_instances.
func NewVehicleReservationRepo(pool *pgxpool.Pool) repository.VehicleReservationRepository {
	return &TripRepo{pool: pool}
}

func (r *TripRepo) FindForUpdate(ctx context.Context, tx pgx.Tx, scheduleID uuid.UUID, date time.Time) (*domain.TripInstance, error) {
	row := tx.QueryRow(ctx, `
		SELECT id, route_id, schedule_id, vehicle_id, driver_id, departure_date, departure_time,
			status, passengers_count, capacity, created_at, updated_at
		FROM trip_instances
		WHERE schedule_id=$1 AND departure_date=$2 AND status IN ('SCHEDULED','OPEN')
		FOR UPDATE NOWAIT`, scheduleID, date)
	return r.scanTrip(row)
}

func (r *TripRepo) FindByID(ctx context.Context, id uuid.UUID) (*domain.TripInstance, error) {
	row := r.pool.QueryRow(ctx, `
		SELECT id, route_id, schedule_id, vehicle_id, driver_id, departure_date, departure_time,
			status, passengers_count, capacity, created_at, updated_at
		FROM trip_instances WHERE id=$1`, id)
	return r.scanTrip(row)
}

func (r *TripRepo) FindByIDForUpdate(ctx context.Context, tx pgx.Tx, id uuid.UUID) (*domain.TripInstance, error) {
	row := tx.QueryRow(ctx, `
		SELECT id, route_id, schedule_id, vehicle_id, driver_id, departure_date, departure_time,
			status, passengers_count, capacity, created_at, updated_at
		FROM trip_instances WHERE id=$1 FOR UPDATE`, id)
	return r.scanTrip(row)
}

func (r *TripRepo) Create(ctx context.Context, tx pgx.Tx, t *domain.TripInstance) error {
	_, err := tx.Exec(ctx, `
		INSERT INTO trip_instances (id, route_id, schedule_id, vehicle_id, driver_id,
			departure_date, departure_time, status, passengers_count, capacity, created_at, updated_at)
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

func (r *TripRepo) FindReservations(ctx context.Context, scheduleID uuid.UUID, date time.Time) ([]repository.VehicleReservation, error) {
	rows, err := r.pool.Query(ctx, `
		SELECT id, route_id, schedule_id, vehicle_id, driver_id, departure_date,
			to_char(departure_time, 'HH24:MI:SS'), capacity
		FROM trip_instances
		WHERE schedule_id = $1 AND departure_date = $2
		  AND status IN ('SCHEDULED','OPEN','LOCKED','IN_PROGRESS')
		  AND vehicle_id IS NOT NULL AND driver_id IS NOT NULL
		ORDER BY created_at`, scheduleID, date)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	var out []repository.VehicleReservation
	for rows.Next() {
		var v repository.VehicleReservation
		var capacity int16
		if err := rows.Scan(&v.ID, &v.RouteID, &v.ScheduleID, &v.VehicleID, &v.DriverID,
			&v.DepartureDate, &v.DepartureTime, &capacity); err != nil {
			return nil, err
		}
		v.Capacity = int(capacity)
		out = append(out, v)
	}
	return out, rows.Err()
}

func (r *TripRepo) CreateReservation(ctx context.Context, v *repository.VehicleReservation) error {
	_, err := r.pool.Exec(ctx, `
		INSERT INTO trip_instances (id, route_id, schedule_id, vehicle_id, driver_id,
			departure_date, departure_time, status, passengers_count, capacity, created_at, updated_at)
		VALUES ($1,$2,$3,$4,$5,$6,$7::time,'SCHEDULED',0,$8,NOW(),NOW())`,
		v.ID, v.RouteID, v.ScheduleID, v.VehicleID, v.DriverID, v.DepartureDate, v.DepartureTime, v.Capacity)
	return err
}

func (r *TripRepo) ListBusyAssignees(ctx context.Context, date time.Time, departure string, window time.Duration) ([]uuid.UUID, []uuid.UUID, error) {
	rows, err := r.pool.Query(ctx, `
		SELECT vehicle_id, driver_id
		FROM trip_instances
		WHERE departure_date = $1
		  AND status IN ('SCHEDULED','OPEN','LOCKED','IN_PROGRESS')
		  AND ABS(EXTRACT(EPOCH FROM (departure_time - $2::time))) < $3`,
		date, departure, window.Seconds())
	if err != nil {
		return nil, nil, err
	}
	defer rows.Close()

	var vehicles, drivers []uuid.UUID
	for rows.Next() {
		var v, d *uuid.UUID
		if err := rows.Scan(&v, &d); err != nil {
			return nil, nil, err
		}
		if v != nil {
			vehicles = append(vehicles, *v)
		}
		if d != nil {
			drivers = append(drivers, *d)
		}
	}
	return vehicles, drivers, rows.Err()
}

// IsLockNotAvailable checks if the error is a PostgreSQL 55P03.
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
