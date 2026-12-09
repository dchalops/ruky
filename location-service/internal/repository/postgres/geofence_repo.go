package postgres

import (
	"context"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/ruky-app/location-service/internal/domain"
	"github.com/ruky-app/location-service/internal/repository"
)

type GeofenceRepo struct {
	pool *pgxpool.Pool
}

func NewGeofenceRepo(pool *pgxpool.Pool) repository.GeofenceEventRepository {
	return &GeofenceRepo{pool: pool}
}

// Insert stores a geofence crossing. location_db keeps the enum
// geofence_event_type ('ENTERED','EXITED') and the time column `ts`;
// lat/lng are not persisted here (the ping trace in location_pings has them).
func (r *GeofenceRepo) Insert(ctx context.Context, tx pgx.Tx, evt *domain.GeofenceEvent) error {
	_, err := tx.Exec(ctx, `
		INSERT INTO geofence_events (driver_id, trip_instance_id, stop_id, event_type, ts)
		VALUES ($1, $2, $3, $4::geofence_event_type, $5)`,
		evt.DriverID, evt.TripInstanceID, evt.StopID, evt.EventType.DBValue(), evt.RecordedAt,
	)
	return err
}
