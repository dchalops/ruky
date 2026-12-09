package redis

import (
	"context"
	"encoding/json"
	"fmt"
	"time"

	"github.com/google/uuid"
	goredis "github.com/redis/go-redis/v9"
	"github.com/ruky-app/location-service/internal/domain"
	"github.com/ruky-app/location-service/internal/repository"
)

// Redis keys. drivers:online, driver:status:{id} and driver:availability:{id}
// are shared with user-service (src/modules/drivers/availability.service.ts).
const (
	driversOnlineKey         = "drivers:online"
	driverStatusPrefix       = "driver:status:"
	driverAvailabilityPrefix = "driver:availability:" // owned by user-service
	driverLastSeenPrefix     = "driver:last_seen:"
	gpsTimeoutWatchKey       = "drivers:gps_timeout_watch"

	// lastSeenTTL bounds how long the last ping is remembered after the
	// driver stops pinging (must exceed the GPS-timeout threshold).
	lastSeenTTL = 2 * time.Hour
)

type DriverLocationRepo struct {
	rdb       *goredis.Client
	statusTTL time.Duration
}

func NewDriverLocationRepo(rdb *goredis.Client, statusTTL time.Duration) repository.DriverLocationRepository {
	return &DriverLocationRepo{rdb: rdb, statusTTL: statusTTL}
}

// Compile-time interface check.
var _ repository.DriverLocationRepository = (*DriverLocationRepo)(nil)

func (r *DriverLocationRepo) GeoAdd(ctx context.Context, driverID uuid.UUID, lng, lat float64) error {
	return r.rdb.GeoAdd(ctx, driversOnlineKey, &goredis.GeoLocation{
		Name:      driverID.String(),
		Longitude: lng,
		Latitude:  lat,
	}).Err()
}

func (r *DriverLocationRepo) SetDriverStatus(ctx context.Context, status *domain.DriverStatus) error {
	data, err := json.Marshal(status)
	if err != nil {
		return err
	}
	key := driverStatusPrefix + status.DriverID.String()
	return r.rdb.Set(ctx, key, data, r.statusTTL).Err()
}

func (r *DriverLocationRepo) GetDriverStatus(ctx context.Context, driverID uuid.UUID) (*domain.DriverStatus, error) {
	key := driverStatusPrefix + driverID.String()
	data, err := r.rdb.Get(ctx, key).Bytes()
	if err != nil {
		if err == goredis.Nil {
			return nil, nil
		}
		return nil, err
	}

	var status domain.DriverStatus
	if err := json.Unmarshal(data, &status); err != nil {
		return nil, err
	}
	return &status, nil
}

func (r *DriverLocationRepo) GeoSearchNearby(ctx context.Context, lng, lat, radiusKm float64, limit int) ([]repository.GeoResult, error) {
	results, err := r.rdb.GeoSearch(ctx, driversOnlineKey, &goredis.GeoSearchQuery{
		Longitude:  lng,
		Latitude:   lat,
		Radius:     radiusKm,
		RadiusUnit: "km",
		Sort:       "ASC",
		Count:      limit,
	}).Result()
	if err != nil {
		return nil, err
	}

	if len(results) == 0 {
		return nil, nil
	}

	// GeoSearch only returns names, we need positions+distances via GeoSearchLocation
	locations, err := r.rdb.GeoSearchLocation(ctx, driversOnlineKey, &goredis.GeoSearchLocationQuery{
		GeoSearchQuery: goredis.GeoSearchQuery{
			Longitude:  lng,
			Latitude:   lat,
			Radius:     radiusKm,
			RadiusUnit: "km",
			Sort:       "ASC",
			Count:      limit,
		},
		WithCoord: true,
		WithDist:  true,
	}).Result()
	if err != nil {
		return nil, fmt.Errorf("geo search location: %w", err)
	}

	geoResults := make([]repository.GeoResult, 0, len(locations))
	for _, loc := range locations {
		driverID, err := uuid.Parse(loc.Name)
		if err != nil {
			continue
		}
		geoResults = append(geoResults, repository.GeoResult{
			DriverID: driverID,
			Lng:      loc.Longitude,
			Lat:      loc.Latitude,
			Distance: loc.Dist,
		})
	}
	return geoResults, nil
}

func (r *DriverLocationRepo) GeoRemove(ctx context.Context, driverID uuid.UUID) (bool, error) {
	n, err := r.rdb.ZRem(ctx, driversOnlineKey, driverID.String()).Result()
	return n > 0, err
}

func (r *DriverLocationRepo) IsAvailable(ctx context.Context, driverID uuid.UUID) (bool, error) {
	n, err := r.rdb.Exists(ctx, driverAvailabilityPrefix+driverID.String()).Result()
	return n > 0, err
}

func (r *DriverLocationRepo) SetLastSeen(ctx context.Context, status *domain.DriverStatus) error {
	data, err := json.Marshal(status)
	if err != nil {
		return err
	}
	return r.rdb.Set(ctx, driverLastSeenPrefix+status.DriverID.String(), data, lastSeenTTL).Err()
}

func (r *DriverLocationRepo) GetLastSeen(ctx context.Context, driverID uuid.UUID) (*domain.DriverStatus, error) {
	data, err := r.rdb.Get(ctx, driverLastSeenPrefix+driverID.String()).Bytes()
	if err != nil {
		if err == goredis.Nil {
			return nil, nil
		}
		return nil, err
	}
	var status domain.DriverStatus
	if err := json.Unmarshal(data, &status); err != nil {
		return nil, err
	}
	return &status, nil
}

// The watchlist is a hash driverId -> last ping (RFC3339Nano) when the driver went offline.
func (r *DriverLocationRepo) WatchGPSTimeout(ctx context.Context, driverID uuid.UUID, lastPingAt time.Time) error {
	return r.rdb.HSet(ctx, gpsTimeoutWatchKey, driverID.String(), lastPingAt.UTC().Format(time.RFC3339Nano)).Err()
}

func (r *DriverLocationRepo) GPSTimeoutWatchlist(ctx context.Context) (map[uuid.UUID]time.Time, error) {
	entries, err := r.rdb.HGetAll(ctx, gpsTimeoutWatchKey).Result()
	if err != nil {
		return nil, err
	}
	out := make(map[uuid.UUID]time.Time, len(entries))
	for k, v := range entries {
		id, err := uuid.Parse(k)
		if err != nil {
			continue
		}
		at, _ := time.Parse(time.RFC3339Nano, v)
		out[id] = at
	}
	return out, nil
}

func (r *DriverLocationRepo) UnwatchGPSTimeout(ctx context.Context, driverID uuid.UUID) (bool, error) {
	n, err := r.rdb.HDel(ctx, gpsTimeoutWatchKey, driverID.String()).Result()
	return n > 0, err
}

func (r *DriverLocationRepo) GetOnlineDriverIDs(ctx context.Context) ([]uuid.UUID, error) {
	members, err := r.rdb.ZRange(ctx, driversOnlineKey, 0, -1).Result()
	if err != nil {
		return nil, err
	}

	ids := make([]uuid.UUID, 0, len(members))
	for _, m := range members {
		id, err := uuid.Parse(m)
		if err != nil {
			continue
		}
		ids = append(ids, id)
	}
	return ids, nil
}
