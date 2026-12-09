package usecase

import (
	"context"
	"time"

	"github.com/google/uuid"
	"github.com/ruky-ec/dispatch-service/internal/client"
	"github.com/ruky-ec/dispatch-service/internal/config"
	"github.com/ruky-ec/dispatch-service/internal/domain"
	"github.com/ruky-ec/dispatch-service/internal/repository"
	"go.uber.org/zap"
)

// scheduledActivationBatch caps how many due requests one tick activates.
const scheduledActivationBatch = 50

// ScheduledActivationUseCase starts dispatch for scheduled rides: every tick it
// moves SCHEDULED requests whose scheduled_at <= now + lead to SEARCHING (CAS on
// status, so concurrent instances never activate the same request twice) and
// runs the normal async dispatch for each one it won.
type ScheduledActivationUseCase interface {
	// Run ticks every interval until ctx is cancelled.
	Run(ctx context.Context, interval time.Duration)
	// ActivateDue performs one tick; returns how many requests were activated.
	ActivateDue(ctx context.Context) (int, error)
	// WithReservations hands taken rides straight to their driver.
	WithReservations(board repository.DriverBoardRepository, offerRepo repository.OfferRepository,
		outboxRepo repository.OutboxRepository, users client.UserClient) ScheduledActivationUseCase
}

type scheduledActivationUseCase struct {
	cfg          *config.Config
	log          *zap.Logger
	requestRepo  repository.RequestRepository
	stateLogRepo repository.StateLogRepository
	txMgr        repository.TxManager
	hub          Broadcaster
	now          func() time.Time
	// dispatch launches the async dispatch loop (overridable in tests).
	dispatch func(requestID uuid.UUID)
	// reservations: drivers who took scheduled rides in advance (optional).
	reservations *reservationDeps
}

func NewScheduledActivationUseCase(
	cfg *config.Config,
	log *zap.Logger,
	requestRepo repository.RequestRepository,
	stateLogRepo repository.StateLogRepository,
	txMgr repository.TxManager,
	hub Broadcaster,
	asyncDispatch AsyncDispatchUseCase,
) ScheduledActivationUseCase {
	uc := &scheduledActivationUseCase{
		cfg:          cfg,
		log:          log,
		requestRepo:  requestRepo,
		stateLogRepo: stateLogRepo,
		txMgr:        txMgr,
		hub:          hub,
		now:          time.Now,
	}
	uc.dispatch = func(id uuid.UUID) { go asyncDispatch.Run(context.Background(), id) }
	return uc
}

func (uc *scheduledActivationUseCase) Run(ctx context.Context, interval time.Duration) {
	uc.log.Info("scheduled ride activation job started",
		zap.Duration("interval", interval),
		zap.Int("leadMinutes", uc.cfg.ScheduledLeadMinutes))

	ticker := time.NewTicker(interval)
	defer ticker.Stop()
	for {
		if _, err := uc.ActivateDue(ctx); err != nil {
			uc.log.Error("scheduled ride activation failed", zap.Error(err))
		}
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
		}
	}
}

func (uc *scheduledActivationUseCase) ActivateDue(ctx context.Context) (int, error) {
	now := uc.now()
	dueBefore := now.Add(time.Duration(uc.cfg.ScheduledLeadMinutes) * time.Minute)

	ids, err := uc.requestRepo.ListDueScheduled(ctx, dueBefore, scheduledActivationBatch)
	if err != nil {
		return 0, err
	}

	activated := 0
	for _, id := range ids {
		ok, err := uc.activate(ctx, id, now)
		if err != nil {
			uc.log.Error("failed to activate scheduled request",
				zap.String("requestId", id.String()), zap.Error(err))
			continue
		}
		if ok {
			activated++
		}
	}
	return activated, nil
}

// activate moves one request SCHEDULED -> SEARCHING and launches dispatch.
// Returns false (no error) when the request was no longer SCHEDULED: cancelled
// by the passenger or activated by another instance.
func (uc *scheduledActivationUseCase) activate(ctx context.Context, id uuid.UUID, now time.Time) (bool, error) {
	// Taken in advance by a driver who can run it now → straight to them.
	if driverID := uc.reservedDriver(ctx, id); driverID != nil {
		ok, err := uc.assignReserved(ctx, id, *driverID, now)
		if err != nil {
			uc.log.Warn("direct assignment failed, searching instead",
				zap.String("requestId", id.String()), zap.Error(err))
		} else if ok {
			return true, nil
		}
	}

	tx, err := uc.txMgr.Begin(ctx)
	if err != nil {
		return false, err
	}
	defer tx.Rollback(ctx)

	won, err := uc.requestRepo.CompareAndSetStatus(ctx, tx, id, domain.StatusScheduled, domain.StatusSearching, nil)
	if err != nil {
		return false, err
	}
	if !won {
		return false, nil
	}

	fromStatus := string(domain.StatusScheduled)
	if err := uc.stateLogRepo.Insert(ctx, tx, &domain.DispatchStateLog{
		RequestID:   id,
		FromStatus:  &fromStatus,
		ToStatus:    string(domain.StatusSearching),
		TriggeredBy: domain.ActorSystem,
		Metadata: map[string]interface{}{
			"reason":       "scheduled_activation",
			"activated_at": rfc3339(now),
		},
	}); err != nil {
		return false, err
	}

	if err := tx.Commit(ctx); err != nil {
		return false, err
	}

	uc.hub.Broadcast(id.String(), wsMessage(domain.WSSearchStarted, id, domain.StatusSearching, nil))
	uc.dispatch(id)

	uc.log.Info("scheduled request activated, dispatch started", zap.String("requestId", id.String()))
	return true, nil
}
