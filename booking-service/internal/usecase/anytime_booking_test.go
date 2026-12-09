package usecase

import (
	"context"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/ruky-app/booking-service/internal/domain"
)

// Fixture route stops by sequence: stopA (1) → stopB (2) → stop (3).

func (f *tripFixture) bookingUC() *CreateBookingUseCase {
	return &CreateBookingUseCase{catalog: f.catalog, tripRepo: f.trips}
}

func TestUnitCanPickUp_NotStartedAcceptsAnyTime(t *testing.T) {
	for _, st := range []domain.TripStatus{domain.TripScheduled, domain.TripOpen, domain.TripLocked} {
		f := newTripFixture(st)
		ok, err := f.bookingUC().unitCanPickUp(context.Background(), f.trip, f.stopB)
		require.NoError(t, err)
		assert.True(t, ok, st)
	}
}

func TestUnitCanPickUp_InProgressUntilItPassesTheStop(t *testing.T) {
	f := newTripFixture(domain.TripInProgress)
	uc := f.bookingUC()
	ctx := context.Background()

	ok, _ := uc.unitCanPickUp(ctx, f.trip, f.stopB)
	assert.True(t, ok, "still at the first stop")

	_ = f.trips.InsertStopEvent(ctx, nil, &domain.TripStopEvent{TripInstanceID: f.trip.ID, StopID: f.stopA, Event: domain.StopEventDeparted})
	ok, _ = uc.unitCanPickUp(ctx, f.trip, f.stopB)
	assert.True(t, ok, "left stop A, heading to B")

	_ = f.trips.InsertStopEvent(ctx, nil, &domain.TripStopEvent{TripInstanceID: f.trip.ID, StopID: f.stopB, Event: domain.StopEventArrived})
	ok, _ = uc.unitCanPickUp(ctx, f.trip, f.stopB)
	assert.True(t, ok, "waiting at stop B")

	_ = f.trips.InsertStopEvent(ctx, nil, &domain.TripStopEvent{TripInstanceID: f.trip.ID, StopID: f.stopB, Event: domain.StopEventDeparted})
	ok, _ = uc.unitCanPickUp(ctx, f.trip, f.stopB)
	assert.False(t, ok, "already left stop B")

	ok, _ = uc.unitCanPickUp(ctx, f.trip, f.stopA)
	assert.False(t, ok, "stop A is behind")
}

func TestUnitCanPickUp_FinishedOrCancelledNever(t *testing.T) {
	for _, st := range []domain.TripStatus{domain.TripCompleted, domain.TripCancelled} {
		f := newTripFixture(st)
		ok, _ := f.bookingUC().unitCanPickUp(context.Background(), f.trip, f.stopB)
		assert.False(t, ok, st)
	}
}
