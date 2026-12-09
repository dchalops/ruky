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
)

// Extra fake methods used by the payment saga use cases.

func (m *memTripRepo) SetCompletedAt(context.Context, pgx.Tx, uuid.UUID, time.Time) error { return nil }

func (m *memTripRepo) DecrementPassengers(_ context.Context, _ pgx.Tx, id uuid.UUID, seats int) error {
	if t := m.trips[id]; t != nil {
		t.PassengersCount -= seats
	}
	return nil
}

func (m *memTripRepo) ReleaseBookingSeats(context.Context, pgx.Tx, uuid.UUID) error { return nil }

func (m *memBookingRepo) InsertCancellation(context.Context, pgx.Tx, *domain.Cancellation) error {
	return nil
}

func (m *memBookingRepo) FindPendingPaymentBefore(_ context.Context, before time.Time, _ int) ([]*domain.Booking, error) {
	var out []*domain.Booking
	for _, b := range m.bookings {
		if b.Status == domain.BookingPendingPayment && b.CreatedAt.Before(before) {
			cp := *b
			out = append(out, &cp)
		}
	}
	return out, nil
}

func eventsOfType(events []*domain.OutboxEvent, eventType string) []*domain.OutboxEvent {
	var out []*domain.OutboxEvent
	for _, e := range events {
		if e.EventType == eventType {
			out = append(out, e)
		}
	}
	return out
}

func TestCompleteTrip_EmitsBookingCompletedPerBoardedBooking(t *testing.T) {
	f := newTripFixture(domain.TripInProgress)
	onBoard := f.addBooking(f.stopA, f.stop, 2, domain.BookingOnBoard)
	paymentID := uuid.New()
	onBoard.PaymentID = &paymentID
	f.addBooking(f.stopB, f.stop, 1, domain.BookingDriverArrived) // not boarded: no event

	uc := NewCompleteTripUseCase(zap.NewNop(), f.bookings, f.trips, f.outbox, fakeTxManager{})
	_, err := uc.Execute(context.Background(), CompleteTripInput{TripInstanceID: f.trip.ID, DriverID: f.driver})
	require.NoError(t, err)

	completed := eventsOfType(f.outbox.events, "booking.completed")
	require.Len(t, completed, 1)
	p := completed[0].Payload
	assert.Equal(t, onBoard.ID.String(), p["bookingId"])
	assert.Equal(t, onBoard.UserID.String(), p["userId"])
	assert.Equal(t, f.driver.String(), p["driverId"])
	assert.Equal(t, f.trip.RouteID.String(), p["routeId"])
	assert.Equal(t, paymentID.String(), p["transactionId"])
	assert.Equal(t, "1.5", p["lockedFare"])
	assert.Equal(t, "USD", p["currency"])
	assert.Len(t, eventsOfType(f.outbox.events, "trip.completed"), 1)
}

func TestExpirePendingPayments_CancelsOnlyExpiredBookings(t *testing.T) {
	f := newTripFixture(domain.TripOpen)
	expired := f.addBooking(f.stopA, f.stop, 1, domain.BookingPendingPayment)
	expired.CreatedAt = time.Now().Add(-15 * time.Minute)
	fresh := f.addBooking(f.stopA, f.stop, 1, domain.BookingPendingPayment)
	fresh.CreatedAt = time.Now()

	uc := NewExpirePendingPaymentsUseCase(zap.NewNop(), f.bookings, f.trips, f.outbox, fakeTxManager{}, 10*time.Minute)
	n, err := uc.Execute(context.Background())
	require.NoError(t, err)
	assert.Equal(t, 1, n)
	assert.Equal(t, domain.BookingCancelledSystem, f.bookings.find(expired.ID).Status)
	assert.Equal(t, domain.BookingPendingPayment, f.bookings.find(fresh.ID).Status)
	assert.Equal(t, 2, f.trips.trips[f.trip.ID].PassengersCount) // seats released

	cancelled := eventsOfType(f.outbox.events, "booking.cancelled")
	require.Len(t, cancelled, 1)
	assert.Equal(t, expired.ID.String(), cancelled[0].Payload["bookingId"])
	assert.Equal(t, "", cancelled[0].Payload["transactionId"])
	assert.Equal(t, "1.5", cancelled[0].Payload["refundAmount"])
	assert.Equal(t, ReasonPaymentTimeout, cancelled[0].Payload["reason"])

	// Second sweep is a no-op.
	n, err = uc.Execute(context.Background())
	require.NoError(t, err)
	assert.Equal(t, 0, n)
}
