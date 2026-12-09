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

func (m *memTripRepo) UpdateDriver(_ context.Context, _ pgx.Tx, id uuid.UUID, vehicleID, driverID uuid.UUID) error {
	t := m.trips[id]
	t.VehicleID, t.DriverID = &vehicleID, &driverID
	return nil
}

func (m *memTripRepo) SetCancelled(_ context.Context, _ pgx.Tx, id uuid.UUID, _ string, _ time.Time) error {
	m.trips[id].Status = domain.TripCancelled
	return nil
}

func (m *memTripRepo) FindByDriver(_ context.Context, driverID uuid.UUID, _, _ time.Time) ([]*domain.TripInstance, error) {
	var out []*domain.TripInstance
	for _, t := range m.trips {
		if t.DriverID != nil && *t.DriverID == driverID {
			cp := *t
			out = append(out, &cp)
		}
	}
	return out, nil
}

func (f *fakeOutboxRepo) ExistsSince(_ context.Context, _ pgx.Tx, aggregateID uuid.UUID, eventType, driverID string, _ time.Time) (bool, error) {
	for _, e := range f.events {
		if e.AggregateID == aggregateID && e.EventType == eventType && e.Payload["driverId"] == driverID {
			return true, nil
		}
	}
	return false, nil
}

type fakeMatching struct {
	results []*repository.MatchResult // returned in order; nil → none available
	calls   []matchCall
}

type matchCall struct {
	seats                           int
	excludeDrivers, excludeVehicles []uuid.UUID
}

func (f *fakeMatching) FindVehicle(_ context.Context, _, _ uuid.UUID, _ time.Time, seats int, excludeDrivers, excludeVehicles []uuid.UUID) (*repository.MatchResult, error) {
	f.calls = append(f.calls, matchCall{seats, append([]uuid.UUID{}, excludeDrivers...), append([]uuid.UUID{}, excludeVehicles...)})
	if len(f.calls) > len(f.results) {
		return nil, nil
	}
	return f.results[len(f.calls)-1], nil
}

func gpsFixture(status domain.TripStatus) (*tripFixture, uuid.UUID) {
	f := newTripFixture(status)
	vehicle := uuid.New()
	f.trip.VehicleID = &vehicle
	return f, vehicle
}

func (f *tripFixture) gpsUseCase(m *fakeMatching) *DriverGPSTimeoutUseCase {
	return NewDriverGPSTimeoutUseCase(zap.NewNop(), f.bookings, f.trips, f.outbox, fakeTxManager{}, m)
}

func (f *tripFixture) gpsInput() DriverGPSTimeoutInput {
	return DriverGPSTimeoutInput{
		DriverID: f.driver, TripInstanceID: f.trip.ID, SecondsWithoutGPS: 312,
		LastKnownLocation: map[string]interface{}{"lat": -0.18, "lng": -78.48},
		LastSeenAt:        "2026-11-18T14:00:00Z",
	}
}

// ── tests ───────────────────────────────────────────────────────────

func TestGPSTimeout_IgnoresStaleEvents(t *testing.T) {
	m := &fakeMatching{}

	// Trip not active (OPEN) → ignored.
	f, _ := gpsFixture(domain.TripOpen)
	out, err := f.gpsUseCase(m).Execute(context.Background(), f.gpsInput())
	require.NoError(t, err)
	assert.Equal(t, GPSTimeoutIgnored, out)

	// Trip already handed to another driver → ignored (idempotent redelivery).
	f, _ = gpsFixture(domain.TripInProgress)
	in := f.gpsInput()
	other := uuid.New()
	f.trip.DriverID = &other
	out, err = f.gpsUseCase(m).Execute(context.Background(), in)
	require.NoError(t, err)
	assert.Equal(t, GPSTimeoutIgnored, out)

	// Unknown trip → ignored.
	in.TripInstanceID = uuid.New()
	out, err = f.gpsUseCase(m).Execute(context.Background(), in)
	require.NoError(t, err)
	assert.Equal(t, GPSTimeoutIgnored, out)

	assert.Empty(t, m.calls, "no matching call for stale events")
	assert.Empty(t, f.outbox.events)
}

func TestGPSTimeout_ReassignsDriver(t *testing.T) {
	f, oldVehicle := gpsFixture(domain.TripInProgress)
	onBoard := f.addBooking(f.stopA, f.stop, 2, domain.BookingOnBoard)
	waiting := f.addBooking(f.stopB, f.stop, 1, domain.BookingAssigned)
	f.addBooking(f.stopB, f.stop, 1, domain.BookingCancelledClient) // not active

	// First candidate already drives an overflow trip of the same schedule → skipped.
	busyDriver, busyVehicle := uuid.New(), uuid.New()
	overflow := &domain.TripInstance{ID: uuid.New(), ScheduleID: f.trip.ScheduleID, DriverID: &busyDriver, Status: domain.TripLocked}
	f.trips.trips[overflow.ID] = overflow
	newDriver, newVehicle := uuid.New(), uuid.New()
	m := &fakeMatching{results: []*repository.MatchResult{
		{VehicleID: busyVehicle, DriverID: busyDriver, Capacity: 4},
		{VehicleID: newVehicle, DriverID: newDriver, Capacity: 4},
	}}

	out, err := f.gpsUseCase(m).Execute(context.Background(), f.gpsInput())
	require.NoError(t, err)
	assert.Equal(t, GPSTimeoutReassigned, out)

	require.Len(t, m.calls, 2)
	assert.Equal(t, 3, m.calls[0].seats, "seats ≥ passengers on the trip")
	assert.Equal(t, []uuid.UUID{f.driver}, m.calls[0].excludeDrivers)
	assert.Equal(t, []uuid.UUID{oldVehicle}, m.calls[0].excludeVehicles)
	assert.Equal(t, []uuid.UUID{f.driver, busyDriver}, m.calls[1].excludeDrivers)

	trip := f.trips.trips[f.trip.ID]
	assert.Equal(t, newDriver, *trip.DriverID)
	assert.Equal(t, newVehicle, *trip.VehicleID)
	assert.Equal(t, domain.TripInProgress, trip.Status)

	evts := eventsOfType(f.outbox.events, "trip.driver_reassigned")
	require.Len(t, evts, 1)
	p := evts[0].Payload
	assert.Equal(t, f.trip.ID.String(), p["tripInstanceId"])
	assert.Equal(t, f.driver.String(), p["oldDriverId"])
	assert.Equal(t, newDriver.String(), p["newDriverId"])
	assert.Equal(t, newVehicle.String(), p["newVehicleId"])
	assert.Equal(t, "GPS_TIMEOUT", p["reason"])
	assert.ElementsMatch(t, []string{onBoard.UserID.String(), waiting.UserID.String()}, p["passengerIds"])
	assert.Len(t, p["bookingIds"], 2)

	// The same event again is now stale.
	out, err = f.gpsUseCase(m).Execute(context.Background(), f.gpsInput())
	require.NoError(t, err)
	assert.Equal(t, GPSTimeoutIgnored, out)
}

func TestGPSTimeout_InProgressWithoutReplacementRaisesEmergency(t *testing.T) {
	f, _ := gpsFixture(domain.TripInProgress)
	b := f.addBooking(f.stopA, f.stop, 1, domain.BookingOnBoard)
	m := &fakeMatching{} // nobody available

	out, err := f.gpsUseCase(m).Execute(context.Background(), f.gpsInput())
	require.NoError(t, err)
	assert.Equal(t, GPSTimeoutEmergency, out)

	assert.Equal(t, domain.TripInProgress, f.trips.trips[f.trip.ID].Status, "never cancel with passengers on board")
	assert.Equal(t, domain.BookingOnBoard, f.bookings.find(b.ID).Status)
	assert.Empty(t, eventsOfType(f.outbox.events, "booking.emergency_cancelled"))

	evts := eventsOfType(f.outbox.events, "trip.emergency_no_driver")
	require.Len(t, evts, 1)
	p := evts[0].Payload
	assert.Equal(t, f.driver.String(), p["driverId"])
	assert.Equal(t, map[string]interface{}{"lat": -0.18, "lng": -78.48}, p["lastKnownLocation"])
	assert.Equal(t, []string{b.UserID.String()}, p["passengerIds"])
	assert.Equal(t, []string{b.ID.String()}, p["bookingIds"])

	// A repeated timeout does not raise a second alert.
	out, err = f.gpsUseCase(m).Execute(context.Background(), f.gpsInput())
	require.NoError(t, err)
	assert.Equal(t, GPSTimeoutEmergency, out)
	assert.Len(t, eventsOfType(f.outbox.events, "trip.emergency_no_driver"), 1)
}

func TestGPSTimeout_LockedWithoutReplacementCancelsWithFullRefund(t *testing.T) {
	f, _ := gpsFixture(domain.TripLocked)
	b1 := f.addBooking(f.stopA, f.stop, 1, domain.BookingAssigned)
	b2 := f.addBooking(f.stopB, f.stop, 2, domain.BookingPaid)
	m := &fakeMatching{}

	out, err := f.gpsUseCase(m).Execute(context.Background(), f.gpsInput())
	require.NoError(t, err)
	assert.Equal(t, GPSTimeoutCancelled, out)

	assert.Equal(t, domain.TripCancelled, f.trips.trips[f.trip.ID].Status)
	assert.Equal(t, domain.BookingCancelledSystem, f.bookings.find(b1.ID).Status)
	assert.Equal(t, domain.BookingCancelledSystem, f.bookings.find(b2.ID).Status)

	evts := eventsOfType(f.outbox.events, "booking.emergency_cancelled")
	require.Len(t, evts, 2)
	assert.Equal(t, "1.5", evts[0].Payload["refundAmount"])
	assert.Equal(t, "DRIVER_UNAVAILABLE", evts[0].Payload["reason"])
	assert.Empty(t, eventsOfType(f.outbox.events, "trip.emergency_no_driver"))
}
