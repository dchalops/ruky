package worker

import (
	"context"
	"sync"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"go.uber.org/zap"

	"github.com/ruky-app/location-service/internal/domain"
	"github.com/ruky-app/location-service/internal/testutil"
)

type captureEmitter struct {
	mu     sync.Mutex
	events []*domain.OutboxEvent
}

func (c *captureEmitter) Emit(_ context.Context, evt *domain.OutboxEvent) error {
	c.mu.Lock()
	defer c.mu.Unlock()
	c.events = append(c.events, evt)
	return nil
}

func (c *captureEmitter) ofType(t string) []*domain.OutboxEvent {
	var out []*domain.OutboxEvent
	for _, e := range c.events {
		if e.EventType == t {
			out = append(out, e)
		}
	}
	return out
}

func newDetector(repo *testutil.FakeDriverLocationRepo, em *captureEmitter, now *time.Time) *OfflineDetector {
	d := NewOfflineDetector(zap.NewNop(), repo, em, 10*time.Second, 30*time.Second, 60*time.Second)
	d.now = func() time.Time { return *now }
	return d
}

// Driver in the geo-index whose driver:status expired (absent in the fake).
func expiredDriver(repo *testutil.FakeDriverLocationRepo, last *domain.DriverStatus) uuid.UUID {
	id := uuid.New()
	repo.Geo[id] = [2]float64{-78.5, -0.2}
	if last != nil {
		last.DriverID = id
		repo.LastSeen[id] = last
	}
	return id
}

func TestDetector_WentOfflineWithTripContext(t *testing.T) {
	repo := testutil.NewFakeDriverLocationRepo()
	em := &captureEmitter{}
	now := time.Now()
	trip := uuid.New()
	req := uuid.New().String()
	id := expiredDriver(repo, &domain.DriverStatus{
		TripInstanceID: &trip, DispatchRequestID: req, Lat: -0.2, Lng: -78.5,
		LastPingAt: now.Add(-35 * time.Second),
	})

	newDetector(repo, em, &now).Check(context.Background())

	evts := em.ofType(EventDriverWentOffline)
	require.Len(t, evts, 1)
	e := evts[0]
	assert.Equal(t, "driver", e.AggregateType)
	assert.Equal(t, id, e.AggregateID)
	assert.Equal(t, id.String(), e.Payload["driverId"], "user-service reads driverId")
	assert.Equal(t, trip.String(), e.Payload["tripInstanceId"])
	assert.Equal(t, req, e.Payload["requestId"])
	assert.NotContains(t, repo.Geo, id, "removed from drivers:online")
	assert.Contains(t, repo.Watch, id, "trip driver is watched for gps_timeout")
	assert.Empty(t, em.ofType(EventDriverGPSTimeout), "no gps_timeout before the threshold")
}

func TestDetector_WentOfflineIdleDriver(t *testing.T) {
	repo := testutil.NewFakeDriverLocationRepo()
	em := &captureEmitter{}
	now := time.Now()
	id := expiredDriver(repo, nil)

	newDetector(repo, em, &now).Check(context.Background())

	evts := em.ofType(EventDriverWentOffline)
	require.Len(t, evts, 1)
	assert.Equal(t, id.String(), evts[0].Payload["driverId"])
	assert.NotContains(t, evts[0].Payload, "tripInstanceId")
	assert.NotContains(t, repo.Watch, id)
}

func TestDetector_LiveDriverUntouched(t *testing.T) {
	repo := testutil.NewFakeDriverLocationRepo()
	em := &captureEmitter{}
	now := time.Now()
	id := uuid.New()
	repo.Geo[id] = [2]float64{-78.5, -0.2}
	repo.Status[id] = &domain.DriverStatus{DriverID: id, LastPingAt: now}

	newDetector(repo, em, &now).Check(context.Background())

	assert.Empty(t, em.events)
	assert.Contains(t, repo.Geo, id)
}

func TestDetector_GPSTimeoutAfterThresholdOnce(t *testing.T) {
	repo := testutil.NewFakeDriverLocationRepo()
	em := &captureEmitter{}
	now := time.Now()
	trip := uuid.New()
	id := expiredDriver(repo, &domain.DriverStatus{
		TripInstanceID: &trip, Lat: -0.2, Lng: -78.5, LastPingAt: now.Add(-35 * time.Second),
	})
	d := newDetector(repo, em, &now)

	d.Check(context.Background()) // went_offline
	now = now.Add(30 * time.Second)
	d.Check(context.Background()) // 65 s silent → gps_timeout
	now = now.Add(10 * time.Second)
	d.Check(context.Background()) // already emitted

	evts := em.ofType(EventDriverGPSTimeout)
	require.Len(t, evts, 1)
	p := evts[0].Payload
	assert.Equal(t, id.String(), p["driverId"])
	assert.Equal(t, trip.String(), p["tripInstanceId"], "booking-service reads tripInstanceId")
	assert.GreaterOrEqual(t, p["secondsWithoutGps"], 60)
	assert.NotContains(t, repo.Watch, id)
	assert.Len(t, em.ofType(EventDriverWentOffline), 1)
}

func TestDetector_GPSRecoveredCancelsTimeout(t *testing.T) {
	repo := testutil.NewFakeDriverLocationRepo()
	em := &captureEmitter{}
	now := time.Now()
	trip := uuid.New()
	id := expiredDriver(repo, &domain.DriverStatus{
		TripInstanceID: &trip, LastPingAt: now.Add(-35 * time.Second),
	})
	d := newDetector(repo, em, &now)
	d.Check(context.Background())

	// A fresh (non-indexed) ping arrives.
	now = now.Add(10 * time.Second)
	repo.LastSeen[id] = &domain.DriverStatus{DriverID: id, TripInstanceID: &trip, LastPingAt: now.Add(-2 * time.Second)}
	d.Check(context.Background())
	now = now.Add(60 * time.Second)
	d.Check(context.Background())

	assert.Empty(t, em.ofType(EventDriverGPSTimeout))
	assert.NotContains(t, repo.Watch, id)
}

// Status removed early (e.g. by user-service) shortly after the last ping:
// the watch must survive until a newer ping or the timeout.
func TestDetector_EarlyExpiryIsNotRecovery(t *testing.T) {
	repo := testutil.NewFakeDriverLocationRepo()
	em := &captureEmitter{}
	now := time.Now()
	trip := uuid.New()
	id := expiredDriver(repo, &domain.DriverStatus{
		TripInstanceID: &trip, LastPingAt: now.Add(-5 * time.Second),
	})
	d := newDetector(repo, em, &now)

	d.Check(context.Background())
	assert.Contains(t, repo.Watch, id)

	now = now.Add(60 * time.Second)
	d.Check(context.Background())
	assert.Len(t, em.ofType(EventDriverGPSTimeout), 1)
}
