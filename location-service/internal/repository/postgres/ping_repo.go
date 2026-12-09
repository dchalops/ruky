package postgres

import (
	"context"
	"math"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/ruky-app/location-service/internal/domain"
	"github.com/ruky-app/location-service/internal/repository"
)

type PingRepo struct {
	pool *pgxpool.Pool
}

func NewPingRepo(pool *pgxpool.Pool) repository.LocationPingRepository {
	return &PingRepo{pool: pool}
}

// InsertBatch writes pings with COPY. Column layout follows location_db
// (database/location-service/001_initial_schema.sql): time column `ts`,
// heading SMALLINT (0-359), speed/accuracy NUMERIC(6,2).
func (r *PingRepo) InsertBatch(ctx context.Context, pings []*domain.LocationPing) error {
	columns := []string{
		"driver_id", "trip_instance_id", "lat", "lng",
		"heading", "speed", "accuracy", "ts",
	}

	rows := make([][]interface{}, len(pings))
	for i, p := range pings {
		rows[i] = []interface{}{
			p.DriverID, p.TripInstanceID, p.Lat, p.Lng,
			headingDegrees(p.Heading), clampNumeric62(p.Speed), clampNumeric62(p.Accuracy), p.RecordedAt,
		}
	}

	_, err := r.pool.CopyFrom(
		ctx,
		pgx.Identifier{"location_pings"},
		columns,
		pgx.CopyFromRows(rows),
	)
	return err
}

// headingDegrees normalizes a heading to an integer in [0, 360).
func headingDegrees(h float64) int16 {
	if math.IsNaN(h) || math.IsInf(h, 0) {
		return 0
	}
	d := math.Mod(math.Round(h), 360)
	if d < 0 {
		d += 360
	}
	return int16(d)
}

// clampNumeric62 keeps a value inside NUMERIC(6,2) bounds (|x| < 10000).
func clampNumeric62(v float64) float64 {
	if math.IsNaN(v) || math.IsInf(v, 0) || v < 0 {
		return 0
	}
	if v > 9999.99 {
		return 9999.99
	}
	return math.Round(v*100) / 100
}
