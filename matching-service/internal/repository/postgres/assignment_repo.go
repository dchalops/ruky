package postgres

import (
	"context"
	"errors"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/ruky-app/matching-service/internal/domain"
	"github.com/ruky-app/matching-service/internal/repository"
)

type AssignmentRepo struct {
	pool *pgxpool.Pool
}

func NewAssignmentRepo(pool *pgxpool.Pool) repository.AssignmentRepository {
	return &AssignmentRepo{pool: pool}
}

func (r *AssignmentRepo) Create(ctx context.Context, tx pgx.Tx, a *domain.Assignment) error {
	_, err := tx.Exec(ctx, `
		INSERT INTO assignments (id, booking_id, trip_instance_id, vehicle_id, driver_id,
			sequence_in_trip, assigned_at, created_at, updated_at)
		VALUES ($1,$2,$3,$4,$5,$6,$7,NOW(),NOW())`,
		a.ID, a.BookingID, a.TripInstanceID, a.VehicleID, a.DriverID,
		a.SequenceInTrip, a.AssignedAt,
	)
	return err
}

func (r *AssignmentRepo) FindByBookingID(ctx context.Context, bookingID uuid.UUID) (*domain.Assignment, error) {
	var a domain.Assignment
	err := r.pool.QueryRow(ctx, `
		SELECT id, booking_id, trip_instance_id, vehicle_id, driver_id,
			sequence_in_trip, assigned_at, reassigned_at, reassigned_by, created_at, updated_at
		FROM assignments WHERE booking_id=$1`, bookingID).Scan(
		&a.ID, &a.BookingID, &a.TripInstanceID, &a.VehicleID, &a.DriverID,
		&a.SequenceInTrip, &a.AssignedAt, &a.ReassignedAt, &a.ReassignedBy,
		&a.CreatedAt, &a.UpdatedAt,
	)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	return &a, nil
}

func (r *AssignmentRepo) FindByTripInstance(ctx context.Context, tripInstanceID uuid.UUID) ([]*domain.Assignment, error) {
	rows, err := r.pool.Query(ctx, `
		SELECT id, booking_id, trip_instance_id, vehicle_id, driver_id,
			sequence_in_trip, assigned_at, reassigned_at, reassigned_by, created_at, updated_at
		FROM assignments WHERE trip_instance_id=$1
		ORDER BY sequence_in_trip`, tripInstanceID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	var result []*domain.Assignment
	for rows.Next() {
		var a domain.Assignment
		if err := rows.Scan(
			&a.ID, &a.BookingID, &a.TripInstanceID, &a.VehicleID, &a.DriverID,
			&a.SequenceInTrip, &a.AssignedAt, &a.ReassignedAt, &a.ReassignedBy,
			&a.CreatedAt, &a.UpdatedAt,
		); err != nil {
			return nil, err
		}
		result = append(result, &a)
	}
	return result, rows.Err()
}

func (r *AssignmentRepo) UpdateForReassign(ctx context.Context, tx pgx.Tx, id uuid.UUID, newTripID uuid.UUID, reassignedBy uuid.UUID) error {
	now := time.Now()
	_, err := tx.Exec(ctx, `
		UPDATE assignments SET trip_instance_id=$2, reassigned_at=$3, reassigned_by=$4, updated_at=NOW()
		WHERE id=$1`, id, newTripID, now, reassignedBy)
	return err
}

func (r *AssignmentRepo) CountByTripInstance(ctx context.Context, tripInstanceID uuid.UUID) (int, error) {
	var count int
	err := r.pool.QueryRow(ctx, `SELECT COUNT(*) FROM assignments WHERE trip_instance_id=$1`, tripInstanceID).Scan(&count)
	return count, err
}
