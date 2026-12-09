package repository

import (
	"context"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/ruky-app/location-service/internal/domain"
)

// ── Location Ping Repository ────────────────────────────────────────

type LocationPingRepository interface {
	// InsertBatch inserts multiple pings using COPY for max throughput.
	InsertBatch(ctx context.Context, pings []*domain.LocationPing) error
}

// ── Geofence Event Repository ───────────────────────────────────────

type GeofenceEventRepository interface {
	// Insert adds a geofence event within the given tx.
	Insert(ctx context.Context, tx pgx.Tx, evt *domain.GeofenceEvent) error
}

// ── Outbox Repository ───────────────────────────────────────────────

type OutboxRepository interface {
	// Insert adds an outbox event within the given tx.
	Insert(ctx context.Context, tx pgx.Tx, evt *domain.OutboxEvent) error

	// ClaimBatch atomically claims a batch of PENDING events.
	ClaimBatch(ctx context.Context, batchSize int, workerID string) ([]*domain.OutboxEvent, error)

	// MarkProcessed marks an event as PROCESSED.
	MarkProcessed(ctx context.Context, id int64) error

	// MarkFailed records a failure and schedules retry or dead letter.
	MarkFailed(ctx context.Context, id int64, attempts int, lastError string, maxAttempts int) error

	// OldestPendingAge returns the age in seconds of the oldest PENDING event.
	OldestPendingAge(ctx context.Context) (float64, error)

	// CleanupProcessed deletes events processed more than 7 days ago.
	CleanupProcessed(ctx context.Context) (int64, error)
}

// ── Driver Location Repository (Redis) ──────────────────────────────

type GeoResult struct {
	DriverID uuid.UUID
	Lng      float64
	Lat      float64
	Distance float64
}

type DriverLocationRepository interface {
	// GeoAdd adds driver position to the geo-index.
	GeoAdd(ctx context.Context, driverID uuid.UUID, lng, lat float64) error

	// SetDriverStatus stores driver status with TTL.
	SetDriverStatus(ctx context.Context, status *domain.DriverStatus) error

	// GetDriverStatus retrieves a driver's current status.
	GetDriverStatus(ctx context.Context, driverID uuid.UUID) (*domain.DriverStatus, error)

	// GeoSearchNearby finds drivers within radius.
	GeoSearchNearby(ctx context.Context, lng, lat, radiusKm float64, limit int) ([]GeoResult, error)

	// GeoRemove removes a driver from the geo-index. It reports whether the
	// driver was present, so concurrent detectors can use it as a claim.
	GeoRemove(ctx context.Context, driverID uuid.UUID) (bool, error)

	// GetOnlineDriverIDs returns all driver IDs in the geo-index.
	GetOnlineDriverIDs(ctx context.Context) ([]uuid.UUID, error)

	// IsAvailable reports whether the driver chose to be online, i.e. the
	// user-service marker driver:availability:{id} exists.
	IsAvailable(ctx context.Context, driverID uuid.UUID) (bool, error)

	// SetLastSeen stores the last accepted ping with a long TTL so the
	// offline detector still knows the driver's trip after driver:status expires.
	SetLastSeen(ctx context.Context, status *domain.DriverStatus) error

	// GetLastSeen returns the last accepted ping, or nil if unknown.
	GetLastSeen(ctx context.Context, driverID uuid.UUID) (*domain.DriverStatus, error)

	// WatchGPSTimeout registers a driver that lost GPS during an active trip,
	// remembering the last ping seen at that moment.
	WatchGPSTimeout(ctx context.Context, driverID uuid.UUID, lastPingAt time.Time) error

	// GPSTimeoutWatchlist returns the watched drivers and their last ping
	// at the time they went offline.
	GPSTimeoutWatchlist(ctx context.Context) (map[uuid.UUID]time.Time, error)

	// UnwatchGPSTimeout removes a driver from the watchlist and reports
	// whether it was present (claim for multi-replica deployments).
	UnwatchGPSTimeout(ctx context.Context, driverID uuid.UUID) (bool, error)
}

// ── Transaction Manager ─────────────────────────────────────────────

type TxManager interface {
	Begin(ctx context.Context) (pgx.Tx, error)
}
