package usecase

import (
	"context"
	"time"

	"github.com/google/uuid"
	"github.com/ruky-ec/dispatch-service/internal/domain"
	"github.com/ruky-ec/dispatch-service/internal/repository"
	"go.uber.org/zap"
)

type respondOfferUseCase struct {
	log          *zap.Logger
	requestRepo  repository.RequestRepository
	offerRepo    repository.OfferRepository
	stateLogRepo repository.StateLogRepository
	outboxRepo   repository.OutboxRepository
	txMgr        repository.TxManager
	hub          Broadcaster
	now          func() time.Time
}

func NewRespondOfferUseCase(
	log *zap.Logger,
	requestRepo repository.RequestRepository,
	offerRepo repository.OfferRepository,
	stateLogRepo repository.StateLogRepository,
	outboxRepo repository.OutboxRepository,
	txMgr repository.TxManager,
	hub Broadcaster,
) RespondOfferUseCase {
	return &respondOfferUseCase{
		log:          log,
		requestRepo:  requestRepo,
		offerRepo:    offerRepo,
		stateLogRepo: stateLogRepo,
		outboxRepo:   outboxRepo,
		txMgr:        txMgr,
		hub:          hub,
		now:          time.Now,
	}
}

func (uc *respondOfferUseCase) Execute(ctx context.Context, offerID, driverID uuid.UUID, accepted bool) error {
	// 1. Get offer
	offer, err := uc.offerRepo.GetByID(ctx, offerID)
	if err != nil {
		uc.log.Error("failed to get offer", zap.Error(err))
		return domain.ErrInternal
	}
	if offer == nil {
		return domain.ErrOfferNotFound
	}

	// 2. Verify it belongs to this driver
	if offer.DriverID != driverID {
		return domain.ErrForbidden
	}

	// 3. Verify still open
	if offer.Status != domain.OfferStatusPending {
		if offer.Status == domain.OfferStatusAccepted && accepted {
			// Idempotent retry of a successful accept.
			return nil
		}
		if offer.Status == domain.OfferStatusExpired {
			return domain.ErrOfferExpired
		}
		return domain.ErrInvalidStatus
	}
	if uc.now().After(offer.ExpiresAt) {
		return domain.ErrOfferExpired
	}

	if !accepted {
		return uc.reject(ctx, offer)
	}
	return uc.accept(ctx, offer)
}

func (uc *respondOfferUseCase) reject(ctx context.Context, offer *domain.DispatchOffer) error {
	tx, err := uc.txMgr.Begin(ctx)
	if err != nil {
		return domain.ErrInternal
	}
	defer tx.Rollback(ctx)

	reason := domain.OfferReasonDriverRejected
	ok, err := uc.offerRepo.RespondIfPending(ctx, tx, offer.ID, domain.OfferStatusRejected, &reason)
	if err != nil {
		uc.log.Error("failed to reject offer", zap.Error(err))
		return domain.ErrInternal
	}
	if !ok {
		return domain.ErrOfferExpired
	}
	if err := tx.Commit(ctx); err != nil {
		return domain.ErrInternal
	}

	uc.log.Info("offer rejected",
		zap.String("offerId", offer.ID.String()),
		zap.String("driverId", offer.DriverID.String()))
	return nil
}

// accept assigns the driver atomically: the request row is locked, must still be
// SEARCHING, and the offer must still be PENDING. The async dispatch loop only
// observes the ACCEPTED offer and stops.
func (uc *respondOfferUseCase) accept(ctx context.Context, offer *domain.DispatchOffer) error {
	// A driver can only run one private trip at a time.
	if active, err := uc.requestRepo.GetActiveByDriver(ctx, offer.DriverID); err != nil {
		uc.log.Error("failed to check driver active trip", zap.Error(err))
		return domain.ErrInternal
	} else if active != nil && active.ID != offer.RequestID {
		return domain.ErrDriverBusy
	}

	tx, err := uc.txMgr.Begin(ctx)
	if err != nil {
		return domain.ErrInternal
	}
	defer tx.Rollback(ctx)

	request, err := uc.requestRepo.GetByIDForUpdate(ctx, tx, offer.RequestID)
	if err != nil {
		uc.log.Error("failed to lock request", zap.Error(err))
		return domain.ErrInternal
	}
	if request == nil {
		return domain.ErrRequestNotFound
	}
	if request.Status != domain.StatusSearching {
		// Request was cancelled or taken meanwhile: close the offer.
		reason := domain.OfferReasonRequestClosed
		_, _ = uc.offerRepo.RespondIfPending(ctx, tx, offer.ID, domain.OfferStatusExpired, &reason)
		_ = tx.Commit(ctx)
		return domain.ErrRequestNotAvailable
	}

	ok, err := uc.offerRepo.RespondIfPending(ctx, tx, offer.ID, domain.OfferStatusAccepted, nil)
	if err != nil {
		uc.log.Error("failed to accept offer", zap.Error(err))
		return domain.ErrInternal
	}
	if !ok {
		return domain.ErrOfferExpired
	}

	now := uc.now()
	driverID := offer.DriverID
	if err := uc.requestRepo.UpdateStatus(ctx, tx, request.ID, domain.StatusAssigned, map[string]interface{}{
		"assigned_driver_id": driverID,
		"assigned_at":        now,
	}); err != nil {
		uc.log.Error("failed to assign driver", zap.Error(err))
		return domain.ErrInternal
	}

	fromStatus := string(domain.StatusSearching)
	if err := uc.stateLogRepo.Insert(ctx, tx, &domain.DispatchStateLog{
		RequestID:   request.ID,
		FromStatus:  &fromStatus,
		ToStatus:    string(domain.StatusAssigned),
		TriggeredBy: domain.ActorDriver,
		ActorID:     &driverID,
		Metadata: map[string]interface{}{
			"driver_id": driverID.String(),
			"offer_id":  offer.ID.String(),
		},
	}); err != nil {
		uc.log.Error("failed to insert assign state log", zap.Error(err))
		return domain.ErrInternal
	}

	etaSeconds := offer.PickupETASeconds
	if etaSeconds <= 0 {
		etaSeconds = request.PickupETASecs
	}

	if err := uc.outboxRepo.Insert(ctx, tx, &domain.OutboxEvent{
		AggregateType: domain.AggregateDispatchRequest,
		AggregateID:   request.ID,
		EventType:     domain.EventDriverAssigned,
		Payload: map[string]interface{}{
			"request_id":         request.ID.String(),
			"passenger_id":       request.PassengerID.String(),
			"driver_id":          driverID.String(),
			"offer_id":           offer.ID.String(),
			"pickup_eta_seconds": etaSeconds,
			"eta_minutes":        (etaSeconds + 59) / 60,
			"fare":               money(request.Fare),
			"currency":           request.Currency,
			"assigned_at":        rfc3339(now),
		},
	}); err != nil {
		uc.log.Error("failed to insert assign outbox event", zap.Error(err))
		return domain.ErrInternal
	}

	if err := tx.Commit(ctx); err != nil {
		return domain.ErrInternal
	}

	uc.hub.Broadcast(request.ID.String(), wsMessage(domain.WSDriverAccepted, request.ID, domain.StatusAssigned, map[string]interface{}{
		"driver_id":          driverID.String(),
		"offer_id":           offer.ID.String(),
		"pickup_eta_seconds": etaSeconds,
	}))

	uc.log.Info("offer accepted, driver assigned",
		zap.String("offerId", offer.ID.String()),
		zap.String("requestId", request.ID.String()),
		zap.String("driverId", driverID.String()),
	)
	return nil
}
