package usecase

import (
	"context"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"go.uber.org/zap"

	"github.com/ruky-app/booking-service/internal/domain"
	"github.com/ruky-app/booking-service/internal/repository"
)

// ── extra fakes ─────────────────────────────────────────────────────

func (m *memTripRepo) MarkMinPassengersChecked(_ context.Context, _ pgx.Tx, id uuid.UUID, _ time.Time) error {
	if m.minChecked == nil {
		m.minChecked = map[uuid.UUID]bool{}
	}
	m.minChecked[id] = true
	return nil
}

func (m *memTripRepo) GetMinState(_ context.Context, _ pgx.Tx, id uuid.UUID) (*repository.MinState, error) {
	st := &repository.MinState{}
	if m.minChecked[id] {
		now := time.Now()
		st.CheckedAt = &now
	}
	if at, ok := m.decisionAsked[id]; ok {
		st.DecisionRequestedAt = &at
	}
	if d, ok := m.decision[id]; ok {
		st.Decision = &d
	}
	return st, nil
}

func (m *memTripRepo) MarkMinDecisionRequested(_ context.Context, _ pgx.Tx, id uuid.UUID, at time.Time) error {
	if m.decisionAsked == nil {
		m.decisionAsked = map[uuid.UUID]time.Time{}
	}
	m.decisionAsked[id] = at
	return nil
}

func (m *memTripRepo) SetMinDecision(_ context.Context, _ pgx.Tx, id uuid.UUID, d string) error {
	if m.decision == nil {
		m.decision = map[uuid.UUID]string{}
	}
	m.decision[id] = d
	return nil
}

func (m *memTripRepo) FindNotStarted(_ context.Context, before time.Time, _ int) ([]*domain.TripInstance, error) {
	var out []*domain.TripInstance
	for _, t := range m.trips {
		switch t.Status {
		case domain.TripScheduled, domain.TripOpen, domain.TripLocked:
			if !t.DepartureDateTime().After(before) {
				out = append(out, t)
			}
		}
	}
	return out, nil
}

func (f *tripFixture) minPassengersUseCase(defaultMin int) *CheckMinPassengersUseCase {
	return NewCheckMinPassengersUseCase(zap.NewNop(), f.bookings, f.trips, f.outbox, fakeTxManager{}, f.catalog, defaultMin, 3*time.Hour)
}

func outboxOfType(f *tripFixture, t string) []*domain.OutboxEvent {
	var out []*domain.OutboxEvent
	for _, e := range f.outbox.events {
		if e.EventType == t {
			out = append(out, e)
		}
	}
	return out
}

func TestCheckMinPassengers_BelowMinimumCancelsTripAndBookings(t *testing.T) {
	f := newTripFixture(domain.TripOpen)
	f.trip.PassengersCount = 1
	b := f.addBooking(f.stopA, f.stop, 1, domain.BookingAssigned)

	outcome, err := f.minPassengersUseCase(2).CheckTrip(context.Background(), f.trip.ID)
	require.NoError(t, err)
	assert.Equal(t, MinPassengersCancelled, outcome)

	assert.Equal(t, domain.TripCancelled, f.trips.trips[f.trip.ID].Status)
	assert.Equal(t, domain.BookingCancelledSystem, f.bookings.find(b.ID).Status)
	assert.Equal(t, 0, f.trips.trips[f.trip.ID].PassengersCount, "seats released")

	cancelled := outboxOfType(f, "booking.cancelled")
	require.Len(t, cancelled, 1)
	p := cancelled[0].Payload
	assert.Equal(t, domain.ReasonMinPassengersNotMet, p["reason"])
	assert.Equal(t, string(domain.PolicyFullRefund), p["policy"])
	assert.Equal(t, b.UserID.String(), p["userId"])
	assert.Equal(t, "07:30", p["departureTime"])
	assert.Equal(t, 2, p["minPassengers"])

	trip := outboxOfType(f, "trip.cancelled")
	require.Len(t, trip, 1, "driver is notified")
	assert.Equal(t, f.driver.String(), trip[0].Payload["driverId"])
}

func TestCheckMinPassengers_MinimumReachedConfirmsTrip(t *testing.T) {
	f := newTripFixture(domain.TripOpen)
	f.trip.PassengersCount = 2
	b := f.addBooking(f.stopA, f.stop, 2, domain.BookingAssigned)

	outcome, err := f.minPassengersUseCase(2).CheckTrip(context.Background(), f.trip.ID)
	require.NoError(t, err)
	assert.Equal(t, MinPassengersConfirmed, outcome)
	assert.True(t, f.trips.minChecked[f.trip.ID])
	assert.Equal(t, domain.TripOpen, f.trips.trips[f.trip.ID].Status)
	assert.Equal(t, domain.BookingAssigned, f.bookings.find(b.ID).Status)
	assert.Empty(t, f.outbox.events)
}

func TestCheckMinPassengers_RouteMinimumOverridesDefault(t *testing.T) {
	f := newTripFixture(domain.TripOpen)
	f.trip.PassengersCount = 3
	f.addBooking(f.stopA, f.stop, 3, domain.BookingPaid)
	four := 4
	f.catalog.route.MinPassengers = &four

	outcome, err := f.minPassengersUseCase(2).CheckTrip(context.Background(), f.trip.ID)
	require.NoError(t, err)
	assert.Equal(t, MinPassengersCancelled, outcome, "3 passengers < route minimum 4")
}

func TestCheckMinPassengers_IgnoresTripsAlreadyLocked(t *testing.T) {
	f := newTripFixture(domain.TripLocked)
	f.trip.PassengersCount = 0

	outcome, err := f.minPassengersUseCase(2).CheckTrip(context.Background(), f.trip.ID)
	require.NoError(t, err)
	assert.Equal(t, MinPassengersSkipped, outcome)
	assert.Equal(t, domain.TripLocked, f.trips.trips[f.trip.ID].Status)
}

// Fixture departure: 2026-11-17 07:30 Quito. 06:00 is inside the 3 h window
// but before the 15 min final notice.
var insideWindow = time.Date(2026, 11, 17, 6, 0, 0, 0, domain.ServiceLocation)

func TestCheckMinPassengers_BelowMinimumAsksTheDriverInsteadOfCancelling(t *testing.T) {
	f := newTripFixture(domain.TripOpen)
	f.trip.PassengersCount = 1
	b := f.addBooking(f.stopA, f.stop, 1, domain.BookingAssigned)
	uc := f.minPassengersUseCase(3)
	uc.now = func() time.Time { return insideWindow }

	outcome, err := uc.CheckTrip(context.Background(), f.trip.ID)
	require.NoError(t, err)
	assert.Equal(t, MinPassengersAwaitingDriver, outcome)
	assert.Equal(t, domain.TripOpen, f.trips.trips[f.trip.ID].Status)
	assert.Equal(t, domain.BookingAssigned, f.bookings.find(b.ID).Status)
	asked := outboxOfType(f, "trip.min_decision_requested")
	require.Len(t, asked, 1)
	assert.Equal(t, f.driver.String(), asked[0].Payload["driverId"])

	// Next sweep: still waiting, no second push.
	outcome, _ = uc.CheckTrip(context.Background(), f.trip.ID)
	assert.Equal(t, MinPassengersAwaitingDriver, outcome)
	assert.Len(t, outboxOfType(f, "trip.min_decision_requested"), 1)
}

func TestDriverDecision_AcceptConfirmsAndNotifiesPassengers(t *testing.T) {
	f := newTripFixture(domain.TripOpen)
	f.trip.PassengersCount = 1
	f.addBooking(f.stopA, f.stop, 1, domain.BookingAssigned)
	uc := f.minPassengersUseCase(3)
	uc.now = func() time.Time { return insideWindow }

	require.NoError(t, uc.DriverDecision(context.Background(), f.driver, f.trip.ID, true))
	assert.True(t, f.trips.minChecked[f.trip.ID])
	assert.Equal(t, MinDecisionAccepted, f.trips.decision[f.trip.ID])
	assert.Len(t, outboxOfType(f, "booking.trip_confirmed"), 1)

	// Confirmed: the final-notice sweep leaves it alone.
	uc.now = func() time.Time { return insideWindow.Add(80 * time.Minute) }
	outcome, _ := uc.CheckTrip(context.Background(), f.trip.ID)
	assert.Equal(t, MinPassengersSkipped, outcome)
	assert.Equal(t, domain.TripOpen, f.trips.trips[f.trip.ID].Status)
}

func TestDriverDecision_DeclineCancelsWithRefund(t *testing.T) {
	f := newTripFixture(domain.TripOpen)
	f.trip.PassengersCount = 1
	b := f.addBooking(f.stopA, f.stop, 1, domain.BookingAssigned)
	uc := f.minPassengersUseCase(3)
	uc.now = func() time.Time { return insideWindow }

	require.NoError(t, uc.DriverDecision(context.Background(), f.driver, f.trip.ID, false))
	assert.Equal(t, domain.TripCancelled, f.trips.trips[f.trip.ID].Status)
	assert.Equal(t, domain.BookingCancelledSystem, f.bookings.find(b.ID).Status)
	require.Len(t, outboxOfType(f, "booking.cancelled"), 1)
	assert.Empty(t, outboxOfType(f, "trip.cancelled"), "the driver chose it: no push to them")
}

func TestDriverDecision_OnlyTheTripDriver(t *testing.T) {
	f := newTripFixture(domain.TripOpen)
	err := f.minPassengersUseCase(3).DriverDecision(context.Background(), f.stranger, f.trip.ID, true)
	assert.ErrorIs(t, err, domain.ErrTripNotFound)
}

func TestCheckMinPassengers_NoAnswerByFinalNoticeCancels(t *testing.T) {
	f := newTripFixture(domain.TripOpen)
	f.trip.PassengersCount = 1
	f.addBooking(f.stopA, f.stop, 1, domain.BookingAssigned)
	uc := f.minPassengersUseCase(3)
	uc.now = func() time.Time { return insideWindow }
	_, _ = uc.CheckTrip(context.Background(), f.trip.ID) // asks the driver

	uc.now = func() time.Time { return time.Date(2026, 11, 17, 7, 16, 0, 0, domain.ServiceLocation) } // 14 min before
	outcome, err := uc.CheckTrip(context.Background(), f.trip.ID)
	require.NoError(t, err)
	assert.Equal(t, MinPassengersCancelled, outcome)
	assert.Len(t, outboxOfType(f, "booking.cancelled"), 1)
}

func TestCheckMinPassengers_WaitingPoolWaitsForALateDriverUntilFinalNotice(t *testing.T) {
	a := newAppsFixture() // pool departs 2026-11-20 08:00
	a.wait(1, domain.BookingPaid, time.Hour)
	uc := a.minPassengersUseCase(3)
	uc.now = func() time.Time { return time.Date(2026, 11, 20, 6, 0, 0, 0, domain.ServiceLocation) }
	outcome, _ := uc.CheckTrip(context.Background(), a.pool.ID)
	assert.Equal(t, MinPassengersSkipped, outcome)
	assert.Equal(t, domain.TripOpen, a.trips.trips[a.pool.ID].Status)
}

// Departure 2026-11-17 07:30 (Quito); grace 60 min.

func TestExpireNotStarted_CancelsTripTheDriverNeverStarted(t *testing.T) {
	f := newTripFixture(domain.TripOpen)
	f.trip.PassengersCount = 3
	b := f.addBooking(f.stopA, f.stop, 1, domain.BookingAssigned)
	uc := f.minPassengersUseCase(3)
	uc.now = func() time.Time { return time.Date(2026, 11, 17, 8, 31, 0, 0, domain.ServiceLocation) }

	n, err := uc.ExpireNotStarted(context.Background())
	require.NoError(t, err)
	assert.Equal(t, 1, n)
	assert.Equal(t, domain.TripCancelled, f.trips.trips[f.trip.ID].Status)
	assert.Equal(t, domain.BookingCancelledSystem, f.bookings.find(b.ID).Status)

	cancelled := outboxOfType(f, "booking.cancelled")
	require.Len(t, cancelled, 1)
	assert.Equal(t, domain.ReasonTripNotStarted, cancelled[0].Payload["reason"])
	assert.Equal(t, string(domain.PolicyFullRefund), cancelled[0].Payload["policy"])
	driver := outboxOfType(f, "trip.cancelled")
	require.Len(t, driver, 1, "driver is told the trip was cancelled")
	assert.Equal(t, domain.ReasonTripNotStarted, driver[0].Payload["reason"])
}

func TestExpireNotStarted_WaitsForTheGrace(t *testing.T) {
	f := newTripFixture(domain.TripOpen)
	f.addBooking(f.stopA, f.stop, 1, domain.BookingAssigned)
	uc := f.minPassengersUseCase(3)
	uc.now = func() time.Time { return time.Date(2026, 11, 17, 8, 20, 0, 0, domain.ServiceLocation) } // 50 min late

	n, err := uc.ExpireNotStarted(context.Background())
	require.NoError(t, err)
	assert.Equal(t, 0, n)
	assert.Equal(t, domain.TripOpen, f.trips.trips[f.trip.ID].Status)
}

func TestExpireNotStarted_LeavesTripsInProgress(t *testing.T) {
	f := newTripFixture(domain.TripInProgress)
	b := f.addBooking(f.stopA, f.stop, 1, domain.BookingOnBoard)
	uc := f.minPassengersUseCase(3)
	uc.now = func() time.Time { return time.Date(2026, 11, 18, 9, 0, 0, 0, domain.ServiceLocation) }

	ok, err := uc.ExpireTrip(context.Background(), f.trip.ID)
	require.NoError(t, err)
	assert.False(t, ok)
	assert.Equal(t, domain.BookingOnBoard, f.bookings.find(b.ID).Status)
}
