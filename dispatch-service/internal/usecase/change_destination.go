package usecase

import (
	"context"
	"sync"
	"time"

	"github.com/google/uuid"
	"github.com/ruky-ec/dispatch-service/internal/client"
	"github.com/ruky-ec/dispatch-service/internal/config"
	"github.com/ruky-ec/dispatch-service/internal/domain"
	"github.com/ruky-ec/dispatch-service/internal/repository"
	"github.com/ruky-ec/dispatch-service/internal/transport/http/dto"
	"github.com/shopspring/decimal"
	"go.uber.org/zap"
)

const destinationChangeTTL = 60 * time.Second

// pendingChange holds a destination change awaiting confirmation.
type pendingChange struct {
	ChangeID    string
	RequestID   uuid.UUID
	PassengerID uuid.UUID
	NewDestLat  float64
	NewDestLng  float64
	NewDestAddr string
	DeltaFare   decimal.Decimal
	NewTotal    decimal.Decimal
	ExpiresAt   time.Time
}

type changeDestinationUseCase struct {
	cfg            *config.Config
	log            *zap.Logger
	requestRepo    repository.RequestRepository
	quoteRepo      repository.QuoteRepository
	stateLogRepo   repository.StateLogRepository
	outboxRepo     repository.OutboxRepository
	txMgr          repository.TxManager
	pricingClient  client.PricingClient
	hub            Broadcaster
	mu             sync.Mutex
	pendingChanges map[string]*pendingChange // in-memory store for pending changes (single instance)
}

func NewChangeDestinationUseCase(
	cfg *config.Config,
	log *zap.Logger,
	requestRepo repository.RequestRepository,
	quoteRepo repository.QuoteRepository,
	stateLogRepo repository.StateLogRepository,
	outboxRepo repository.OutboxRepository,
	txMgr repository.TxManager,
	pricingClient client.PricingClient,
	hub Broadcaster,
) ChangeDestinationUseCase {
	return &changeDestinationUseCase{
		cfg:            cfg,
		log:            log,
		requestRepo:    requestRepo,
		quoteRepo:      quoteRepo,
		stateLogRepo:   stateLogRepo,
		outboxRepo:     outboxRepo,
		txMgr:          txMgr,
		pricingClient:  pricingClient,
		hub:            hub,
		pendingChanges: make(map[string]*pendingChange),
	}
}

func destinationChangeAllowed(s domain.DispatchRequestStatus) bool {
	return s == domain.StatusAssigned || s == domain.StatusDriverArrived || s == domain.StatusOnTrip
}

func (uc *changeDestinationUseCase) Execute(ctx context.Context, requestID, userID uuid.UUID, req *dto.ChangeDestDTO) (*ChangeDestResult, error) {
	// 1. Get request
	request, err := uc.requestRepo.GetByID(ctx, requestID)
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

	// Verify status allows destination change
	if !destinationChangeAllowed(request.Status) {
		return nil, domain.ErrInvalidStatus
	}

	// 2. Re-quote (upfront, from the original pickup, same category) with the new destination
	var categoryID *uuid.UUID
	if quote, qErr := uc.quoteRepo.GetByID(ctx, request.QuoteID); qErr == nil && quote != nil {
		categoryID = quote.CategoryID
	}
	pricingResp, err := uc.pricingClient.GetPrivateQuote(ctx, &client.QuoteRequest{
		OriginLat:  request.OriginLat,
		OriginLng:  request.OriginLng,
		DestLat:    req.NewDestLat,
		DestLng:    req.NewDestLng,
		CategoryID: categoryID,
		DateTime:   time.Now().Format(time.RFC3339),
	})
	if err != nil {
		uc.log.Error("pricing service call failed for dest change", zap.Error(err))
		return nil, pricingError(err)
	}

	newTotal := pricingResp.Fare
	deltaFare := newTotal.Sub(request.PayableFare())

	// 3. Store pending change
	changeID := uuid.New().String()
	expiresAt := time.Now().Add(destinationChangeTTL)

	uc.mu.Lock()
	uc.gcLocked()
	uc.pendingChanges[changeID] = &pendingChange{
		ChangeID:    changeID,
		RequestID:   requestID,
		PassengerID: userID,
		NewDestLat:  req.NewDestLat,
		NewDestLng:  req.NewDestLng,
		NewDestAddr: req.NewDestAddress,
		DeltaFare:   deltaFare,
		NewTotal:    newTotal,
		ExpiresAt:   expiresAt,
	}
	uc.mu.Unlock()

	return &ChangeDestResult{
		ChangeID:           changeID,
		RequestID:          requestID.String(),
		DeltaFare:          moneyFloat(deltaFare),
		NewTotal:           moneyFloat(newTotal),
		Currency:           request.Currency,
		NewDistanceKm:      pricingResp.DistanceKm,
		NewDurationSeconds: pricingResp.DurationSeconds,
		NewDestLat:         req.NewDestLat,
		NewDestLng:         req.NewDestLng,
		NewDestAddr:        req.NewDestAddress,
		ExpiresAt:          rfc3339(expiresAt),
	}, nil
}

// gcLocked drops expired pending changes. Caller must hold uc.mu.
func (uc *changeDestinationUseCase) gcLocked() {
	now := time.Now()
	for id, c := range uc.pendingChanges {
		if now.After(c.ExpiresAt) {
			delete(uc.pendingChanges, id)
		}
	}
}

func (uc *changeDestinationUseCase) Confirm(ctx context.Context, requestID, userID uuid.UUID, changeID string) error {
	// 1. Look up pending change
	uc.mu.Lock()
	change, ok := uc.pendingChanges[changeID]
	uc.mu.Unlock()
	if !ok {
		return domain.ErrChangeNotFound
	}

	if change.RequestID != requestID || change.PassengerID != userID {
		return domain.ErrForbidden
	}

	if time.Now().After(change.ExpiresAt) {
		uc.mu.Lock()
		delete(uc.pendingChanges, changeID)
		uc.mu.Unlock()
		return domain.ErrChangeExpired
	}

	// 2. Apply change in transaction
	tx, err := uc.txMgr.Begin(ctx)
	if err != nil {
		return domain.ErrInternal
	}
	defer tx.Rollback(ctx)

	request, err := uc.requestRepo.GetByIDForUpdate(ctx, tx, requestID)
	if err != nil {
		uc.log.Error("failed to lock request for dest change", zap.Error(err))
		return domain.ErrInternal
	}
	if request == nil {
		return domain.ErrRequestNotFound
	}
	if !destinationChangeAllowed(request.Status) {
		return domain.ErrInvalidStatus
	}

	if err := uc.requestRepo.UpdateDestination(ctx, tx, requestID, change.NewDestLat, change.NewDestLng, change.NewDestAddr, change.NewTotal); err != nil {
		uc.log.Error("failed to update request for dest change", zap.Error(err))
		return domain.ErrInternal
	}

	// State log (status unchanged; audit trail of the change)
	fromStatus := string(request.Status)
	_ = uc.stateLogRepo.Insert(ctx, tx, &domain.DispatchStateLog{
		RequestID:   requestID,
		FromStatus:  &fromStatus,
		ToStatus:    string(request.Status),
		TriggeredBy: domain.ActorClient,
		ActorID:     &userID,
		Metadata: map[string]interface{}{
			"change_id":     changeID,
			"old_dest_lat":  request.DestLat,
			"old_dest_lng":  request.DestLng,
			"new_dest_lat":  change.NewDestLat,
			"new_dest_lng":  change.NewDestLng,
			"new_dest_addr": change.NewDestAddr,
			"delta_fare":    money(change.DeltaFare),
			"new_total":     money(change.NewTotal),
		},
	})

	if err := tx.Commit(ctx); err != nil {
		return domain.ErrInternal
	}

	uc.mu.Lock()
	delete(uc.pendingChanges, changeID)
	uc.mu.Unlock()

	// Broadcast to driver (and passenger) via WS
	uc.hub.Broadcast(requestID.String(), wsMessage(domain.WSDestinationChanged, requestID, request.Status, map[string]interface{}{
		"new_dest_lat":     change.NewDestLat,
		"new_dest_lng":     change.NewDestLng,
		"new_dest_addr":    change.NewDestAddr,
		"new_dest_address": change.NewDestAddr,
		"new_total":        moneyFloat(change.NewTotal),
		"delta_fare":       moneyFloat(change.DeltaFare),
	}))

	uc.log.Info("destination change confirmed",
		zap.String("requestId", requestID.String()),
		zap.String("changeId", changeID),
	)

	return nil
}
