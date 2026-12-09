package usecase

import (
	"context"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/ruky-ec/dispatch-service/internal/config"
	"github.com/ruky-ec/dispatch-service/internal/domain"
	"github.com/ruky-ec/dispatch-service/internal/repository"
	"github.com/shopspring/decimal"
	"go.uber.org/zap"
)

type cancelRequestUseCase struct {
	cfg          *config.Config
	log          *zap.Logger
	requestRepo  repository.RequestRepository
	offerRepo    repository.OfferRepository
	stateLogRepo repository.StateLogRepository
	outboxRepo   repository.OutboxRepository
	txMgr        repository.TxManager
	hub          Broadcaster
}

func NewCancelRequestUseCase(
	cfg *config.Config,
	log *zap.Logger,
	requestRepo repository.RequestRepository,
	offerRepo repository.OfferRepository,
	stateLogRepo repository.StateLogRepository,
	outboxRepo repository.OutboxRepository,
	txMgr repository.TxManager,
	hub Broadcaster,
) CancelRequestUseCase {
	return &cancelRequestUseCase{
		cfg:          cfg,
		log:          log,
		requestRepo:  requestRepo,
		offerRepo:    offerRepo,
		stateLogRepo: stateLogRepo,
		outboxRepo:   outboxRepo,
		txMgr:        txMgr,
		hub:          hub,
	}
}

// Execute cancels a request on behalf of the passenger.
//
// Fees: SCHEDULED -> 0 (any time before activation); SEARCHING -> 0;
// ASSIGNED -> CancelFeePercent of the fare.
// DRIVER_ARRIVED / ON_TRIP cannot be cancelled by the passenger.
func (uc *cancelRequestUseCase) Execute(ctx context.Context, requestID, userID uuid.UUID, reason string) (*CancelResult, error) {
	reason = strings.TrimSpace(reason)
	if reason == "" {
		reason = "user_requested"
	}

	tx, err := uc.txMgr.Begin(ctx)
	if err != nil {
		return nil, domain.ErrInternal
	}
	defer tx.Rollback(ctx)

	// 1. Lock request
	request, err := uc.requestRepo.GetByIDForUpdate(ctx, tx, requestID)
	if err != nil {
		uc.log.Error("failed to get request", zap.Error(err))
		return nil, domain.ErrInternal
	}
	if request == nil {
		return nil, domain.ErrRequestNotFound
	}

	// Verify ownership
	if request.PassengerID != userID {
		return nil, domain.ErrForbidden
	}

	var cancellationFee decimal.Decimal
	switch request.Status {
	case domain.StatusScheduled, domain.StatusSearching:
		// No driver committed yet: free cancellation.
		cancellationFee = decimal.Zero

	case domain.StatusAssigned:
		// Driver already committed and driving to pickup.
		// TODO: waive the fee when the driver is still far (real-time pickup ETA).
		cancellationFee = request.Fare.Mul(decimal.NewFromFloat(uc.cfg.CancelFeePercent)).Round(2)

	case domain.StatusDriverArrived, domain.StatusOnTrip:
		return nil, domain.ErrCancellationNotAllowed

	default:
		return nil, domain.ErrInvalidStatus
	}

	if !request.Status.CanTransitionTo(domain.StatusCancelled) {
		return nil, domain.ErrInvalidStatus
	}

	// 2. Cancel
	now := time.Now()
	fields := map[string]interface{}{
		"cancel_reason":    reason,
		"cancelled_by":     domain.ActorClient,
		"cancellation_fee": cancellationFee,
		"cancelled_at":     now,
	}
	if err := uc.requestRepo.UpdateStatus(ctx, tx, requestID, domain.StatusCancelled, fields); err != nil {
		uc.log.Error("failed to cancel request", zap.Error(err))
		return nil, domain.ErrInternal
	}

	// State log
	fromStatus := string(request.Status)
	if err := uc.stateLogRepo.Insert(ctx, tx, &domain.DispatchStateLog{
		RequestID:   requestID,
		FromStatus:  &fromStatus,
		ToStatus:    string(domain.StatusCancelled),
		TriggeredBy: domain.ActorClient,
		ActorID:     &userID,
		Metadata: map[string]interface{}{
			"reason":           reason,
			"cancellation_fee": money(cancellationFee),
		},
	}); err != nil {
		uc.log.Error("failed to insert cancel state log", zap.Error(err))
		return nil, domain.ErrInternal
	}

	// Outbox event
	if err := uc.outboxRepo.Insert(ctx, tx, &domain.OutboxEvent{
		AggregateType: domain.AggregateDispatchRequest,
		AggregateID:   requestID,
		EventType:     domain.EventCancelled,
		Payload: map[string]interface{}{
			"request_id":       requestID.String(),
			"passenger_id":     userID.String(),
			"driver_id":        uuidPtrString(request.DriverID),
			"reason":           reason,
			"cancelled_by":     domain.ActorClient,
			"previous_status":  string(request.Status),
			"cancellation_fee": money(cancellationFee),
			"currency":         request.Currency,
			"no_show":          false,
			"cancelled_at":     rfc3339(now),
		},
	}); err != nil {
		uc.log.Error("failed to insert cancel outbox event", zap.Error(err))
		return nil, domain.ErrInternal
	}

	if err := tx.Commit(ctx); err != nil {
		return nil, domain.ErrInternal
	}

	// Expire any pending offers (the dispatch loop stops on its next check)
	if err := uc.offerRepo.ExpirePendingOffers(ctx, requestID); err != nil {
		uc.log.Warn("failed to expire pending offers", zap.Error(err))
	}

	// Broadcast WS event
	uc.hub.Broadcast(requestID.String(), wsMessage(domain.WSCancelled, requestID, domain.StatusCancelled, map[string]interface{}{
		"reason":           reason,
		"cancelled_by":     domain.ActorClient,
		"cancellation_fee": moneyFloat(cancellationFee),
		"currency":         request.Currency,
	}))

	uc.log.Info("request cancelled",
		zap.String("requestId", requestID.String()),
		zap.String("reason", reason),
		zap.String("fee", cancellationFee.String()),
	)

	return &CancelResult{
		RequestID:       requestID.String(),
		Status:          string(domain.StatusCancelled),
		CancellationFee: moneyFloat(cancellationFee),
		Currency:        request.Currency,
		Reason:          reason,
	}, nil
}
