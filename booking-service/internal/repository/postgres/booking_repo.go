package postgres

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/ruky-app/booking-service/internal/domain"
	"github.com/ruky-app/booking-service/internal/repository"
	"github.com/shopspring/decimal"
)

type BookingRepo struct {
	pool *pgxpool.Pool
}

func NewBookingRepo(pool *pgxpool.Pool) repository.BookingRepository {
	return &BookingRepo{pool: pool}
}

func (r *BookingRepo) Create(ctx context.Context, tx pgx.Tx, b *domain.Booking) error {
	_, err := tx.Exec(ctx, `
		INSERT INTO bookings (id, trip_instance_id, user_id, seats, pickup_stop_id, dropoff_stop_id,
			status, locked_fare, currency, idempotency_key, passenger_notes, created_at, updated_at)
		VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,NOW(),NOW())`,
		b.ID, b.TripInstanceID, b.UserID, b.Seats, b.PickupStopID, b.DropoffStopID,
		b.Status, b.LockedFare, b.Currency, b.IdempotencyKey, b.PassengerNotes,
	)
	return err
}

func (r *BookingRepo) FindByID(ctx context.Context, id uuid.UUID) (*domain.Booking, error) {
	return r.scanBooking(r.pool.QueryRow(ctx, `
		SELECT id,trip_instance_id,user_id,seats,pickup_stop_id,dropoff_stop_id,
			status,locked_fare,final_fare,currency,payment_id,passenger_notes,
			idempotency_key,created_at,updated_at,deleted_at
		FROM bookings WHERE id=$1 AND deleted_at IS NULL`, id))
}

func (r *BookingRepo) FindByIDForUpdate(ctx context.Context, tx pgx.Tx, id uuid.UUID) (*domain.Booking, error) {
	return r.scanBooking(tx.QueryRow(ctx, `
		SELECT id,trip_instance_id,user_id,seats,pickup_stop_id,dropoff_stop_id,
			status,locked_fare,final_fare,currency,payment_id,passenger_notes,
			idempotency_key,created_at,updated_at,deleted_at
		FROM bookings WHERE id=$1 AND deleted_at IS NULL FOR UPDATE`, id))
}

func (r *BookingRepo) FindDuplicate(ctx context.Context, userID, routeID, scheduleID uuid.UUID, date time.Time) (bool, error) {
	var exists bool
	err := r.pool.QueryRow(ctx, `
		SELECT EXISTS(
			SELECT 1 FROM bookings b
			JOIN trip_instances ti ON ti.id = b.trip_instance_id
			WHERE b.user_id=$1 AND ti.route_id=$2 AND ti.schedule_id=$3
			  AND ti.departure_date=$4
			  AND b.status NOT IN ('CANCELLED_CLIENT','CANCELLED_SYSTEM','REFUNDED')
			  AND b.deleted_at IS NULL
		)`, userID, routeID, scheduleID, date).Scan(&exists)
	return exists, err
}

func (r *BookingRepo) UpdateStatus(ctx context.Context, tx pgx.Tx, id uuid.UUID, from, to domain.BookingStatus) (*domain.Booking, error) {
	return r.scanBooking(tx.QueryRow(ctx, `
		UPDATE bookings SET status=$3, updated_at=NOW()
		WHERE id=$1 AND status=$2 AND deleted_at IS NULL
		RETURNING id,trip_instance_id,user_id,seats,pickup_stop_id,dropoff_stop_id,
			status,locked_fare,final_fare,currency,payment_id,passenger_notes,
			idempotency_key,created_at,updated_at,deleted_at`, id, from, to))
}

func (r *BookingRepo) SetPaymentID(ctx context.Context, tx pgx.Tx, bookingID, paymentID uuid.UUID) error {
	_, err := tx.Exec(ctx, `UPDATE bookings SET payment_id=$2,updated_at=NOW() WHERE id=$1`, bookingID, paymentID)
	return err
}

func (r *BookingRepo) FindActiveByTripInstance(ctx context.Context, tx pgx.Tx, tripInstanceID uuid.UUID) ([]*domain.Booking, error) {
	rows, err := tx.Query(ctx, `
		SELECT id,trip_instance_id,user_id,seats,pickup_stop_id,dropoff_stop_id,
			status,locked_fare,final_fare,currency,payment_id,passenger_notes,
			idempotency_key,created_at,updated_at,deleted_at
		FROM bookings WHERE trip_instance_id=$1
		  AND status IN ('PENDING_PAYMENT','PAID','ASSIGNED','DRIVER_ON_WAY','DRIVER_ARRIVED','ON_BOARD')
		  AND deleted_at IS NULL`, tripInstanceID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	var result []*domain.Booking
	for rows.Next() {
		b, err := r.scanBookingFromRows(rows)
		if err != nil {
			return nil, err
		}
		result = append(result, b)
	}
	return result, rows.Err()
}

func (r *BookingRepo) FindByUserPaginated(ctx context.Context, userID uuid.UUID, offset, limit int) ([]*domain.Booking, int, error) {
	var total int
	err := r.pool.QueryRow(ctx, `SELECT COUNT(*) FROM bookings WHERE user_id=$1 AND deleted_at IS NULL`, userID).Scan(&total)
	if err != nil {
		return nil, 0, err
	}

	rows, err := r.pool.Query(ctx, `
		SELECT id,trip_instance_id,user_id,seats,pickup_stop_id,dropoff_stop_id,
			status,locked_fare,final_fare,currency,payment_id,passenger_notes,
			idempotency_key,created_at,updated_at,deleted_at
		FROM bookings WHERE user_id=$1 AND deleted_at IS NULL
		ORDER BY created_at DESC LIMIT $2 OFFSET $3`, userID, limit, offset)
	if err != nil {
		return nil, 0, err
	}
	defer rows.Close()

	var result []*domain.Booking
	for rows.Next() {
		b, err := r.scanBookingFromRows(rows)
		if err != nil {
			return nil, 0, err
		}
		result = append(result, b)
	}
	return result, total, rows.Err()
}

func (r *BookingRepo) InsertStateLog(ctx context.Context, tx pgx.Tx, log *domain.BookingStateLog) error {
	meta, _ := json.Marshal(log.Metadata)
	_, err := tx.Exec(ctx, `
		INSERT INTO booking_state_log (id,booking_id,from_status,to_status,triggered_by,actor_id,metadata,created_at)
		VALUES ($1,$2,$3,$4,$5,$6,$7,NOW())`,
		log.ID, log.BookingID, log.FromStatus, log.ToStatus, log.TriggeredBy, log.ActorID, meta,
	)
	return err
}

func (r *BookingRepo) InsertCancellation(ctx context.Context, tx pgx.Tx, c *domain.Cancellation) error {
	_, err := tx.Exec(ctx, `
		INSERT INTO cancellations (id,booking_id,cancelled_by,reason,policy_applied,refund_amount,fee_charged,created_at)
		VALUES ($1,$2,$3,$4,$5,$6,$7,NOW())`,
		c.ID, c.BookingID, c.CancelledBy, c.Reason, c.PolicyApplied, c.RefundAmount, c.FeeCharged,
	)
	return err
}

func (r *BookingRepo) FindPendingPaymentBefore(ctx context.Context, before time.Time, limit int) ([]*domain.Booking, error) {
	rows, err := r.pool.Query(ctx, `
		SELECT id,trip_instance_id,user_id,seats,pickup_stop_id,dropoff_stop_id,
			status,locked_fare,final_fare,currency,payment_id,passenger_notes,
			idempotency_key,created_at,updated_at,deleted_at
		FROM bookings
		WHERE status='PENDING_PAYMENT' AND created_at < $1 AND deleted_at IS NULL
		ORDER BY created_at LIMIT $2`, before, limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	var result []*domain.Booking
	for rows.Next() {
		b, err := r.scanBookingFromRows(rows)
		if err != nil {
			return nil, err
		}
		result = append(result, b)
	}
	return result, rows.Err()
}

func (r *BookingRepo) FindDriverArrivedAt(ctx context.Context, bookingID uuid.UUID) (*time.Time, error) {
	var t time.Time
	err := r.pool.QueryRow(ctx, `
		SELECT created_at FROM booking_state_log
		WHERE booking_id=$1 AND to_status='DRIVER_ARRIVED'
		ORDER BY created_at DESC LIMIT 1`, bookingID).Scan(&t)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	return &t, nil
}

// ── scan helpers ────────────────────────────────────────────────────

func (r *BookingRepo) scanBooking(row pgx.Row) (*domain.Booking, error) {
	var b domain.Booking
	var lockedFare, finalFare *string
	err := row.Scan(
		&b.ID, &b.TripInstanceID, &b.UserID, &b.Seats, &b.PickupStopID, &b.DropoffStopID,
		&b.Status, &lockedFare, &finalFare, &b.Currency, &b.PaymentID, &b.PassengerNotes,
		&b.IdempotencyKey, &b.CreatedAt, &b.UpdatedAt, &b.DeletedAt,
	)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	if lockedFare != nil {
		b.LockedFare, _ = decimal.NewFromString(*lockedFare)
	}
	if finalFare != nil {
		d, _ := decimal.NewFromString(*finalFare)
		b.FinalFare = &d
	}
	return &b, nil
}

func (r *BookingRepo) scanBookingFromRows(rows pgx.Rows) (*domain.Booking, error) {
	var b domain.Booking
	var lockedFare, finalFare *string
	err := rows.Scan(
		&b.ID, &b.TripInstanceID, &b.UserID, &b.Seats, &b.PickupStopID, &b.DropoffStopID,
		&b.Status, &lockedFare, &finalFare, &b.Currency, &b.PaymentID, &b.PassengerNotes,
		&b.IdempotencyKey, &b.CreatedAt, &b.UpdatedAt, &b.DeletedAt,
	)
	if err != nil {
		return nil, err
	}
	if lockedFare != nil {
		b.LockedFare, _ = decimal.NewFromString(*lockedFare)
	}
	if finalFare != nil {
		d, _ := decimal.NewFromString(*finalFare)
		b.FinalFare = &d
	}
	return &b, nil
}

// ── read model (booking + trip) ─────────────────────────────────────

const bookingViewColumns = `
	b.id,b.trip_instance_id,b.user_id,b.seats,b.pickup_stop_id,b.dropoff_stop_id,
	b.status,b.locked_fare,b.final_fare,b.currency,b.payment_id,b.passenger_notes,
	b.idempotency_key,b.created_at,b.updated_at,b.deleted_at,
	ti.route_id,ti.schedule_id,ti.vehicle_id,ti.driver_id,
	to_char(ti.departure_date,'YYYY-MM-DD'),to_char(ti.departure_time,'HH24:MI'),ti.status::text,
	ARRAY(SELECT bs.seat_number::int FROM booking_seats bs WHERE bs.booking_id=b.id ORDER BY bs.seat_number)`

func (r *BookingRepo) FindViewByID(ctx context.Context, id uuid.UUID) (*domain.BookingView, error) {
	row := r.pool.QueryRow(ctx, `
		SELECT `+bookingViewColumns+`
		FROM bookings b JOIN trip_instances ti ON ti.id = b.trip_instance_id
		WHERE b.id=$1 AND b.deleted_at IS NULL`, id)
	v, err := scanBookingView(row)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, nil
	}
	return v, err
}

// bookingWhere builds the FROM/WHERE clause (bookings b JOIN trip_instances ti)
// for a filter, returning the SQL fragment and its positional args.
func bookingWhere(f repository.BookingFilter) (string, []any) {
	where := []string{"b.deleted_at IS NULL"}
	args := []any{}
	add := func(cond string, val any) {
		args = append(args, val)
		where = append(where, fmt.Sprintf(cond, len(args)))
	}

	if f.UserID != nil {
		add("b.user_id=$%d", *f.UserID)
	}
	if f.DriverID != nil {
		add("ti.driver_id=$%d", *f.DriverID)
	}
	if f.VehicleID != nil {
		add("ti.vehicle_id=$%d", *f.VehicleID)
	}
	if len(f.Statuses) > 0 {
		statuses := make([]string, len(f.Statuses))
		for i, s := range f.Statuses {
			statuses[i] = string(s)
		}
		add("b.status::text = ANY($%d)", statuses)
	}
	if f.DateFrom != nil {
		add("ti.departure_date >= $%d", *f.DateFrom)
	}
	if f.DateTo != nil {
		add("ti.departure_date <= $%d", *f.DateTo)
	}
	if f.CreatedFrom != nil {
		add("b.created_at >= $%d", *f.CreatedFrom)
	}
	if f.CreatedTo != nil {
		add("b.created_at < $%d", *f.CreatedTo)
	}
	if s := strings.TrimSpace(f.Search); s != "" {
		add("b.id::text ILIKE $%d", strings.ToLower(s)+"%")
	}

	return ` FROM bookings b JOIN trip_instances ti ON ti.id = b.trip_instance_id WHERE ` + strings.Join(where, " AND "), args
}

func (r *BookingRepo) RoutePassengers(ctx context.Context, routeID uuid.UUID, date time.Time, scheduleID *uuid.UUID) ([]uuid.UUID, error) {
	rows, err := r.pool.Query(ctx, `
		SELECT DISTINCT b.user_id
		FROM bookings b
		JOIN trip_instances t ON t.id = b.trip_instance_id
		WHERE t.route_id = $1
		  AND t.departure_date = $2::date
		  AND ($3::uuid IS NULL OR t.schedule_id = $3)
		  AND b.deleted_at IS NULL
		  AND b.status IN ('PAID','ASSIGNED','DRIVER_ON_WAY','DRIVER_ARRIVED','ON_BOARD')`,
		routeID, date.Format("2006-01-02"), scheduleID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	ids := []uuid.UUID{}
	for rows.Next() {
		var id uuid.UUID
		if err := rows.Scan(&id); err != nil {
			return nil, err
		}
		ids = append(ids, id)
	}
	return ids, rows.Err()
}

func (r *BookingRepo) Count(ctx context.Context, f repository.BookingFilter) (int, error) {
	from, args := bookingWhere(f)
	var total int
	err := r.pool.QueryRow(ctx, `SELECT COUNT(*)`+from, args...).Scan(&total)
	return total, err
}

func (r *BookingRepo) List(ctx context.Context, f repository.BookingFilter, offset, limit int) ([]*domain.BookingView, int, error) {
	from, args := bookingWhere(f)

	var total int
	if err := r.pool.QueryRow(ctx, `SELECT COUNT(*)`+from, args...).Scan(&total); err != nil {
		return nil, 0, err
	}

	order := "ASC"
	if f.SortDesc {
		order = "DESC"
	}
	args = append(args, limit, offset)
	query := `SELECT ` + bookingViewColumns + from +
		fmt.Sprintf(" ORDER BY b.created_at %s LIMIT $%d OFFSET $%d", order, len(args)-1, len(args))

	rows, err := r.pool.Query(ctx, query, args...)
	if err != nil {
		return nil, 0, err
	}
	defer rows.Close()

	result := make([]*domain.BookingView, 0, limit)
	for rows.Next() {
		v, err := scanBookingView(rows)
		if err != nil {
			return nil, 0, err
		}
		result = append(result, v)
	}
	return result, total, rows.Err()
}

func scanBookingView(row pgx.Row) (*domain.BookingView, error) {
	var v domain.BookingView
	var lockedFare, finalFare *string
	var seatNumbers []int32
	err := row.Scan(
		&v.ID, &v.TripInstanceID, &v.UserID, &v.Seats, &v.PickupStopID, &v.DropoffStopID,
		&v.Status, &lockedFare, &finalFare, &v.Currency, &v.PaymentID, &v.PassengerNotes,
		&v.IdempotencyKey, &v.CreatedAt, &v.UpdatedAt, &v.DeletedAt,
		&v.RouteID, &v.ScheduleID, &v.VehicleID, &v.DriverID,
		&v.DepartureDate, &v.DepartureTime, &v.TripStatus, &seatNumbers,
	)
	if err != nil {
		return nil, err
	}
	for _, n := range seatNumbers {
		v.SeatNumbers = append(v.SeatNumbers, int(n))
	}
	if lockedFare != nil {
		v.LockedFare, _ = decimal.NewFromString(*lockedFare)
	}
	if finalFare != nil {
		d, _ := decimal.NewFromString(*finalFare)
		v.FinalFare = &d
	}
	// Never expose the idempotency key in read responses.
	v.IdempotencyKey = nil
	return &v, nil
}

func (r *BookingRepo) ListByTripInstance(ctx context.Context, tripInstanceID uuid.UUID) ([]*domain.Booking, error) {
	rows, err := r.pool.Query(ctx, `
		SELECT id,trip_instance_id,user_id,seats,pickup_stop_id,dropoff_stop_id,
			status,locked_fare,final_fare,currency,payment_id,passenger_notes,
			idempotency_key,created_at,updated_at,deleted_at
		FROM bookings WHERE trip_instance_id=$1 AND deleted_at IS NULL
		ORDER BY created_at ASC`, tripInstanceID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	result := []*domain.Booking{}
	for rows.Next() {
		b, err := r.scanBookingFromRows(rows)
		if err != nil {
			return nil, err
		}
		b.IdempotencyKey = nil
		result = append(result, b)
	}
	return result, rows.Err()
}

func (r *BookingRepo) FindDriverArrivedAtByBookings(ctx context.Context, bookingIDs []uuid.UUID) (map[uuid.UUID]time.Time, error) {
	out := make(map[uuid.UUID]time.Time, len(bookingIDs))
	if len(bookingIDs) == 0 {
		return out, nil
	}
	rows, err := r.pool.Query(ctx, `
		SELECT booking_id, MAX(created_at) FROM booking_state_log
		WHERE booking_id = ANY($1) AND to_status='DRIVER_ARRIVED'
		GROUP BY booking_id`, bookingIDs)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	for rows.Next() {
		var id uuid.UUID
		var at time.Time
		if err := rows.Scan(&id, &at); err != nil {
			return nil, err
		}
		out[id] = at
	}
	return out, rows.Err()
}

func (r *BookingRepo) MoveToTrip(ctx context.Context, tx pgx.Tx, bookingID, tripInstanceID uuid.UUID) error {
	_, err := tx.Exec(ctx, `
		UPDATE bookings SET trip_instance_id=$2, updated_at=NOW() WHERE id=$1`, bookingID, tripInstanceID)
	return err
}
