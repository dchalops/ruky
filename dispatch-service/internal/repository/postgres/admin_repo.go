package postgres

import (
	"context"
	"fmt"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/ruky-ec/dispatch-service/internal/domain"
	"github.com/ruky-ec/dispatch-service/internal/repository"
)

// AdminRepo serves read-only back-office queries.
type AdminRepo struct {
	pool *pgxpool.Pool
	req  *RequestRepo
}

func NewAdminRepo(pool *pgxpool.Pool) repository.AdminRepository {
	return &AdminRepo{pool: pool, req: &RequestRepo{pool: pool}}
}

func (r *AdminRepo) ListRequests(ctx context.Context, f repository.RequestListFilter) ([]*domain.DispatchRequest, int, error) {
	return r.req.List(ctx, f)
}

func (r *AdminRepo) Metrics(ctx context.Context, since time.Time) (*domain.DispatchMetrics, error) {
	m := &domain.DispatchMetrics{Since: since}

	if err := r.pool.QueryRow(ctx, `
		SELECT COUNT(*) FROM dispatch_requests
		WHERE status IN ('ASSIGNED','DRIVER_ARRIVED','ON_TRIP')`).Scan(&m.ActiveTrips); err != nil {
		return nil, fmt.Errorf("active trips: %w", err)
	}

	var accepted, answered int
	if err := r.pool.QueryRow(ctx, `
		SELECT
			COALESCE(AVG(pickup_eta_seconds) FILTER (WHERE status = 'ACCEPTED'), 0)::float8,
			COUNT(*) FILTER (WHERE status = 'ACCEPTED'),
			COUNT(*) FILTER (WHERE status IN ('ACCEPTED','REJECTED','EXPIRED'))
		FROM dispatch_offers
		WHERE offered_at >= $1`, since).Scan(&m.AvgPickupETASeconds, &accepted, &answered); err != nil {
		return nil, fmt.Errorf("offer metrics: %w", err)
	}
	if answered > 0 {
		m.AcceptanceRate = float64(accepted) / float64(answered)
	}

	var cancelled, terminal int
	if err := r.pool.QueryRow(ctx, `
		SELECT
			COUNT(*) FILTER (WHERE status = 'CANCELLED'),
			COUNT(*)
		FROM dispatch_requests
		WHERE status IN ('COMPLETED','CANCELLED')
		  AND COALESCE(completed_at, cancelled_at, updated_at) >= $1`, since).Scan(&cancelled, &terminal); err != nil {
		return nil, fmt.Errorf("request metrics: %w", err)
	}
	if terminal > 0 {
		m.CancellationRate = float64(cancelled) / float64(terminal)
	}

	return m, nil
}
