package usecase

import (
	"context"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"go.uber.org/zap"

	"github.com/ruky-app/location-service/internal/domain"
	"github.com/ruky-app/location-service/internal/testutil"
	locws "github.com/ruky-app/location-service/internal/websocket"
)

func newGatedPingUC(repo *testutil.FakeDriverLocationRepo, gate bool) (*PingUseCase, chan *domain.LocationPing) {
	pings := make(chan *domain.LocationPing, 10)
	hub := locws.NewHub()
	go hub.Run()
	return NewPingUseCase(zap.NewNop(), repo, hub, nil, pings, 100, 200, 30*time.Second, gate), pings
}

func quitoPing(driverID uuid.UUID) PingInput {
	return PingInput{DriverID: driverID, Lat: -0.1807, Lng: -78.4678, Accuracy: 10}
}

func TestPing_UnavailableDriverIsNotIndexed(t *testing.T) {
	repo := testutil.NewFakeDriverLocationRepo()
	uc, pings := newGatedPingUC(repo, true)
	driverID := uuid.New()

	res, err := uc.Execute(context.Background(), quitoPing(driverID))

	require.NoError(t, err)
	assert.False(t, res.Indexed)
	assert.Equal(t, PingReasonDriverNotAvailable, res.Reason)
	assert.NotContains(t, repo.Geo, driverID, "must not re-add an offline driver to drivers:online")
	assert.NotContains(t, repo.Status, driverID)
	assert.NotContains(t, repo.LastSeen, driverID)
	assert.Len(t, pings, 0, "idle offline ping is dropped")
}

func TestPing_UnavailableDriverOnTripIsTrackedButNotIndexed(t *testing.T) {
	repo := testutil.NewFakeDriverLocationRepo()
	uc, pings := newGatedPingUC(repo, true)
	driverID, tripID := uuid.New(), uuid.New()

	in := quitoPing(driverID)
	in.TripInstanceID = &tripID
	res, err := uc.Execute(context.Background(), in)

	require.NoError(t, err)
	assert.False(t, res.Indexed)
	assert.NotContains(t, repo.Geo, driverID)
	assert.NotContains(t, repo.Status, driverID)
	require.Contains(t, repo.LastSeen, driverID, "last-seen feeds the GPS-timeout watcher")
	assert.Equal(t, tripID, *repo.LastSeen[driverID].TripInstanceID)
	assert.Len(t, pings, 1, "trip trace is still persisted")
}

func TestPing_AvailableDriverIsIndexedWithCategory(t *testing.T) {
	repo := testutil.NewFakeDriverLocationRepo()
	uc, pings := newGatedPingUC(repo, true)
	driverID, categoryID := uuid.New(), uuid.New()
	repo.Available[driverID] = true

	in := quitoPing(driverID)
	in.CategoryID = &categoryID
	in.VehiclePlate = "PBA-1234"
	res, err := uc.Execute(context.Background(), in)

	require.NoError(t, err)
	assert.True(t, res.Indexed)
	assert.Empty(t, res.Reason)
	assert.Contains(t, repo.Geo, driverID)
	require.Contains(t, repo.Status, driverID)
	assert.Equal(t, categoryID, *repo.Status[driverID].CategoryID, "category used by the nearby filter")
	assert.Equal(t, "PBA-1234", repo.Status[driverID].VehiclePlate)
	assert.Contains(t, repo.LastSeen, driverID)
	assert.Len(t, pings, 1)
}

func TestPing_GateDisabledIndexesEveryone(t *testing.T) {
	repo := testutil.NewFakeDriverLocationRepo()
	uc, _ := newGatedPingUC(repo, false)
	driverID := uuid.New()

	res, err := uc.Execute(context.Background(), quitoPing(driverID))

	require.NoError(t, err)
	assert.True(t, res.Indexed)
	assert.Contains(t, repo.Geo, driverID)
}

func TestPing_ValidationRunsBeforeGate(t *testing.T) {
	repo := testutil.NewFakeDriverLocationRepo()
	uc, _ := newGatedPingUC(repo, true)
	in := quitoPing(uuid.New())
	in.Accuracy = 500

	_, err := uc.Execute(context.Background(), in)
	assert.ErrorIs(t, err, domain.ErrAccuracyTooLow)
}
