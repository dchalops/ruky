package usecase

import (
	"context"
	"fmt"
	"time"

	"github.com/ruky-app/booking-service/internal/domain"
	"github.com/ruky-app/booking-service/internal/repository"
	"go.uber.org/zap"
)

// ═════════════════════════════════════════════════════════════════════
// "A unit is needed": schedules with passengers waiting without unit are
// announced to every eligible driver (push via notification-service) so one
// takes the route before the application deadline. A waiting pool is
// announced once, and again only when it gained passengers and the last
// notice is older than renotifyAfter.
// ═════════════════════════════════════════════════════════════════════

// DriverDirectory lists the drivers who can take a route.
type DriverDirectory interface {
	ListEligibleDriverIDs(ctx context.Context) ([]string, error)
}

type UnitNeededNotifier struct {
	log           *zap.Logger
	tripRepo      repository.TripRepository
	outboxRepo    repository.OutboxRepository
	txMgr         repository.TxManager
	routes        RouteReader
	drivers       DriverDirectory
	defaultMin    int
	checkBefore   time.Duration
	renotifyAfter time.Duration
	now           func() time.Time
}

func NewUnitNeededNotifier(
	log *zap.Logger,
	tripRepo repository.TripRepository,
	outboxRepo repository.OutboxRepository,
	txMgr repository.TxManager,
	routes RouteReader,
	drivers DriverDirectory,
	defaultMin int,
	checkBefore, renotifyAfter time.Duration,
) *UnitNeededNotifier {
	return &UnitNeededNotifier{
		log: log, tripRepo: tripRepo, outboxRepo: outboxRepo, txMgr: txMgr, routes: routes,
		drivers: drivers, defaultMin: defaultMin, checkBefore: checkBefore,
		renotifyAfter: renotifyAfter, now: time.Now,
	}
}

// Run sweeps every interval until ctx is cancelled (first pass right away).
func (n *UnitNeededNotifier) Run(ctx context.Context, interval time.Duration) {
	ticker := time.NewTicker(interval)
	defer ticker.Stop()
	for {
		if count, err := n.Execute(ctx); err != nil {
			n.log.Error("unit-needed sweep failed", zap.Error(err))
		} else if count > 0 {
			n.log.Info("drivers notified: units needed", zap.Int("schedules", count))
		}
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
		}
	}
}

// Execute announces the pending waiting pools; returns how many were announced.
func (n *UnitNeededNotifier) Execute(ctx context.Context) (int, error) {
	now := n.now()
	pools, err := n.tripRepo.ListPendingNeedingUnitNotice(ctx, now.Add(n.checkBefore), now.Add(-n.renotifyAfter), 50)
	if err != nil {
		return 0, fmt.Errorf("list waiting pools: %w", err)
	}
	if len(pools) == 0 {
		return 0, nil
	}
	driverIDs, err := n.drivers.ListEligibleDriverIDs(ctx)
	if err != nil {
		return 0, fmt.Errorf("list drivers: %w", err)
	}

	announced := 0
	for _, pool := range pools {
		minimum := n.defaultMin
		routeName := ""
		if route, err := n.routes.GetRoute(ctx, pool.RouteID); err == nil && route != nil {
			if route.MinPassengers != nil && *route.MinPassengers > 0 {
				minimum = *route.MinPassengers
			}
			routeName = route.Name
			if route.ShortName != nil && *route.ShortName != "" {
				routeName = *route.ShortName + " " + route.Name
			}
		}
		deadline := pool.DepartureDateTime().Add(-n.checkBefore)
		if err := n.announce(ctx, pool, routeName, minimum, deadline, driverIDs); err != nil {
			n.log.Warn("unit-needed notice failed", zap.String("tripId", pool.ID.String()), zap.Error(err))
			continue
		}
		announced++
	}
	return announced, nil
}

func (n *UnitNeededNotifier) announce(
	ctx context.Context, pool *domain.TripInstance, routeName string, minimum int, deadline time.Time, driverIDs []string,
) error {
	tx, err := n.txMgr.Begin(ctx)
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx) //nolint:errcheck
	if len(driverIDs) > 0 {
		if err := n.outboxRepo.Insert(ctx, tx, &domain.OutboxEvent{
			AggregateType: "trip_instance",
			AggregateID:   pool.ID,
			EventType:     "trip.unit_needed",
			Payload: map[string]interface{}{
				"tripInstanceId":      pool.ID.String(),
				"routeId":             pool.RouteID.String(),
				"scheduleId":          pool.ScheduleID.String(),
				"routeName":           routeName,
				"departureDate":       pool.DepartureDate.Format("2006-01-02"),
				"departureTime":       pool.DepartureTime.Format("15:04"),
				"waitingPassengers":   pool.PassengersCount,
				"minPassengers":       minimum,
				"applicationDeadline": deadline.Format(time.RFC3339),
				"driverIds":           driverIDs,
			},
			Status: domain.OutboxPending,
		}); err != nil {
			return fmt.Errorf("insert outbox: %w", err)
		}
	}
	if err := n.tripRepo.MarkUnitRequestNotified(ctx, tx, pool.ID, pool.PassengersCount, n.now()); err != nil {
		return fmt.Errorf("mark notified: %w", err)
	}
	return tx.Commit(ctx)
}
