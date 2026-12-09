package postgres

import (
	"context"
	"encoding/json"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/ruky-ec/dispatch-service/internal/domain"
	"github.com/ruky-ec/dispatch-service/internal/repository"
)

type StateLogRepo struct {
	pool *pgxpool.Pool
}

func NewStateLogRepo(pool *pgxpool.Pool) repository.StateLogRepository {
	return &StateLogRepo{pool: pool}
}

func (r *StateLogRepo) Insert(ctx context.Context, tx pgx.Tx, log *domain.DispatchStateLog) error {
	var metadata []byte
	if log.Metadata != nil {
		metadata, _ = json.Marshal(log.Metadata)
	}

	_, err := tx.Exec(ctx, `
		INSERT INTO dispatch_state_log (
			request_id, from_status, to_status, triggered_by, actor_id, metadata
		) VALUES ($1, $2, $3, $4, $5, $6)`,
		log.RequestID, log.FromStatus, log.ToStatus, log.TriggeredBy, log.ActorID, metadata,
	)
	return err
}
