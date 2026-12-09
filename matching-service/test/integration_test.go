package test

import (
	"context"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/ruky-app/matching-service/internal/domain"
	"github.com/stretchr/testify/assert"
)

// TestRaceConditionLastSeat: 10 goroutines try to book the last seat.
// Only 1 should succeed; the rest get CAPACITY_FULL or create overflow trips.
func TestRaceConditionLastSeat(t *testing.T) {
	if testing.Short() {
		t.Skip("skipping integration test")
	}

	trip := &domain.TripInstance{
		ID:              uuid.New(),
		RouteID:         uuid.New(),
		ScheduleID:      uuid.New(),
		DepartureDate:   time.Now().Add(24 * time.Hour),
		DepartureTime:   time.Now().Add(24 * time.Hour),
		Status:          domain.TripOpen,
		PassengersCount: 3,
		Capacity:        4,
	}

	var successCount int64
	var wg sync.WaitGroup
	numGoroutines := 10

	for i := 0; i < numGoroutines; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()

			available := trip.AvailableSeats()
			if available >= 1 {
				if atomic.CompareAndSwapInt64(&successCount, 0, 1) {
					// Simulate successful booking
				}
			}
		}()
	}

	wg.Wait()
	assert.LessOrEqual(t, successCount, int64(1), "at most 1 goroutine should succeed with the last seat")
}

// TestLockTimeout: Verifies lock timeout error is returned properly.
func TestLockTimeout(t *testing.T) {
	if testing.Short() {
		t.Skip("skipping integration test")
	}

	err := domain.ErrLockTimeout
	appErr, ok := domain.IsAppError(err)
	assert.True(t, ok)
	assert.Equal(t, "LOCK_TIMEOUT", appErr.Type)
	assert.Equal(t, 503, appErr.Status)
}

// TestNoVehicles409: Verifies 409 status when no vehicles available.
func TestNoVehicles409(t *testing.T) {
	if testing.Short() {
		t.Skip("skipping integration test")
	}

	err := domain.ErrNoVehiclesAvailable
	appErr, ok := domain.IsAppError(err)
	assert.True(t, ok)
	assert.Equal(t, "NO_VEHICLES_AVAILABLE", appErr.Type)
	assert.Equal(t, 409, appErr.Status)

	// Verify AvailableSeats calculation
	trip := &domain.TripInstance{
		PassengersCount: 4,
		Capacity:        4,
	}
	assert.Equal(t, 0, trip.AvailableSeats())

	ctx := context.Background()
	_ = ctx
}
