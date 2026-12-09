package handlers

import (
	"encoding/json"
	"io"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/gofiber/fiber/v2"
	"github.com/google/uuid"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"go.uber.org/zap"

	"github.com/ruky-app/location-service/internal/domain"
	"github.com/ruky-app/location-service/internal/testutil"
	"github.com/ruky-app/location-service/internal/usecase"
)

// Two drivers near Plaza Grande (Quito): one ~0.5 km away (category A), one
// ~3 km away (category B).
func nearbyFixture(t *testing.T) (*fiber.App, *testutil.FakeDriverLocationRepo, uuid.UUID, uuid.UUID, uuid.UUID) {
	t.Helper()
	repo := testutil.NewFakeDriverLocationRepo()
	near, far := uuid.New(), uuid.New()
	catA, catB := uuid.New(), uuid.New()

	add := func(id uuid.UUID, lat, lng float64, cat uuid.UUID) {
		c := cat
		repo.Geo[id] = [2]float64{lng, lat}
		repo.Status[id] = &domain.DriverStatus{DriverID: id, Lat: lat, Lng: lng, CategoryID: &c, LastPingAt: time.Now()}
	}
	add(near, -0.2200, -78.5125, catA)
	add(far, -0.1950, -78.5000, catB)

	h := NewLocationHandler(nil, usecase.NewNearbyUseCase(zap.NewNop(), repo))
	app := fiber.New()
	app.Get("/nearby", h.NearbyDrivers)
	return app, repo, near, far, catA
}

func getNearby(t *testing.T, app *fiber.App, query string) (int, []map[string]interface{}) {
	t.Helper()
	resp, err := app.Test(httptest.NewRequest("GET", "/nearby?"+query, nil))
	require.NoError(t, err)
	body, _ := io.ReadAll(resp.Body)
	var out struct {
		Drivers []map[string]interface{} `json:"drivers"`
	}
	_ = json.Unmarshal(body, &out)
	return resp.StatusCode, out.Drivers
}

func TestNearby_RadiusAliasIsHonored(t *testing.T) {
	for _, key := range []string{"radiusKm", "radius_km"} {
		t.Run(key, func(t *testing.T) {
			app, repo, near, _, _ := nearbyFixture(t)
			code, drivers := getNearby(t, app, "lat=-0.2201&lng=-78.5123&"+key+"=1")
			require.Equal(t, 200, code)
			assert.Equal(t, 1.0, repo.SearchRadiusKm)
			require.Len(t, drivers, 1)
			assert.Equal(t, near.String(), drivers[0]["driverId"])
		})
	}
}

func TestNearby_CategoryAliasIsHonored(t *testing.T) {
	for _, key := range []string{"categoryId", "category_id"} {
		t.Run(key, func(t *testing.T) {
			app, _, near, _, catA := nearbyFixture(t)
			code, drivers := getNearby(t, app, "lat=-0.2201&lng=-78.5123&radius_km=10&"+key+"="+catA.String())
			require.Equal(t, 200, code)
			require.Len(t, drivers, 1)
			assert.Equal(t, near.String(), drivers[0]["driverId"])
		})
	}
}

func TestNearby_DefaultsReturnBoth(t *testing.T) {
	app, repo, _, _, _ := nearbyFixture(t)
	code, drivers := getNearby(t, app, "lat=-0.2201&lng=-78.5123")
	require.Equal(t, 200, code)
	assert.Equal(t, 5.0, repo.SearchRadiusKm)
	assert.Len(t, drivers, 2)
}

func TestNearby_CategoryFilterOverfetches(t *testing.T) {
	app, repo, _, _, catA := nearbyFixture(t)
	_, _ = getNearby(t, app, "lat=-0.2201&lng=-78.5123&limit=2&categoryId="+catA.String())
	assert.Equal(t, 10, repo.SearchCount)
}

func TestNearby_InvalidCategory(t *testing.T) {
	app, _, _, _, _ := nearbyFixture(t)
	code, _ := getNearby(t, app, "lat=-0.2201&lng=-78.5123&category_id=bad")
	assert.Equal(t, 400, code)
}
