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

func (m *memTripRepo) FindDueDepartureNotice(_ context.Context, now time.Time, window time.Duration, _ int) ([]*domain.TripInstance, error) {
	var out []*domain.TripInstance
	for _, t := range m.trips {
		if t.DriverID == nil || m.departureNotified[t.ID] {
			continue
		}
		switch t.Status {
		case domain.TripScheduled, domain.TripOpen, domain.TripLocked, domain.TripInProgress:
			dep := t.DepartureDateTime()
			if !dep.After(now) && dep.After(now.Add(-window)) {
				out = append(out, t)
			}
		}
	}
	return out, nil
}

func (m *memTripRepo) MarkDepartureNotified(_ context.Context, _ pgx.Tx, id uuid.UUID, _ time.Time) (bool, error) {
	if m.departureNotified == nil {
		m.departureNotified = map[uuid.UUID]bool{}
	}
	if m.departureNotified[id] {
		return false, nil
	}
	m.departureNotified[id] = true
	return true, nil
}

func TestNotifyDepartures_TellsConfirmedPassengersHowLongTheDriverWaits(t *testing.T) {
	f := newTripFixture(domain.TripLocked)
	paid := f.addBooking(f.stopA, f.stop, 1, domain.BookingAssigned)
	f.addBooking(f.stopA, f.stop, 1, domain.BookingPendingPayment)

	uc := f.minPassengersUseCase(1).WithDepartureWait(func(context.Context) int { return 7 })
	dep := f.trip.DepartureDateTime()

	// One minute before departure: nothing yet.
	uc.now = func() time.Time { return dep.Add(-time.Minute) }
	n, err := uc.NotifyDepartures(context.Background())
	require.NoError(t, err)
	assert.Equal(t, 0, n)

	// At departure: the paid passenger only.
	uc.now = func() time.Time { return dep.Add(30 * time.Second) }
	n, err = uc.NotifyDepartures(context.Background())
	require.NoError(t, err)
	assert.Equal(t, 1, n)
	events := outboxOfType(f, "trip.departure_wait")
	require.Len(t, events, 1)
	assert.Equal(t, paid.UserID.String(), events[0].Payload["userId"])
	assert.Equal(t, 7, events[0].Payload["waitMinutes"])
	assert.Equal(t, "07:30", events[0].Payload["departureTime"])

	// Once per trip.
	n, _ = uc.NotifyDepartures(context.Background())
	assert.Equal(t, 0, n)
	assert.Len(t, outboxOfType(f, "trip.departure_wait"), 1)
}

func TestNotifyDepartures_DefaultsToFiveMinutesAndSkipsOldDepartures(t *testing.T) {
	f := newTripFixture(domain.TripOpen)
	f.addBooking(f.stopA, f.stop, 1, domain.BookingPaid)
	uc := f.minPassengersUseCase(1)
	dep := f.trip.DepartureDateTime()

	uc.now = func() time.Time { return dep.Add(time.Hour) } // service was down too long
	n, _ := uc.NotifyDepartures(context.Background())
	assert.Equal(t, 0, n)

	uc.now = func() time.Time { return dep }
	_, _ = uc.NotifyDepartures(context.Background())
	events := outboxOfType(f, "trip.departure_wait")
	require.Len(t, events, 1)
	assert.Equal(t, 5, events[0].Payload["waitMinutes"])
}
