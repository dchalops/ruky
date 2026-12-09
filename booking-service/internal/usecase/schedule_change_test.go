package usecase

import (
	"context"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/ruky-app/booking-service/internal/domain"
)

// memChanges: in-memory ScheduleChangeStore that moves trips in memTripRepo.
type memChanges struct {
	reqs  map[uuid.UUID]*domain.ScheduleChangeRequest
	trips *memTripRepo
}

func (m *memChanges) Create(_ context.Context, r *domain.ScheduleChangeRequest) error {
	for _, x := range m.reqs {
		if x.TripInstanceID == r.TripInstanceID && x.Status == domain.ScheduleChangePending {
			return domain.ErrScheduleChangePending
		}
	}
	cp := *r
	m.reqs[r.ID] = &cp
	return nil
}

func (m *memChanges) FindForUpdate(_ context.Context, _ pgx.Tx, id uuid.UUID) (*domain.ScheduleChangeRequest, error) {
	if r, ok := m.reqs[id]; ok {
		cp := *r
		return &cp, nil
	}
	return nil, nil
}

func (m *memChanges) SetDecision(_ context.Context, _ pgx.Tx, id uuid.UUID, status string, note *string, by uuid.UUID, at time.Time) error {
	r := m.reqs[id]
	r.Status, r.AdminNote, r.DecidedBy, r.DecidedAt = status, note, &by, &at
	return nil
}

func (m *memChanges) List(_ context.Context, status string, driverID *uuid.UUID, _ int) ([]*domain.ScheduleChangeRequest, error) {
	var out []*domain.ScheduleChangeRequest
	for _, r := range m.reqs {
		if (status == "" || r.Status == status) && (driverID == nil || r.DriverID == *driverID) {
			out = append(out, r)
		}
	}
	return out, nil
}

func (m *memChanges) MoveTrip(_ context.Context, _ pgx.Tx, tripID, scheduleID uuid.UUID, date time.Time, hhmm string) error {
	t := m.trips.trips[tripID]
	tm, err := time.Parse("15:04", hhmm[:5])
	if err != nil {
		return err
	}
	t.ScheduleID, t.DepartureDate, t.DepartureTime = scheduleID, date, tm
	return nil
}

// changeFixture: the driver's unit leaves 2026-11-20 08:00 with one paid
// passenger; the route also runs at 09:30 (the schedule asked for).
func changeFixture(t *testing.T) (*appsFixture, *DriverApplicationsUseCase, *memChanges, uuid.UUID, *domain.Booking) {
	t.Helper()
	a := newAppsFixture()
	unit := a.trips.trips[a.pool.ID]
	unit.DriverID = &a.driver
	unit.PassengersCount = 0
	b := a.addBooking(a.stopA, a.stop, 1, domain.BookingAssigned)
	unit.PassengersCount = 1

	newSched := uuid.New()
	a.catalog.schedule = &domain.ScheduleInfo{ID: newSched, RouteID: unit.RouteID, DepartureTime: "09:30"}
	changes := &memChanges{reqs: map[uuid.UUID]*domain.ScheduleChangeRequest{}, trips: a.trips}
	uc := a.useCase(time.Date(2026, 11, 19, 10, 0, 0, 0, domain.ServiceLocation), 4).WithScheduleChanges(changes)
	return a, uc, changes, newSched, b
}

func TestScheduleChange_RequestThenApproveMovesUnitAndNotifies(t *testing.T) {
	a, uc, changes, newSched, b := changeFixture(t)
	ctx := context.Background()

	req, err := uc.RequestScheduleChange(ctx, a.driver, a.pool.ID, newSched, a.pool.DepartureDate, "Tengo cita médica a las 8")
	require.NoError(t, err)
	assert.Equal(t, "08:00", req.FromTime)
	assert.Equal(t, "09:30", req.ToTime)
	assert.Equal(t, domain.ScheduleChangePending, req.Status)

	_, err = uc.RequestScheduleChange(ctx, a.driver, a.pool.ID, newSched, a.pool.DepartureDate, "Otra solicitud más")
	assert.ErrorIs(t, err, domain.ErrScheduleChangePending, "one pending request per unit")

	staff := uuid.New()
	done, err := uc.DecideScheduleChange(ctx, req.ID, true, "Aprobado", staff)
	require.NoError(t, err)
	assert.Equal(t, domain.ScheduleChangeApproved, done.Status)
	assert.Equal(t, domain.ScheduleChangeApproved, changes.reqs[req.ID].Status)

	unit := a.trips.trips[a.pool.ID]
	assert.Equal(t, newSched, unit.ScheduleID)
	assert.Equal(t, "09:30", unit.DepartureTime.Format("15:04"))

	moved := outboxOfType(a.tripFixture, "booking.schedule_changed")
	require.Len(t, moved, 1)
	assert.Equal(t, b.UserID.String(), moved[0].Payload["userId"])
	assert.Equal(t, "08:00", moved[0].Payload["oldTime"])
	assert.Equal(t, "09:30", moved[0].Payload["newTime"])
	decided := outboxOfType(a.tripFixture, "trip.schedule_change_decided")
	require.Len(t, decided, 1)
	assert.Equal(t, true, decided[0].Payload["approved"])

	_, err = uc.DecideScheduleChange(ctx, req.ID, false, "", staff)
	assert.ErrorIs(t, err, domain.ErrScheduleChangeDecided)
}

func TestScheduleChange_RejectKeepsTheUnit(t *testing.T) {
	a, uc, _, newSched, _ := changeFixture(t)
	ctx := context.Background()
	req, err := uc.RequestScheduleChange(ctx, a.driver, a.pool.ID, newSched, a.pool.DepartureDate, "Tengo cita médica a las 8")
	require.NoError(t, err)

	_, err = uc.DecideScheduleChange(ctx, req.ID, false, "No hay otra unidad", uuid.New())
	require.NoError(t, err)
	assert.Equal(t, a.pool.ScheduleID, a.trips.trips[a.pool.ID].ScheduleID)
	assert.Empty(t, outboxOfType(a.tripFixture, "booking.schedule_changed"))
	decided := outboxOfType(a.tripFixture, "trip.schedule_change_decided")
	require.Len(t, decided, 1)
	assert.Equal(t, false, decided[0].Payload["approved"])
	assert.Equal(t, "No hay otra unidad", decided[0].Payload["note"])
}

func TestScheduleChange_Validation(t *testing.T) {
	a, uc, _, newSched, _ := changeFixture(t)
	ctx := context.Background()

	_, err := uc.RequestScheduleChange(ctx, a.driver, a.pool.ID, newSched, a.pool.DepartureDate, "corto")
	assert.ErrorIs(t, err, domain.ErrScheduleChangeReason)

	_, err = uc.RequestScheduleChange(ctx, a.stranger, a.pool.ID, newSched, a.pool.DepartureDate, "Tengo cita médica a las 8")
	assert.ErrorIs(t, err, domain.ErrTripNotFound, "only the unit's driver")

	_, err = uc.RequestScheduleChange(ctx, a.driver, a.pool.ID, uuid.New(), a.pool.DepartureDate, "Tengo cita médica a las 8")
	assert.ErrorIs(t, err, domain.ErrScheduleNotFound, "schedule must run that day")

	uc.now = func() time.Time { return time.Date(2026, 11, 20, 7, 50, 0, 0, domain.ServiceLocation) }
	_, err = uc.RequestScheduleChange(ctx, a.driver, a.pool.ID, newSched, a.pool.DepartureDate, "Tengo cita médica a las 8")
	assert.ErrorIs(t, err, domain.ErrScheduleChangeTooLate, "less than 15 min before leaving")
}
