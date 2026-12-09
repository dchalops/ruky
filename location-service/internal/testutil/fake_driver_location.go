// Package testutil holds in-memory fakes for unit tests.
package testutil

import (
	"context"
	"sort"
	"sync"
	"time"

	"github.com/google/uuid"
	"github.com/ruky-app/location-service/internal/domain"
	"github.com/ruky-app/location-service/internal/geo"
	"github.com/ruky-app/location-service/internal/repository"
)

// FakeDriverLocationRepo is an in-memory repository.DriverLocationRepository.
type FakeDriverLocationRepo struct {
	mu        sync.Mutex
	Geo       map[uuid.UUID][2]float64 // driverID → {lng, lat}
	Status    map[uuid.UUID]*domain.DriverStatus
	LastSeen  map[uuid.UUID]*domain.DriverStatus
	Available map[uuid.UUID]bool
	Watch     map[uuid.UUID]time.Time

	// Last GeoSearchNearby arguments (radius / count actually used).
	SearchRadiusKm float64
	SearchCount    int
}

var _ repository.DriverLocationRepository = (*FakeDriverLocationRepo)(nil)

func NewFakeDriverLocationRepo() *FakeDriverLocationRepo {
	return &FakeDriverLocationRepo{
		Geo:       map[uuid.UUID][2]float64{},
		Status:    map[uuid.UUID]*domain.DriverStatus{},
		LastSeen:  map[uuid.UUID]*domain.DriverStatus{},
		Available: map[uuid.UUID]bool{},
		Watch:     map[uuid.UUID]time.Time{},
	}
}

func (f *FakeDriverLocationRepo) GeoAdd(_ context.Context, id uuid.UUID, lng, lat float64) error {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.Geo[id] = [2]float64{lng, lat}
	return nil
}

func (f *FakeDriverLocationRepo) SetDriverStatus(_ context.Context, s *domain.DriverStatus) error {
	f.mu.Lock()
	defer f.mu.Unlock()
	cp := *s
	f.Status[s.DriverID] = &cp
	return nil
}

func (f *FakeDriverLocationRepo) GetDriverStatus(_ context.Context, id uuid.UUID) (*domain.DriverStatus, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	return f.Status[id], nil
}

func (f *FakeDriverLocationRepo) GeoSearchNearby(_ context.Context, lng, lat, radiusKm float64, limit int) ([]repository.GeoResult, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.SearchRadiusKm, f.SearchCount = radiusKm, limit
	var out []repository.GeoResult
	for id, p := range f.Geo {
		d := geo.HaversineDistance(lat, lng, p[1], p[0])
		if d <= radiusKm {
			out = append(out, repository.GeoResult{DriverID: id, Lng: p[0], Lat: p[1], Distance: d})
		}
	}
	sort.Slice(out, func(i, j int) bool { return out[i].Distance < out[j].Distance })
	if limit > 0 && len(out) > limit {
		out = out[:limit]
	}
	return out, nil
}

func (f *FakeDriverLocationRepo) GeoRemove(_ context.Context, id uuid.UUID) (bool, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	_, ok := f.Geo[id]
	delete(f.Geo, id)
	return ok, nil
}

func (f *FakeDriverLocationRepo) GetOnlineDriverIDs(_ context.Context) ([]uuid.UUID, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	ids := make([]uuid.UUID, 0, len(f.Geo))
	for id := range f.Geo {
		ids = append(ids, id)
	}
	return ids, nil
}

func (f *FakeDriverLocationRepo) IsAvailable(_ context.Context, id uuid.UUID) (bool, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	return f.Available[id], nil
}

func (f *FakeDriverLocationRepo) SetLastSeen(_ context.Context, s *domain.DriverStatus) error {
	f.mu.Lock()
	defer f.mu.Unlock()
	cp := *s
	f.LastSeen[s.DriverID] = &cp
	return nil
}

func (f *FakeDriverLocationRepo) GetLastSeen(_ context.Context, id uuid.UUID) (*domain.DriverStatus, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	return f.LastSeen[id], nil
}

func (f *FakeDriverLocationRepo) WatchGPSTimeout(_ context.Context, id uuid.UUID, lastPingAt time.Time) error {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.Watch[id] = lastPingAt
	return nil
}

func (f *FakeDriverLocationRepo) GPSTimeoutWatchlist(_ context.Context) (map[uuid.UUID]time.Time, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	out := make(map[uuid.UUID]time.Time, len(f.Watch))
	for id, at := range f.Watch {
		out[id] = at
	}
	return out, nil
}

func (f *FakeDriverLocationRepo) UnwatchGPSTimeout(_ context.Context, id uuid.UUID) (bool, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	_, ok := f.Watch[id]
	delete(f.Watch, id)
	return ok, nil
}
