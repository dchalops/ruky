package usecase

import (
	"context"
	"fmt"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/ruky-app/booking-service/internal/domain"
	"go.uber.org/zap"
)

// ScheduleChangeStore persists schedule change requests.
type ScheduleChangeStore interface {
	Create(ctx context.Context, req *domain.ScheduleChangeRequest) error
	FindForUpdate(ctx context.Context, tx pgx.Tx, id uuid.UUID) (*domain.ScheduleChangeRequest, error)
	SetDecision(ctx context.Context, tx pgx.Tx, id uuid.UUID, status string, note *string, by uuid.UUID, at time.Time) error
	List(ctx context.Context, status string, driverID *uuid.UUID, limit int) ([]*domain.ScheduleChangeRequest, error)
	MoveTrip(ctx context.Context, tx pgx.Tx, tripID, scheduleID uuid.UUID, date time.Time, hhmm string) error
}

// WithScheduleChanges enables drivers' schedule change requests.
func (uc *DriverApplicationsUseCase) WithScheduleChanges(s ScheduleChangeStore) *DriverApplicationsUseCase {
	uc.changes = s
	return uc
}

// ScheduleChangeView is a request with the names the apps / panel show.
type ScheduleChangeView struct {
	*domain.ScheduleChangeRequest
	RouteName  string `json:"routeName"`
	DriverName string `json:"driverName,omitempty"`
	Passengers int    `json:"passengers"`
}

// changeLead: a schedule change must be decided before the unit leaves.
const changeLead = 15 * time.Minute

// RequestScheduleChange — driver: move the unit of tripID to scheduleID on
// date (same route), with a reason. Ruky decides in the panel.
func (uc *DriverApplicationsUseCase) RequestScheduleChange(
	ctx context.Context, driverID, tripID, scheduleID uuid.UUID, date time.Time, reason string,
) (*domain.ScheduleChangeRequest, error) {
	if uc.changes == nil {
		return nil, domain.ErrScheduleChangeNotFound
	}
	reason = strings.TrimSpace(reason)
	if len([]rune(reason)) < 10 {
		return nil, domain.ErrScheduleChangeReason
	}
	trip, err := uc.tripRepo.FindByID(ctx, tripID)
	if err != nil {
		return nil, fmt.Errorf("find trip: %w", err)
	}
	if trip == nil || !trip.IsAssignedDriver(driverID) {
		return nil, domain.ErrTripNotFound
	}
	if !uc.changeable(trip) {
		return nil, domain.ErrScheduleChangeTooLate
	}
	if trip.ScheduleID == scheduleID && sameDay(trip.DepartureDate, date) {
		return nil, domain.ErrScheduleChangeSame
	}
	sched, err := uc.catalog.GetSchedule(ctx, trip.RouteID, scheduleID)
	if err != nil || sched == nil {
		return nil, domain.ErrScheduleNotFound
	}
	operating, err := uc.catalog.GetAvailability(ctx, trip.RouteID, date)
	if err != nil {
		return nil, fmt.Errorf("catalog availability: %w", err)
	}
	runs := false
	for _, s := range operating {
		if s.ScheduleID == scheduleID {
			runs = true
			break
		}
	}
	if !runs {
		return nil, domain.ErrScheduleNotFound
	}
	to, ok := departureOn(date, sched.DepartureTime)
	if !ok || !uc.now().Add(changeLead).Before(to) {
		return nil, domain.ErrScheduleChangeTooLate
	}
	req := &domain.ScheduleChangeRequest{
		ID: uuid.New(), TripInstanceID: trip.ID, DriverID: driverID, RouteID: trip.RouteID,
		FromScheduleID: trip.ScheduleID, FromDate: trip.DepartureDate, FromTime: trip.DepartureTime.Format("15:04"),
		ToScheduleID: scheduleID, ToDate: date, ToTime: to.Format("15:04"),
		Reason: reason, Status: domain.ScheduleChangePending, CreatedAt: uc.now(),
	}
	if err := uc.changes.Create(ctx, req); err != nil {
		return nil, err
	}
	uc.log.Info("schedule change requested", zap.String("tripId", trip.ID.String()), zap.String("driverId", driverID.String()))
	return req, nil
}

// ListScheduleChanges — driver (own) or staff (driverID nil, by status).
func (uc *DriverApplicationsUseCase) ListScheduleChanges(ctx context.Context, status string, driverID *uuid.UUID) ([]ScheduleChangeView, error) {
	reqs, err := uc.changes.List(ctx, status, driverID, 200)
	if err != nil {
		return nil, err
	}
	out := make([]ScheduleChangeView, 0, len(reqs))
	for _, r := range reqs {
		v := ScheduleChangeView{ScheduleChangeRequest: r}
		if route, err := uc.catalog.GetRoute(ctx, r.RouteID); err == nil && route != nil {
			v.RouteName = route.Name
		}
		if driverID == nil {
			if d, err := uc.units.GetDriver(ctx, r.DriverID); err == nil && d != nil {
				v.DriverName = d.DisplayName
			}
		}
		if t, err := uc.tripRepo.FindByID(ctx, r.TripInstanceID); err == nil && t != nil {
			v.Passengers = t.PassengersCount
		}
		out = append(out, v)
	}
	return out, nil
}

// DecideScheduleChange — staff: approve (moves the unit and its passengers to
// the new schedule; they and the driver are notified) or reject.
func (uc *DriverApplicationsUseCase) DecideScheduleChange(
	ctx context.Context, id uuid.UUID, approve bool, note string, staffID uuid.UUID,
) (*domain.ScheduleChangeRequest, error) {
	tx, err := uc.txMgr.Begin(ctx)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback(ctx) //nolint:errcheck

	req, err := uc.changes.FindForUpdate(ctx, tx, id)
	if err != nil {
		return nil, err
	}
	if req == nil {
		return nil, domain.ErrScheduleChangeNotFound
	}
	if req.Status != domain.ScheduleChangePending {
		return nil, domain.ErrScheduleChangeDecided
	}
	var notePtr *string
	if n := strings.TrimSpace(note); n != "" {
		notePtr = &n
	}
	now := uc.now()
	routeName := ""
	if route, err := uc.catalog.GetRoute(ctx, req.RouteID); err == nil && route != nil {
		routeName = route.Name
	}

	status := domain.ScheduleChangeRejected
	if approve {
		trip, err := uc.tripRepo.FindByIDForUpdate(ctx, tx, req.TripInstanceID)
		if err != nil {
			return nil, err
		}
		if trip == nil || !uc.changeable(trip) {
			return nil, domain.ErrScheduleChangeTooLate
		}
		to, ok := departureOn(req.ToDate, hhmm(req.ToTime))
		if !ok || !now.Add(changeLead).Before(to) {
			return nil, domain.ErrScheduleChangeTooLate
		}
		// The driver can't have another unit within 2 h of the new departure.
		others, err := uc.tripRepo.FindByDriver(ctx, req.DriverID, req.ToDate, req.ToDate)
		if err != nil {
			return nil, err
		}
		for _, t := range others {
			if t.ID == trip.ID || !isActiveTrip(t.Status) {
				continue
			}
			gap := t.DepartureDateTime().Sub(to)
			if gap < 0 {
				gap = -gap
			}
			if gap < 2*time.Hour {
				return nil, domain.ErrDriverScheduleConflict
			}
		}
		if err := uc.changes.MoveTrip(ctx, tx, trip.ID, req.ToScheduleID, req.ToDate, req.ToTime); err != nil {
			return nil, fmt.Errorf("move trip: %w", err)
		}
		bookings, err := uc.bookingRepo.FindActiveByTripInstance(ctx, tx, trip.ID)
		if err != nil {
			return nil, err
		}
		for _, b := range bookings {
			if err := uc.outboxRepo.Insert(ctx, tx, &domain.OutboxEvent{
				AggregateType: "booking",
				AggregateID:   b.ID,
				EventType:     "booking.schedule_changed",
				Payload: map[string]interface{}{
					"bookingId": b.ID.String(), "userId": b.UserID.String(), "tripInstanceId": trip.ID.String(),
					"routeName": routeName,
					"oldDate":   req.FromDate.Format("2006-01-02"), "oldTime": hhmm(req.FromTime),
					"newDate": req.ToDate.Format("2006-01-02"), "newTime": hhmm(req.ToTime),
				},
				Status: domain.OutboxPending,
			}); err != nil {
				return nil, fmt.Errorf("insert outbox: %w", err)
			}
		}
		status = domain.ScheduleChangeApproved
	}

	if err := uc.changes.SetDecision(ctx, tx, req.ID, status, notePtr, staffID, now); err != nil {
		return nil, err
	}
	if err := uc.outboxRepo.Insert(ctx, tx, &domain.OutboxEvent{
		AggregateType: "trip_instance",
		AggregateID:   req.TripInstanceID,
		EventType:     "trip.schedule_change_decided",
		Payload: map[string]interface{}{
			"driverId": req.DriverID.String(), "tripInstanceId": req.TripInstanceID.String(),
			"approved": status == domain.ScheduleChangeApproved, "routeName": routeName,
			"newDate": req.ToDate.Format("2006-01-02"), "newTime": hhmm(req.ToTime),
			"note": strings.TrimSpace(note),
		},
		Status: domain.OutboxPending,
	}); err != nil {
		return nil, fmt.Errorf("insert outbox: %w", err)
	}
	if err := tx.Commit(ctx); err != nil {
		return nil, err
	}
	req.Status, req.AdminNote, req.DecidedBy, req.DecidedAt = status, notePtr, &staffID, &now
	uc.log.Info("schedule change decided", zap.String("id", req.ID.String()), zap.String("status", status))
	return req, nil
}

// changeable: a unit that hasn't left and isn't about to (15 min).
func (uc *DriverApplicationsUseCase) changeable(t *domain.TripInstance) bool {
	switch t.Status {
	case domain.TripScheduled, domain.TripOpen, domain.TripLocked:
	default:
		return false
	}
	return uc.now().Add(changeLead).Before(t.DepartureDateTime())
}

func sameDay(a, b time.Time) bool { return a.Format("2006-01-02") == b.Format("2006-01-02") }

func hhmm(s string) string {
	if len(s) >= 5 {
		return s[:5]
	}
	return s
}
