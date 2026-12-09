package usecase

import (
	"context"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/shopspring/decimal"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"go.uber.org/zap"

	"github.com/ruky-app/booking-service/internal/client"
	"github.com/ruky-app/booking-service/internal/config"
	"github.com/ruky-app/booking-service/internal/domain"
)

// ── extra fakes ─────────────────────────────────────────────────────

func (m *memTripRepo) Create(_ context.Context, _ pgx.Tx, t *domain.TripInstance) error {
	cp := *t
	m.trips[t.ID] = &cp
	return nil
}

func (m *memTripRepo) IncrementPassengers(_ context.Context, _ pgx.Tx, id uuid.UUID, seats int) error {
	m.trips[id].PassengersCount += seats
	return nil
}

func (m *memTripRepo) ReserveSeats(_ context.Context, _ pgx.Tx, _, bookingID uuid.UUID, seats []int) error {
	if m.seats == nil {
		m.seats = map[uuid.UUID][]int{}
	}
	m.seats[bookingID] = seats
	return nil
}

func (m *memTripRepo) pool(scheduleID uuid.UUID) *domain.TripInstance {
	for _, t := range m.trips {
		if t.ScheduleID == scheduleID && t.DriverID == nil && t.Status.AcceptsBookings() {
			return t
		}
	}
	return nil
}

func (m *memTripRepo) FindPendingForUpdate(_ context.Context, _ pgx.Tx, scheduleID uuid.UUID, _ time.Time) (*domain.TripInstance, error) {
	if p := m.pool(scheduleID); p != nil {
		cp := *p
		return &cp, nil
	}
	return nil, nil
}

func (m *memTripRepo) FindPending(ctx context.Context, scheduleID uuid.UUID, d time.Time) (*domain.TripInstance, error) {
	return m.FindPendingForUpdate(ctx, nil, scheduleID, d)
}

func (m *memTripRepo) ListUnitTrips(_ context.Context, scheduleID uuid.UUID, _ time.Time) ([]*domain.TripInstance, error) {
	var out []*domain.TripInstance
	for _, t := range m.trips {
		if t.ScheduleID == scheduleID && t.DriverID != nil && isActiveTrip(t.Status) {
			out = append(out, t)
		}
	}
	return out, nil
}

func (m *memTripRepo) ListPendingWithPassengers(_ context.Context, _ time.Time, _ time.Time) ([]*domain.TripInstance, error) {
	var out []*domain.TripInstance
	for _, t := range m.trips {
		if t.DriverID == nil && t.Status.AcceptsBookings() && t.PassengersCount > 0 {
			out = append(out, t)
		}
	}
	return out, nil
}

func (m *memBookingRepo) MoveToTrip(_ context.Context, _ pgx.Tx, bookingID, tripID uuid.UUID) error {
	m.find(bookingID).TripInstanceID = tripID
	return nil
}

type appsCatalog struct {
	route    *domain.RouteInfo
	schedule *domain.ScheduleInfo
}

func (a *appsCatalog) GetRoute(context.Context, uuid.UUID) (*domain.RouteInfo, error) { return a.route, nil }
func (a *appsCatalog) GetSchedule(context.Context, uuid.UUID, uuid.UUID) (*domain.ScheduleInfo, error) {
	return a.schedule, nil
}
func (a *appsCatalog) ListActiveRoutes(context.Context) ([]client.RouteSummary, error) {
	return []client.RouteSummary{{ID: a.route.ID, Name: a.route.Name}}, nil
}
func (a *appsCatalog) GetAvailability(context.Context, uuid.UUID, time.Time) ([]client.ScheduleOnDate, error) {
	return []client.ScheduleOnDate{{ScheduleID: a.schedule.ID, DepartureTime: a.schedule.DepartureTime}}, nil
}

type fakeUnits struct {
	vehicle    *client.DriverVehicle
	kycPending bool
	blocked    string // access message when the driver app is blocked
	picoPlaca  string // pico y placa message when the vehicle is restricted
	picoFrom   *time.Time
}

func (f fakeUnits) CheckPicoPlaca(_ context.Context, _ uuid.UUID, from, _ time.Time) (*client.PicoPlacaCheck, error) {
	if f.picoFrom != nil {
		*f.picoFrom = from
	}
	if f.picoPlaca == "" {
		return &client.PicoPlacaCheck{}, nil
	}
	msg := f.picoPlaca
	return &client.PicoPlacaCheck{Restricted: true, Message: &msg}, nil
}

func (f fakeUnits) GetDriverEligibility(context.Context, uuid.UUID) (*client.DriverEligibility, error) {
	if f.kycPending {
		return &client.DriverEligibility{AccountStatus: "ACTIVE", KycStatus: "PENDING", AccessEnabled: true}, nil
	}
	if f.blocked != "" {
		return &client.DriverEligibility{AccountStatus: "ACTIVE", KycStatus: "APPROVED", AccessMessage: f.blocked}, nil
	}
	return &client.DriverEligibility{AccountStatus: "ACTIVE", KycStatus: "APPROVED", AccessEnabled: true}, nil
}

func (f fakeUnits) GetVehicleByDriver(context.Context, uuid.UUID) (*client.DriverVehicle, error) {
	return f.vehicle, nil
}
func (f fakeUnits) GetDriver(context.Context, uuid.UUID) (*domain.UnitDriver, error) {
	return &domain.UnitDriver{DisplayName: "Juan P."}, nil
}

// ── fixture: a waiting pool for 2026-11-20 08:00 ────────────────────

type appsFixture struct {
	*tripFixture
	pool      *domain.TripInstance
	catalog   *appsCatalog
	vehicleID uuid.UUID
}

func newAppsFixture() *appsFixture {
	f := newTripFixture(domain.TripOpen)
	pool := f.trip
	pool.DriverID, pool.VehicleID = nil, nil
	pool.DepartureDate = time.Date(2026, 11, 20, 0, 0, 0, 0, time.UTC)
	pool.DepartureTime = time.Date(0, 1, 1, 8, 0, 0, 0, time.UTC)
	pool.PassengersCount = 0
	pool.Capacity = 40
	vehicleID := uuid.New()
	return &appsFixture{
		tripFixture: f,
		pool:        pool,
		vehicleID:   vehicleID,
		catalog: &appsCatalog{
			route:    &domain.RouteInfo{ID: pool.RouteID, Name: "Naciones Unidas → Mitad del Mundo"},
			schedule: &domain.ScheduleInfo{ID: pool.ScheduleID, RouteID: pool.RouteID, DepartureTime: "08:00"},
		},
	}
}

func (a *appsFixture) wait(seats int, status domain.BookingStatus, age time.Duration) *domain.Booking {
	b := a.addBooking(a.stopA, a.stop, seats, status)
	b.CreatedAt = time.Date(2026, 11, 19, 9, 0, 0, 0, time.UTC).Add(-age)
	b.LockedFare = decimal.NewFromInt(int64(seats))
	a.trips.trips[a.pool.ID].PassengersCount += seats
	return b
}

func (a *appsFixture) useCase(now time.Time, capacity int) *DriverApplicationsUseCase {
	uc := NewDriverApplicationsUseCase(
		&config.Config{TripMinPassengersDefault: 3, TripMinPassengersCheckHours: 3, TripFinalNoticeMinutes: 15},
		zap.NewNop(), a.bookings, a.trips, a.outbox, fakeTxManager{}, a.catalog,
		fakeUnits{vehicle: &client.DriverVehicle{
			UnitVehicle: domain.UnitVehicle{ID: a.vehicleID.String(), Plate: "PBA-1234", Brand: "Toyota", Model: "Corolla", Capacity: capacity},
			Status:      "ACTIVE",
		}},
	)
	uc.now = func() time.Time { return now }
	return uc
}

func TestApply_MovesWaitingPassengersOldestFirstAndAssignsSeats(t *testing.T) {
	a := newAppsFixture()
	oldest := a.wait(2, domain.BookingPaid, 3*time.Hour)
	middle := a.wait(1, domain.BookingPendingPayment, 2*time.Hour)
	newest := a.wait(3, domain.BookingPaid, time.Hour) // does not fit in the 1 seat left

	res, err := a.useCase(time.Date(2026, 11, 19, 10, 0, 0, 0, domain.ServiceLocation), 4).
		Apply(context.Background(), a.driver, a.pool.RouteID, a.pool.ScheduleID, a.pool.DepartureDate)
	require.NoError(t, err)
	assert.Equal(t, 3, res.AssignedFromWaiting)
	assert.Equal(t, 4, res.Capacity)

	tripID := uuid.MustParse(res.TripInstanceID)
	assert.Equal(t, 3, a.trips.trips[tripID].PassengersCount)
	assert.Equal(t, 3, a.trips.trips[a.pool.ID].PassengersCount, "the 3-seat booking keeps waiting")
	assert.Equal(t, []int{1, 2}, a.trips.seats[oldest.ID])
	assert.Equal(t, []int{3}, a.trips.seats[middle.ID])
	assert.Equal(t, domain.BookingAssigned, a.bookings.find(oldest.ID).Status)
	assert.Equal(t, domain.BookingPendingPayment, a.bookings.find(middle.ID).Status, "assigned once paid")
	assert.Equal(t, a.pool.ID, a.bookings.find(newest.ID).TripInstanceID)

	assigned := outboxOfType(a.tripFixture, "booking.unit_assigned")
	require.Len(t, assigned, 2)
	assert.Equal(t, "PBA-1234", assigned[0].Payload["vehiclePlate"])
	assert.Equal(t, "Juan P.", assigned[0].Payload["driverName"])
}

func TestApply_ClosedOnceDeparted(t *testing.T) {
	a := newAppsFixture() // departs 08:00
	_, err := a.useCase(time.Date(2026, 11, 20, 8, 1, 0, 0, domain.ServiceLocation), 4).
		Apply(context.Background(), a.driver, a.pool.RouteID, a.pool.ScheduleID, a.pool.DepartureDate)
	assert.ErrorIs(t, err, domain.ErrApplicationClosed)
}

func TestApply_LateTakeIsConfirmedUnderTheDriversResponsibility(t *testing.T) {
	a := newAppsFixture() // departs 08:00; 07:00 is inside the 3 h window
	a.wait(1, domain.BookingPaid, time.Hour)
	res, err := a.useCase(time.Date(2026, 11, 20, 7, 0, 0, 0, domain.ServiceLocation), 4).
		Apply(context.Background(), a.driver, a.pool.RouteID, a.pool.ScheduleID, a.pool.DepartureDate)
	require.NoError(t, err)
	assert.True(t, res.LateTake)
	assert.Equal(t, 1, res.AssignedFromWaiting)
	assert.True(t, a.trips.minChecked[uuid.MustParse(res.TripInstanceID)], "no automatic cancellation for the minimum")
}

func TestApply_RequiresActiveVehicle(t *testing.T) {
	a := newAppsFixture()
	uc := a.useCase(time.Date(2026, 11, 19, 10, 0, 0, 0, domain.ServiceLocation), 4)
	uc.units = fakeUnits{}
	_, err := uc.Apply(context.Background(), a.driver, a.pool.RouteID, a.pool.ScheduleID, a.pool.DepartureDate)
	assert.ErrorIs(t, err, domain.ErrDriverNoVehicle)
}

func TestApply_RequiresApprovedKyc(t *testing.T) {
	a := newAppsFixture()
	uc := a.useCase(time.Date(2026, 11, 19, 10, 0, 0, 0, domain.ServiceLocation), 4)
	units := uc.units.(fakeUnits)
	units.kycPending = true
	uc.units = units
	_, err := uc.Apply(context.Background(), a.driver, a.pool.RouteID, a.pool.ScheduleID, a.pool.DepartureDate)
	assert.ErrorIs(t, err, domain.ErrDriverNotEligible)
}

func TestApply_BlockedDriverGetsTheAdminMessage(t *testing.T) {
	a := newAppsFixture()
	uc := a.useCase(time.Date(2026, 11, 19, 10, 0, 0, 0, domain.ServiceLocation), 4)
	units := uc.units.(fakeUnits)
	units.blocked = "Tu suscripción mensual no está pagada."
	uc.units = units
	_, err := uc.Apply(context.Background(), a.driver, a.pool.RouteID, a.pool.ScheduleID, a.pool.DepartureDate)
	appErr, ok := domain.IsAppError(err)
	require.True(t, ok)
	assert.Equal(t, "DRIVER_ACCESS_BLOCKED", appErr.Type)
	assert.Equal(t, "Tu suscripción mensual no está pagada.", appErr.Detail)
}

func TestApply_PicoYPlacaRejectsTheScheduleWithTheReason(t *testing.T) {
	a := newAppsFixture()
	uc := a.useCase(time.Date(2026, 11, 19, 10, 0, 0, 0, domain.ServiceLocation), 4)
	units := uc.units.(fakeUnits)
	units.picoPlaca = "Pico y placa: tu vehículo PBA-1231 (termina en 1) no puede circular el lunes de 06:00 a 09:30."
	var from time.Time
	units.picoFrom = &from
	uc.units = units
	_, err := uc.Apply(context.Background(), a.driver, a.pool.RouteID, a.pool.ScheduleID, a.pool.DepartureDate)
	appErr, ok := domain.IsAppError(err)
	require.True(t, ok)
	assert.Equal(t, "PICO_Y_PLACA", appErr.Type)
	assert.Equal(t, 403, appErr.Status)
	assert.Contains(t, appErr.Detail, "06:00 a 09:30")
	// Checked from the schedule's departure (same service day).
	assert.Equal(t, a.pool.DepartureDate.Format("2006-01-02"), from.In(domain.ServiceLocation).Format("2006-01-02"))
}

func TestCheckMinPassengers_WaitingPoolWithoutUnitIsCancelled(t *testing.T) {
	a := newAppsFixture()
	b := a.wait(2, domain.BookingPaid, time.Hour)

	uc := a.minPassengersUseCase(3)
	// Departure time (08:00) and nobody took it.
	uc.now = func() time.Time { return time.Date(2026, 11, 20, 8, 0, 0, 0, domain.ServiceLocation) }
	outcome, err := uc.CheckTrip(context.Background(), a.pool.ID)
	require.NoError(t, err)
	assert.Equal(t, MinPassengersCancelled, outcome)
	assert.Equal(t, domain.BookingCancelledSystem, a.bookings.find(b.ID).Status)
	cancelled := outboxOfType(a.tripFixture, "booking.cancelled")
	require.Len(t, cancelled, 1)
	assert.Equal(t, domain.ReasonNoUnitAvailable, cancelled[0].Payload["reason"])
	assert.Empty(t, outboxOfType(a.tripFixture, "trip.cancelled"), "no driver to notify")
}

func TestRouteOffers_TodayOnlyTakeableSchedules(t *testing.T) {
	a := newAppsFixture() // schedule departs 2026-11-20 08:00
	date := a.pool.DepartureDate

	open, err := a.useCase(time.Date(2026, 11, 20, 6, 0, 0, 0, domain.ServiceLocation), 4).RouteOffers(context.Background(), a.driver, date)
	require.NoError(t, err)
	assert.Len(t, open, 1, "still takeable")

	late, err := a.useCase(time.Date(2026, 11, 20, 7, 50, 0, 0, domain.ServiceLocation), 4).RouteOffers(context.Background(), a.driver, date)
	require.NoError(t, err)
	assert.Len(t, late, 1, "10 min before: still takeable (late take)")

	departed, err := a.useCase(time.Date(2026, 11, 20, 9, 0, 0, 0, domain.ServiceLocation), 4).RouteOffers(context.Background(), a.driver, date)
	require.NoError(t, err)
	assert.Empty(t, departed, "already departed: hidden")
}

func TestApply_LateTakeMinutesBeforeDepartureTakesTheWaitingPassengers(t *testing.T) {
	a := newAppsFixture() // departs 08:00
	a.wait(2, domain.BookingPaid, time.Hour)
	res, err := a.useCase(time.Date(2026, 11, 20, 7, 52, 0, 0, domain.ServiceLocation), 4).
		Apply(context.Background(), a.driver, a.pool.RouteID, a.pool.ScheduleID, a.pool.DepartureDate)
	require.NoError(t, err)
	assert.True(t, res.LateTake)
	assert.Equal(t, 2, res.AssignedFromWaiting)
}

func TestCheckMinPassengers_WaitingPoolWarnedAtFinalNoticeNotCancelled(t *testing.T) {
	a := newAppsFixture() // departs 08:00
	b := a.wait(1, domain.BookingPaid, time.Hour)
	uc := a.minPassengersUseCase(3)
	uc.now = func() time.Time { return time.Date(2026, 11, 20, 7, 46, 0, 0, domain.ServiceLocation) }

	outcome, err := uc.CheckTrip(context.Background(), a.pool.ID)
	require.NoError(t, err)
	assert.Equal(t, MinPassengersAwaitingDriver, outcome)
	assert.Equal(t, domain.BookingPaid, a.bookings.find(b.ID).Status)
	assert.Len(t, outboxOfType(a.tripFixture, "booking.unit_pending_notice"), 1)

	_, _ = uc.CheckTrip(context.Background(), a.pool.ID) // warned only once
	assert.Len(t, outboxOfType(a.tripFixture, "booking.unit_pending_notice"), 1)
}
