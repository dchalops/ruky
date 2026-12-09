package usecase

import (
	"net/http"
	"context"
	"time"

	"github.com/google/uuid"
	"github.com/ruky-ec/dispatch-service/internal/client"
	"github.com/ruky-ec/dispatch-service/internal/config"
	"github.com/ruky-ec/dispatch-service/internal/domain"
	"github.com/ruky-ec/dispatch-service/internal/repository"
	"go.uber.org/zap"
)

// ═════════════════════════════════════════════════════════════════════
// Driver board — what an online driver sees in the app:
//   - pending offers of on-demand rides (polled; push is optional),
//   - scheduled rides nobody took yet, which they can take ("reservar")
//     until DISPATCH_SCHEDULED_LEAD_MINUTES before pickup,
//   - the scheduled rides they took, and their private ride under way.
// A taken scheduled ride is assigned straight to its driver when it is
// activated (ScheduledActivationUseCase); if the driver is busy or no longer
// allowed to work, the normal search runs instead.
// ═════════════════════════════════════════════════════════════════════

// reservationWindow: a driver cannot take two scheduled rides whose pickups
// are closer than this.
const reservationWindow = 90 * time.Minute

type DriverBoardUseCase interface {
	PendingOffers(ctx context.Context, driverID uuid.UUID) ([]*domain.DriverOffer, error)
	AvailableScheduled(ctx context.Context, driverID uuid.UUID) ([]*domain.DispatchRequest, error)
	MyScheduled(ctx context.Context, driverID uuid.UUID) ([]*domain.DispatchRequest, error)
	ActiveTrip(ctx context.Context, driverID uuid.UUID) (*domain.DispatchRequest, error)
	Reserve(ctx context.Context, driverID, requestID uuid.UUID) (*domain.DispatchRequest, error)
	Release(ctx context.Context, driverID, requestID uuid.UUID) error
}

type driverBoardUseCase struct {
	cfg         *config.Config
	log         *zap.Logger
	requestRepo repository.RequestRepository
	board       repository.DriverBoardRepository
	outboxRepo  repository.OutboxRepository
	txMgr       repository.TxManager
	users       client.UserClient
	picoPlaca   client.PicoPlacaChecker // optional (WithPicoPlaca)
	now         func() time.Time
}

// scheduledRideSpan: a scheduled ride without a known duration is checked
// against pico y placa for this long after pickup.
const scheduledRideSpan = time.Hour

// WithPicoPlaca makes Reserve refuse scheduled rides that fall in the
// driver's pico y placa hours (Quito).
func WithPicoPlaca(uc DriverBoardUseCase, p client.PicoPlacaChecker) DriverBoardUseCase {
	if b, ok := uc.(*driverBoardUseCase); ok {
		b.picoPlaca = p
	}
	return uc
}

func NewDriverBoardUseCase(
	cfg *config.Config,
	log *zap.Logger,
	requestRepo repository.RequestRepository,
	board repository.DriverBoardRepository,
	outboxRepo repository.OutboxRepository,
	txMgr repository.TxManager,
	users client.UserClient,
) DriverBoardUseCase {
	return &driverBoardUseCase{
		cfg: cfg, log: log, requestRepo: requestRepo, board: board,
		outboxRepo: outboxRepo, txMgr: txMgr, users: users, now: time.Now,
	}
}

func (uc *driverBoardUseCase) lead() time.Duration {
	return time.Duration(uc.cfg.ScheduledLeadMinutes) * time.Minute
}

func (uc *driverBoardUseCase) PendingOffers(ctx context.Context, driverID uuid.UUID) ([]*domain.DriverOffer, error) {
	offers, err := uc.board.ListPendingOffersForDriver(ctx, driverID, uc.now())
	if err != nil {
		uc.log.Error("list driver offers failed", zap.Error(err))
		return nil, domain.ErrInternal
	}
	return offers, nil
}

func (uc *driverBoardUseCase) AvailableScheduled(ctx context.Context, _ uuid.UUID) ([]*domain.DispatchRequest, error) {
	rides, err := uc.board.ListAvailableScheduled(ctx, uc.now().Add(uc.lead()), 50)
	if err != nil {
		uc.log.Error("list available scheduled failed", zap.Error(err))
		return nil, domain.ErrInternal
	}
	return rides, nil
}

func (uc *driverBoardUseCase) MyScheduled(ctx context.Context, driverID uuid.UUID) ([]*domain.DispatchRequest, error) {
	rides, err := uc.board.ListReservedByDriver(ctx, driverID)
	if err != nil {
		uc.log.Error("list reserved scheduled failed", zap.Error(err))
		return nil, domain.ErrInternal
	}
	return rides, nil
}

func (uc *driverBoardUseCase) ActiveTrip(ctx context.Context, driverID uuid.UUID) (*domain.DispatchRequest, error) {
	req, err := uc.requestRepo.GetActiveByDriver(ctx, driverID)
	if err != nil {
		uc.log.Error("get driver active trip failed", zap.Error(err))
		return nil, domain.ErrInternal
	}
	return req, nil
}

// Reserve: the driver takes a scheduled ride in advance.
func (uc *driverBoardUseCase) Reserve(ctx context.Context, driverID, requestID uuid.UUID) (*domain.DispatchRequest, error) {
	access, err := uc.users.DriverAccess(ctx, driverID)
	if err != nil {
		uc.log.Error("driver access check failed", zap.Error(err))
		return nil, domain.ErrInternal
	}
	if !access.Allowed {
		return nil, domain.NewAppError(domain.ErrDriverNotEligible.Type, domain.ErrDriverNotEligible.Title,
			domain.ErrDriverNotEligible.Status, access.Message)
	}

	tx, err := uc.txMgr.Begin(ctx)
	if err != nil {
		return nil, domain.ErrInternal
	}
	defer tx.Rollback(ctx)

	req, err := uc.requestRepo.GetByIDForUpdate(ctx, tx, requestID)
	if err != nil {
		uc.log.Error("lock scheduled request failed", zap.Error(err))
		return nil, domain.ErrInternal
	}
	if req == nil {
		return nil, domain.ErrRequestNotFound
	}
	if req.Status != domain.StatusScheduled || req.ScheduledAt == nil {
		return nil, domain.ErrScheduledNotAvailable
	}
	now := uc.now()
	if !req.ScheduledAt.After(now.Add(uc.lead())) {
		return nil, domain.ErrScheduledTooLate
	}
	if uc.picoPlaca != nil {
		span := scheduledRideSpan
		if req.DurationSeconds > 0 {
			span = time.Duration(req.DurationSeconds) * time.Second
		}
		// Fails open: a catalog outage never blocks drivers.
		if pp, err := uc.picoPlaca.Check(ctx, driverID, *req.ScheduledAt, req.ScheduledAt.Add(span)); err != nil {
			uc.log.Warn("pico y placa check failed", zap.String("driverId", driverID.String()), zap.Error(err))
		} else if pp != nil && pp.Restricted {
			detail := "Tu vehículo tiene pico y placa a la hora de esta carrera."
			if pp.Message != nil && *pp.Message != "" {
				detail = *pp.Message
			}
			return nil, domain.NewAppError("PICO_Y_PLACA", "Pico y placa", http.StatusForbidden, detail)
		}
	}
	if busy, err := uc.board.HasReservationNear(ctx, driverID, requestID, *req.ScheduledAt, reservationWindow); err != nil {
		uc.log.Error("reservation conflict check failed", zap.Error(err))
		return nil, domain.ErrInternal
	} else if busy {
		return nil, domain.ErrScheduledConflict
	}

	ok, err := uc.board.Reserve(ctx, tx, requestID, driverID, now)
	if err != nil {
		uc.log.Error("reserve scheduled ride failed", zap.Error(err))
		return nil, domain.ErrInternal
	}
	if !ok {
		if holder, _ := uc.board.GetReservation(ctx, requestID); holder != nil && *holder == driverID {
			return req, nil // idempotent retry
		}
		return nil, domain.ErrScheduledNotAvailable
	}
	if err := uc.outboxRepo.Insert(ctx, tx, &domain.OutboxEvent{
		AggregateType: domain.AggregateDispatchRequest,
		AggregateID:   req.ID,
		EventType:     domain.EventScheduledReserved,
		Payload: map[string]interface{}{
			"request_id":     req.ID.String(),
			"passenger_id":   req.PassengerID.String(),
			"driver_id":      driverID.String(),
			"scheduled_at":   rfc3339(*req.ScheduledAt),
			"pickup_address": req.OriginAddress,
		},
	}); err != nil {
		uc.log.Error("insert reserved outbox failed", zap.Error(err))
		return nil, domain.ErrInternal
	}
	if err := tx.Commit(ctx); err != nil {
		return nil, domain.ErrInternal
	}
	uc.log.Info("scheduled ride taken by driver",
		zap.String("requestId", req.ID.String()), zap.String("driverId", driverID.String()))
	return req, nil
}

// Release: the driver gives a taken scheduled ride back (until the lead time).
func (uc *driverBoardUseCase) Release(ctx context.Context, driverID, requestID uuid.UUID) error {
	tx, err := uc.txMgr.Begin(ctx)
	if err != nil {
		return domain.ErrInternal
	}
	defer tx.Rollback(ctx)

	req, err := uc.requestRepo.GetByIDForUpdate(ctx, tx, requestID)
	if err != nil {
		return domain.ErrInternal
	}
	if req == nil {
		return domain.ErrRequestNotFound
	}
	if req.Status != domain.StatusScheduled || req.ScheduledAt == nil {
		return domain.ErrInvalidStatus
	}
	if !req.ScheduledAt.After(uc.now().Add(uc.lead())) {
		return domain.ErrScheduledTooLate
	}
	ok, err := uc.board.ReleaseReservation(ctx, tx, requestID, driverID)
	if err != nil {
		return domain.ErrInternal
	}
	if !ok {
		return domain.ErrNotReservedByDriver
	}
	if err := uc.outboxRepo.Insert(ctx, tx, &domain.OutboxEvent{
		AggregateType: domain.AggregateDispatchRequest,
		AggregateID:   req.ID,
		EventType:     domain.EventScheduledReleased,
		Payload: map[string]interface{}{
			"request_id":   req.ID.String(),
			"passenger_id": req.PassengerID.String(),
			"driver_id":    driverID.String(),
			"scheduled_at": rfc3339(*req.ScheduledAt),
		},
	}); err != nil {
		return domain.ErrInternal
	}
	return tx.Commit(ctx)
}
