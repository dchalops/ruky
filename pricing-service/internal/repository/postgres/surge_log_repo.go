package postgres

import (
	"context"

	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/ruky-app/pricing-service/internal/domain"
	"github.com/ruky-app/pricing-service/internal/repository"
)

type SurgeLogRepo struct {
	pool *pgxpool.Pool
}

func NewSurgeLogRepo(pool *pgxpool.Pool) repository.SurgeCacheLogRepository {
	return &SurgeLogRepo{pool: pool}
}

func (r *SurgeLogRepo) Insert(ctx context.Context, log *domain.SurgeCacheLog) error {
	_, err := r.pool.Exec(ctx, `
		INSERT INTO surge_cache_log (id, zone_id, multiplier, demand_level, supply_level, computed_at)
		VALUES ($1,$2,$3,$4,$5,NOW())`,
		log.ID, log.ZoneID, log.Multiplier, log.DemandLevel, log.SupplyLevel,
	)
	return err
}
