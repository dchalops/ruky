package usecase

import (
	"context"
	"errors"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/shopspring/decimal"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"go.uber.org/zap"

	"github.com/ruky-app/booking-service/internal/config"
	"github.com/ruky-app/booking-service/internal/domain"
	"github.com/ruky-app/booking-service/internal/repository"
)

// ── in-memory fakes (only the methods these use cases call) ─────────

type memBookingRepo struct {
	repository.BookingRepository
	bookings   []*domain.Booking
	logs       []*domain.BookingStateLog
	arrivedAt  map[uuid.UUID]time.Time
	lastFilter repository.BookingFilter
}

func (m *memBookingRepo) find(id uuid.UUID) *domain.Booking {
	for _, b := range m.bookings {
		if b.ID == id {
			return b
		}
	}
	return nil
}

func (m *memBookingRepo) FindActiveByTripInstance(_ context.Context, _ pgx.Tx, tripID uuid.UUID) ([]*domain.Booking, error) {
	var out []*domain.Booking
	for _, b := range m.bookings {
		if b.TripInstanceID == tripID && !b.Status.IsTerminal() && !b.Status.IsCancelled() {
			cp := *b
			out = append(out, &cp)
		}
	}
	return out, nil
}

func (m *memBookingRepo) ListByTripInstance(_ context.Context, tripID uuid.UUID) ([]*domain.Booking, error) {
	var out []*domain.Booking
	for _, b := range m.bookings {
		if b.TripInstanceID == tripID {
			cp := *b
			out = append(out, &cp)
		}
	}
	return out, nil
}

func (m *memBookingRepo) UpdateStatus(_ context.Context, _ pgx.Tx, id uuid.UUID, from, to domain.BookingStatus) (*domain.Booking, error) {
	b := m.find(id)
	if b == nil || b.Status != from {
		return nil, nil // CAS failed
	}
	b.Status = to
	cp := *b
	return &cp, nil
}

func (m *memBookingRepo) InsertStateLog(_ context.Context, _ pgx.Tx, l *domain.BookingStateLog) error {
	m.logs = append(m.logs, l)
	return nil
}

func (m *memBookingRepo) FindDriverArrivedAtByBookings(_ context.Context, ids []uuid.UUID) (map[uuid.UUID]time.Time, error) {
	out := map[uuid.UUID]time.Time{}
	for _, id := range ids {
		if t, ok := m.arrivedAt[id]; ok {
			out[id] = t
		}
	}
	return out, nil
}

func (m *memBookingRepo) Count(_ context.Context, f repository.BookingFilter) (int, error) {
	m.lastFilter = f
	return 7, nil
}

func (m *memTripRepo) SeatsByBooking(context.Context, uuid.UUID) (map[uuid.UUID][]int, error) {
	return map[uuid.UUID][]int{}, nil
}

type memTripRepo struct {
	repository.TripRepository
	trips      map[uuid.UUID]*domain.TripInstance
	events     []*domain.TripStopEvent
	next       *domain.TripInstance
	notBefore  time.Time
	statusLog  []string
	lockedAtOK bool
	minChecked map[uuid.UUID]bool
	seats      map[uuid.UUID][]int
	decisionAsked map[uuid.UUID]time.Time
	decision      map[uuid.UUID]string
	departureNotified map[uuid.UUID]bool
}

func newMemTripRepo(trips ...*domain.TripInstance) *memTripRepo {
	m := &memTripRepo{trips: map[uuid.UUID]*domain.TripInstance{}}
	for _, t := range trips {
		m.trips[t.ID] = t
	}
	return m
}

func (m *memTripRepo) FindByID(_ context.Context, id uuid.UUID) (*domain.TripInstance, error) {
	if t, ok := m.trips[id]; ok {
		cp := *t
		return &cp, nil
	}
	return nil, nil
}

func (m *memTripRepo) FindByIDForUpdate(ctx context.Context, _ pgx.Tx, id uuid.UUID) (*domain.TripInstance, error) {
	return m.FindByID(ctx, id)
}

func (m *memTripRepo) UpdateStatus(_ context.Context, _ pgx.Tx, id uuid.UUID, from, to domain.TripStatus) error {
	t := m.trips[id]
	if t == nil || t.Status != from {
		return errors.New("trip status CAS failed")
	}
	t.Status = to
	m.statusLog = append(m.statusLog, string(from)+"->"+string(to))
	return nil
}

func (m *memTripRepo) SetLockedAt(context.Context, pgx.Tx, uuid.UUID, time.Time) error {
	m.lockedAtOK = true
	return nil
}
func (m *memTripRepo) SetStartedAt(context.Context, pgx.Tx, uuid.UUID, time.Time) error { return nil }

func (m *memTripRepo) ListStopEvents(_ context.Context, tripID uuid.UUID) ([]*domain.TripStopEvent, error) {
	var out []*domain.TripStopEvent
	for _, e := range m.events {
		if e.TripInstanceID == tripID {
			out = append(out, e)
		}
	}
	return out, nil
}

func (m *memTripRepo) InsertStopEvent(_ context.Context, _ pgx.Tx, e *domain.TripStopEvent) error {
	e.ID = uuid.New()
	e.CreatedAt = time.Now().Add(time.Duration(len(m.events)) * time.Second)
	m.events = append(m.events, e)
	return nil
}

func (m *memTripRepo) FindNextForDriver(_ context.Context, _ uuid.UUID, notBefore time.Time) (*domain.TripInstance, error) {
	m.notBefore = notBefore
	return m.next, nil
}

type fakeCatalog struct {
	route *domain.RouteInfo
	stops []domain.RouteStop
	err   error
}

func (f *fakeCatalog) GetRoute(context.Context, uuid.UUID) (*domain.RouteInfo, error) {
	return f.route, f.err
}
func (f *fakeCatalog) GetRouteStops(context.Context, uuid.UUID) ([]domain.RouteStop, error) {
	return f.stops, f.err
}
func (f *fakeCatalog) GetSchedule(context.Context, uuid.UUID, uuid.UUID) (*domain.ScheduleInfo, error) {
	return nil, f.err
}

// ── fixtures ────────────────────────────────────────────────────────

type tripFixture struct {
	driver, stranger   uuid.UUID
	stopA, stopB, stop uuid.UUID
	trip               *domain.TripInstance
	catalog            *fakeCatalog
	bookings           *memBookingRepo
	trips              *memTripRepo
	outbox             *fakeOutboxRepo
	cfg                *config.Config
}

func newTripFixture(status domain.TripStatus) *tripFixture {
	f := &tripFixture{driver: uuid.New(), stranger: uuid.New(), stopA: uuid.New(), stopB: uuid.New(), stop: uuid.New()}
	f.trip = &domain.TripInstance{
		ID: uuid.New(), RouteID: uuid.New(), ScheduleID: uuid.New(), DriverID: &f.driver,
		DepartureDate: time.Date(2026, 11, 17, 0, 0, 0, 0, time.UTC),
		DepartureTime: time.Date(0, 1, 1, 7, 30, 0, 0, time.UTC),
		Status:        status, PassengersCount: 3, Capacity: 4,
	}
	f.catalog = &fakeCatalog{
		route: &domain.RouteInfo{ID: f.trip.RouteID, Name: "Norte - Centro"},
		stops: []domain.RouteStop{ // deliberately unordered: sorted by sequence
			{ID: f.stop, Name: "Terminal", Sequence: 3, Lat: -0.21, Lng: -78.50},
			{ID: f.stopA, Name: "Carcelén", Sequence: 1, Lat: -0.09, Lng: -78.47},
			{ID: f.stopB, Name: "La Y", Sequence: 2, Lat: -0.16, Lng: -78.48},
		},
	}
	f.bookings = &memBookingRepo{arrivedAt: map[uuid.UUID]time.Time{}}
	f.trips = newMemTripRepo(f.trip)
	f.outbox = &fakeOutboxRepo{}
	f.cfg = &config.Config{NoShowWaitMinutes: 3, TripStartWindowMinutes: 15}
	return f
}

func (f *tripFixture) addBooking(pickup, dropoff uuid.UUID, seats int, status domain.BookingStatus) *domain.Booking {
	b := &domain.Booking{
		ID: uuid.New(), TripInstanceID: f.trip.ID, UserID: uuid.New(), Seats: seats,
		PickupStopID: pickup, DropoffStopID: dropoff, Status: status,
		LockedFare: decimal.NewFromFloat(1.5), Currency: "USD",
	}
	f.bookings.bookings = append(f.bookings.bookings, b)
	return b
}

func (f *tripFixture) driverTrips() *DriverTripsUseCase {
	return NewDriverTripsUseCase(f.cfg, zap.NewNop(), f.bookings, f.trips, f.catalog)
}

func (f *tripFixture) stops() *TripStopsUseCase {
	return NewTripStopsUseCase(f.cfg, zap.NewNop(), f.bookings, f.trips, f.outbox, fakeTxManager{}, f.catalog)
}

// ── domain ──────────────────────────────────────────────────────────

func TestBookingStatus_ForwardPath(t *testing.T) {
	path, ok := domain.BookingPaid.ForwardPath(domain.BookingDriverArrived)
	require.True(t, ok)
	assert.Equal(t, []domain.BookingStatus{domain.BookingAssigned, domain.BookingDriverOnWay, domain.BookingDriverArrived}, path)

	path, ok = domain.BookingDriverOnWay.ForwardPath(domain.BookingDriverArrived)
	require.True(t, ok)
	assert.Equal(t, []domain.BookingStatus{domain.BookingDriverArrived}, path)

	_, ok = domain.BookingOnBoard.ForwardPath(domain.BookingDriverArrived)
	assert.False(t, ok, "cannot go backwards")
	_, ok = domain.BookingCancelledClient.ForwardPath(domain.BookingDriverArrived)
	assert.False(t, ok, "cancelled bookings are not on the happy path")
}

func TestTripInstance_DepartureDateTimeUsesServiceZone(t *testing.T) {
	trip := &domain.TripInstance{
		DepartureDate: time.Date(2026, 11, 17, 0, 0, 0, 0, time.UTC),
		DepartureTime: time.Date(0, 1, 1, 7, 30, 0, 0, time.UTC),
	}
	// 07:30 in Quito (UTC-5) is 12:30 UTC.
	assert.Equal(t, time.Date(2026, 11, 17, 12, 30, 0, 0, time.UTC), trip.DepartureDateTime().UTC())
}

// ── GET /trips/:id ──────────────────────────────────────────────────

func TestDriverTrips_GetTripView(t *testing.T) {
	f := newTripFixture(domain.TripInProgress)
	onBoard := f.addBooking(f.stopA, f.stop, 1, domain.BookingOnBoard)
	waiting := f.addBooking(f.stopB, f.stop, 2, domain.BookingDriverArrived)
	f.addBooking(f.stopB, f.stop, 1, domain.BookingCancelledClient) // not listed
	noShow := f.addBooking(f.stopA, f.stopB, 1, domain.BookingNoShow)
	arrived := time.Now().Add(-time.Minute)
	f.bookings.arrivedAt[waiting.ID] = arrived
	f.trips.events = []*domain.TripStopEvent{
		{TripInstanceID: f.trip.ID, StopID: f.stopA, Event: domain.StopEventArrived, CreatedAt: arrived.Add(-5 * time.Minute)},
		{TripInstanceID: f.trip.ID, StopID: f.stopA, Event: domain.StopEventDeparted, CreatedAt: arrived.Add(-2 * time.Minute)},
		{TripInstanceID: f.trip.ID, StopID: f.stopB, Event: domain.StopEventArrived, CreatedAt: arrived},
	}

	v, err := f.driverTrips().GetTripView(context.Background(), f.trip.ID, f.driver, "DRIVER")
	require.NoError(t, err)

	assert.Equal(t, "Norte - Centro", v.RouteName)
	assert.True(t, v.StopsAvailable)
	assert.Equal(t, "07:30", v.DepartureTime)
	require.Len(t, v.Stops, 3)
	assert.Equal(t, []string{"Carcelén", "La Y", "Terminal"}, []string{v.Stops[0].Name, v.Stops[1].Name, v.Stops[2].Name})
	assert.Equal(t, domain.StopDeparted, v.Stops[0].Status)
	assert.Equal(t, domain.StopArrived, v.Stops[1].Status)
	assert.Equal(t, domain.StopPending, v.Stops[2].Status)
	require.NotNil(t, v.CurrentStopIndex)
	assert.Equal(t, 1, *v.CurrentStopIndex, "first stop not yet departed")

	// Seats: no-show and cancelled bookings don't count.
	assert.Equal(t, 1, v.Stops[0].BoardingCount)
	assert.Equal(t, 2, v.Stops[1].BoardingCount)
	assert.Equal(t, 3, v.Stops[2].AlightingCount)

	require.Len(t, v.Passengers, 3, "cancelled booking is hidden")
	byID := map[uuid.UUID]domain.TripPassengerView{}
	for _, p := range v.Passengers {
		byID[p.BookingID] = p
	}
	assert.Equal(t, domain.PassengerBoarded, byID[onBoard.ID].Status)
	assert.Equal(t, domain.PassengerConfirmed, byID[waiting.ID].Status)
	assert.Equal(t, domain.BookingDriverArrived, byID[waiting.ID].BookingStatus)
	require.NotNil(t, byID[waiting.ID].ArrivedAt)
	assert.Equal(t, "La Y", byID[waiting.ID].BoardingStopName)
	assert.Equal(t, domain.PassengerNoShow, byID[noShow.ID].Status)
	assert.Equal(t, "Pasajero 1", v.Passengers[0].PassengerName)
}

func TestDriverTrips_GetTripView_Authorization(t *testing.T) {
	f := newTripFixture(domain.TripOpen)
	uc := f.driverTrips()

	_, err := uc.GetTripView(context.Background(), f.trip.ID, f.stranger, "DRIVER")
	assert.ErrorIs(t, err, domain.ErrTripNotFound, "other drivers must not see the trip")

	_, err = uc.GetTripView(context.Background(), f.trip.ID, f.stranger, "CLIENT")
	assert.ErrorIs(t, err, domain.ErrTripNotFound)

	v, err := uc.GetTripView(context.Background(), f.trip.ID, f.stranger, "SUPPORT")
	require.NoError(t, err, "staff can read")
	require.NotNil(t, v.CurrentStopIndex)
	assert.Equal(t, 0, *v.CurrentStopIndex, "not started: first stop")

	_, err = uc.GetTripView(context.Background(), uuid.New(), f.driver, "DRIVER")
	assert.ErrorIs(t, err, domain.ErrTripNotFound)
}

func TestDriverTrips_GetTripView_CatalogDown(t *testing.T) {
	f := newTripFixture(domain.TripInProgress)
	f.catalog.err = errors.New("connection refused")
	f.addBooking(f.stopA, f.stop, 1, domain.BookingDriverOnWay)

	v, err := f.driverTrips().GetTripView(context.Background(), f.trip.ID, f.driver, "DRIVER")
	require.NoError(t, err, "catalog failure degrades gracefully")
	assert.False(t, v.StopsAvailable)
	assert.Contains(t, v.RouteName, "Ruta ")
	require.Len(t, v.Stops, 2, "stops rebuilt from bookings (pickup, dropoff)")
	assert.Equal(t, f.stopA, v.Stops[0].ID)
	assert.Equal(t, f.stop, v.Stops[1].ID)
}

// ── POST /trips/:id/stops/:stopId/arrive|depart ─────────────────────

func TestTripStops_Arrive(t *testing.T) {
	f := newTripFixture(domain.TripInProgress)
	paid := f.addBooking(f.stopB, f.stop, 1, domain.BookingPaid)
	onWay := f.addBooking(f.stopB, f.stop, 2, domain.BookingDriverOnWay)
	pending := f.addBooking(f.stopB, f.stop, 1, domain.BookingPendingPayment)
	otherStop := f.addBooking(f.stopA, f.stop, 1, domain.BookingDriverOnWay)
	uc := f.stops()

	res, err := uc.Arrive(context.Background(), StopActionInput{TripInstanceID: f.trip.ID, StopID: f.stopB, ActorID: f.driver, ActorRole: "DRIVER"})
	require.NoError(t, err)
	assert.Equal(t, domain.StopArrived, res.Status)
	assert.False(t, res.AlreadyRecorded)
	assert.Equal(t, 3, res.NoShowWaitMinutes)
	assert.ElementsMatch(t, []uuid.UUID{paid.ID, onWay.ID}, res.PassengersArrived)

	assert.Equal(t, domain.BookingDriverArrived, f.bookings.find(paid.ID).Status)
	assert.Equal(t, domain.BookingDriverArrived, f.bookings.find(onWay.ID).Status)
	assert.Equal(t, domain.BookingPendingPayment, f.bookings.find(pending.ID).Status, "unpaid booking untouched")
	assert.Equal(t, domain.BookingDriverOnWay, f.bookings.find(otherStop.ID).Status, "other stop untouched")

	// PAID walks 3 logged steps, DRIVER_ON_WAY one; DRIVER_ARRIVED logs start the no-show timer.
	require.Len(t, f.bookings.logs, 4)
	arrivedLogs := 0
	for _, l := range f.bookings.logs {
		assert.Equal(t, domain.TriggeredByDriver, l.TriggeredBy)
		if l.ToStatus == string(domain.BookingDriverArrived) {
			arrivedLogs++
		}
	}
	assert.Equal(t, 2, arrivedLogs)

	// Events: one trip.stop_arrived + one trip.driver_arrived per passenger.
	types := map[string]int{}
	for _, e := range f.outbox.events {
		types[e.EventType]++
	}
	assert.Equal(t, map[string]int{"trip.stop_arrived": 1, "trip.driver_arrived": 2}, types)
	for _, e := range f.outbox.events {
		if e.EventType == "trip.driver_arrived" {
			assert.Equal(t, f.trip.ID.String(), e.Payload["trip_id"])
			assert.NotEmpty(t, e.Payload["passenger_id"])
		}
	}
	require.Len(t, f.trips.events, 1)

	// Idempotent: a second arrive records nothing new.
	res, err = uc.Arrive(context.Background(), StopActionInput{TripInstanceID: f.trip.ID, StopID: f.stopB, ActorID: f.driver, ActorRole: "DRIVER"})
	require.NoError(t, err)
	assert.True(t, res.AlreadyRecorded)
	assert.Empty(t, res.PassengersArrived)
	assert.Len(t, f.trips.events, 1)
	assert.Len(t, f.outbox.events, 3)
}

func TestTripStops_Arrive_Validation(t *testing.T) {
	ctx := context.Background()

	f := newTripFixture(domain.TripInProgress)
	_, err := f.stops().Arrive(ctx, StopActionInput{TripInstanceID: f.trip.ID, StopID: f.stopA, ActorID: f.stranger, ActorRole: "DRIVER"})
	assert.ErrorIs(t, err, domain.ErrDriverNotAssigned)

	_, err = f.stops().Arrive(ctx, StopActionInput{TripInstanceID: f.trip.ID, StopID: f.stopA, ActorID: f.stranger, ActorRole: "SUPPORT"})
	assert.ErrorIs(t, err, domain.ErrDriverNotAssigned, "support cannot operate trips")

	_, err = f.stops().Arrive(ctx, StopActionInput{TripInstanceID: f.trip.ID, StopID: f.stopA, ActorID: f.stranger, ActorRole: "ADMIN"})
	assert.NoError(t, err, "admins can operate trips")

	_, err = f.stops().Arrive(ctx, StopActionInput{TripInstanceID: f.trip.ID, StopID: uuid.New(), ActorID: f.driver, ActorRole: "DRIVER"})
	assert.ErrorIs(t, err, domain.ErrStopNotOnRoute)

	f.catalog.err = errors.New("timeout")
	_, err = f.stops().Arrive(ctx, StopActionInput{TripInstanceID: f.trip.ID, StopID: uuid.New(), ActorID: f.driver, ActorRole: "DRIVER"})
	assert.NoError(t, err, "stop validation skipped when catalog is down")

	locked := newTripFixture(domain.TripLocked)
	_, err = locked.stops().Arrive(ctx, StopActionInput{TripInstanceID: locked.trip.ID, StopID: locked.stopA, ActorID: locked.driver, ActorRole: "DRIVER"})
	assert.ErrorIs(t, err, domain.ErrTripNotInProgress)
}

func TestTripStops_Depart(t *testing.T) {
	ctx := context.Background()
	f := newTripFixture(domain.TripInProgress)
	waiting := f.addBooking(f.stopA, f.stop, 1, domain.BookingDriverArrived)
	uc := f.stops()
	in := StopActionInput{TripInstanceID: f.trip.ID, StopID: f.stopA, ActorID: f.driver, ActorRole: "DRIVER"}

	_, err := uc.Depart(ctx, in)
	var appErr *domain.AppError
	require.ErrorAs(t, err, &appErr)
	assert.Equal(t, "PASSENGERS_PENDING_AT_STOP", appErr.Type)
	assert.Empty(t, f.trips.events)

	f.bookings.find(waiting.ID).Status = domain.BookingOnBoard
	res, err := uc.Depart(ctx, in)
	require.NoError(t, err)
	assert.Equal(t, domain.StopDeparted, res.Status)
	require.Len(t, f.outbox.events, 1)
	assert.Equal(t, "trip.stop_departed", f.outbox.events[0].EventType)
	assert.Equal(t, 1, f.outbox.events[0].Payload["boardedBookings"])

	res, err = uc.Depart(ctx, in)
	require.NoError(t, err)
	assert.True(t, res.AlreadyRecorded, "idempotent")
	assert.Len(t, f.outbox.events, 1)

	// The trip view now points at the next stop.
	v, err := f.driverTrips().GetTripView(ctx, f.trip.ID, f.driver, "DRIVER")
	require.NoError(t, err)
	require.NotNil(t, v.CurrentStopIndex)
	assert.Equal(t, 1, *v.CurrentStopIndex)
}

// ── POST /trips/:id/start ───────────────────────────────────────────

func TestStartTrip_LazyLockAndDriverOnWay(t *testing.T) {
	ctx := context.Background()
	f := newTripFixture(domain.TripOpen)
	assigned := f.addBooking(f.stopA, f.stop, 1, domain.BookingAssigned)
	paid := f.addBooking(f.stopA, f.stop, 1, domain.BookingPaid)
	unpaid := f.addBooking(f.stopA, f.stop, 1, domain.BookingPendingPayment)
	departure := f.trip.DepartureDateTime()

	uc := NewStartTripUseCase(f.cfg, zap.NewNop(), f.bookings, f.trips, f.outbox, fakeTxManager{})

	uc.now = func() time.Time { return departure.Add(-time.Hour) }
	_, err := uc.Execute(ctx, StartTripInput{TripInstanceID: f.trip.ID, DriverID: f.driver})
	var appErr *domain.AppError
	require.ErrorAs(t, err, &appErr)
	assert.Equal(t, "TRIP_START_TOO_EARLY", appErr.Type)
	assert.Contains(t, appErr.Detail, "07:15")

	_, err = uc.Execute(ctx, StartTripInput{TripInstanceID: f.trip.ID, DriverID: f.stranger})
	assert.ErrorIs(t, err, domain.ErrTripNotStartable)

	uc.now = func() time.Time { return departure.Add(-10 * time.Minute) }
	trip, err := uc.Execute(ctx, StartTripInput{TripInstanceID: f.trip.ID, DriverID: f.driver})
	require.NoError(t, err)
	assert.Equal(t, domain.TripInProgress, trip.Status)
	assert.Equal(t, []string{"OPEN->LOCKED", "LOCKED->IN_PROGRESS"}, f.trips.statusLog)
	assert.True(t, f.trips.lockedAtOK)

	assert.Equal(t, domain.BookingDriverOnWay, f.bookings.find(assigned.ID).Status)
	assert.Equal(t, domain.BookingDriverOnWay, f.bookings.find(paid.ID).Status)
	assert.Equal(t, domain.BookingPendingPayment, f.bookings.find(unpaid.ID).Status)

	types := []string{}
	for _, e := range f.outbox.events {
		types = append(types, e.EventType)
	}
	assert.Equal(t, []string{"trip.locked", "trip.started"}, types)
}

// ── next trip / count ───────────────────────────────────────────────

func TestDriverTrips_NextTrip(t *testing.T) {
	f := newTripFixture(domain.TripOpen)
	uc := f.driverTrips()
	now := time.Date(2026, 11, 17, 12, 0, 0, 0, time.UTC) // 07:00 in Quito
	uc.now = func() time.Time { return now }

	_, err := uc.NextTrip(context.Background(), f.driver)
	assert.ErrorIs(t, err, domain.ErrNoUpcomingTrip)
	assert.Equal(t, "2026-11-17 06:30", f.trips.notBefore.Format("2006-01-02 15:04"), "wall clock in Quito minus grace")

	f.trips.next = f.trip
	s, err := uc.NextTrip(context.Background(), f.driver)
	require.NoError(t, err)
	assert.Equal(t, f.trip.ID, s.TripInstanceID)
	assert.Equal(t, "Norte - Centro", s.RouteName)
	assert.Equal(t, "Carcelén", s.BoardingStopName, "first stop by sequence")
	assert.Equal(t, 3, s.PassengerCount)
	assert.Equal(t, 4, s.TotalSeats)
	assert.Equal(t, "2026-11-17", uc.Today().Format("2006-01-02"))
}

func TestDriverTrips_ScheduleRange(t *testing.T) {
	f := newTripFixture(domain.TripOpen)
	from := time.Date(2026, 11, 1, 0, 0, 0, 0, time.UTC)
	_, err := f.driverTrips().Schedule(context.Background(), f.driver, from, from.AddDate(0, 0, -1))
	assert.ErrorIs(t, err, domain.ErrInvalidDateRange)
	_, err = f.driverTrips().Schedule(context.Background(), f.driver, from, from.AddDate(0, 0, 40))
	assert.ErrorIs(t, err, domain.ErrInvalidDateRange)
}

func TestQueryBookings_Count(t *testing.T) {
	repo := &memBookingRepo{}
	uc := NewQueryBookingsUseCase(zap.NewNop(), repo)
	n, err := uc.Count(context.Background(), repository.BookingFilter{Statuses: domain.ActiveBookingStatuses})
	require.NoError(t, err)
	assert.Equal(t, 7, n)
	assert.Len(t, repo.lastFilter.Statuses, 6)
}
