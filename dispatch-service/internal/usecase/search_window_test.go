package usecase

import (
	"context"
	"sync"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/ruky-ec/dispatch-service/internal/client"
	"github.com/ruky-ec/dispatch-service/internal/domain"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"go.uber.org/zap"
)

// recordingLocation returns no drivers and records the radius of each search.
type recordingLocation struct {
	mu    sync.Mutex
	radii []float64
}

func (l *recordingLocation) GetNearbyDrivers(_ context.Context, _, _, radiusKm float64, _ int, _ *uuid.UUID) ([]client.NearbyDriver, error) {
	l.mu.Lock()
	defer l.mu.Unlock()
	l.radii = append(l.radii, radiusKm)
	return nil, nil
}

func TestSearchRadiusGrowsWithTime(t *testing.T) {
	cfg := testConfig()
	cfg.MaxSearchRadiusKm = 5
	assert.Equal(t, 5.0, searchRadiusKm(cfg, 10*time.Second))
	assert.Equal(t, 10.0, searchRadiusKm(cfg, 30*time.Second))
	assert.Equal(t, 15.0, searchRadiusKm(cfg, 2*time.Minute))
	assert.Equal(t, 15.0, maxSearchRadiusKm(cfg))
}

func TestSearch_KeepsLookingForTheConfiguredWindowThenCancels(t *testing.T) {
	cfg := scheduledConfig()
	cfg.MaxSearchRadiusKm = 5
	cfg.DispatchRetryDelaySec = 30
	req := newRequest(domain.StatusSearching, nil)
	requests := newFakeRequestRepo(req)
	outbox := &fakeOutboxRepo{}
	loc := &recordingLocation{}

	uc := NewAsyncDispatchUseCase(cfg, zap.NewNop(), requests, newFakeOfferRepo(), &fakeStateLogRepo{},
		outbox, fakeTxMgr{}, loc, &fakeHub{}).(*asyncDispatchUseCase)
	clock := schedNow
	uc.now = func() time.Time { return clock }
	uc.sleep = func(d time.Duration) { clock = clock.Add(d) }
	UseSettings(client.FixedSettings{Window: 4 * time.Minute}, uc) // admin parameter

	uc.Run(context.Background(), req.ID)

	got := requests.get(req.ID)
	assert.Equal(t, domain.StatusCancelled, got.Status, "nobody accepted within the window")
	assert.Equal(t, 4*time.Minute, clock.Sub(schedNow), "searched exactly the configured window")
	assert.Equal(t, []float64{5, 10, 15, 15, 15, 15, 15, 15}, loc.radii, "radius 5 → 10 → 15 km")
	require.NotEmpty(t, outbox.events)
	assert.Equal(t, domain.EventCancelled, outbox.events[len(outbox.events)-1].EventType)
	assert.Equal(t, "NO_DRIVERS_AVAILABLE", outbox.events[len(outbox.events)-1].Payload["reason"])
}

func TestResumeSearching_ExpiresOldAndResumesRecent(t *testing.T) {
	cfg := scheduledConfig()
	old := newRequest(domain.StatusSearching, nil)
	old.CreatedAt = time.Now().Add(-time.Hour)
	assert.True(t, SearchStart(cfg, old).Equal(old.CreatedAt))

	at := time.Now().Add(10 * time.Minute)
	sched := newRequest(domain.StatusSearching, nil)
	sched.ScheduledAt = &at
	assert.True(t, SearchStart(cfg, sched).Equal(at.Add(-15*time.Minute)), "scheduled: activation time")
}
