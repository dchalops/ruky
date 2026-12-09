package usecase

import (
	"context"
	"fmt"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/ruky-ec/dispatch-service/internal/config"
	"github.com/ruky-ec/dispatch-service/internal/domain"
	"github.com/ruky-ec/dispatch-service/internal/repository"
	"github.com/ruky-ec/dispatch-service/internal/transport/http/dto"
	"go.uber.org/zap"
)

type createRequestUseCase struct {
	cfg           *config.Config
	log           *zap.Logger
	quoteRepo     repository.QuoteRepository
	requestRepo   repository.RequestRepository
	stateLogRepo  repository.StateLogRepository
	outboxRepo    repository.OutboxRepository
	txMgr         repository.TxManager
	asyncDispatch AsyncDispatchUseCase
	now           func() time.Time
	// dispatch launches the async dispatch loop (overridable in tests).
	dispatch func(requestID uuid.UUID)
}

func NewCreateRequestUseCase(
	cfg *config.Config,
	log *zap.Logger,
	quoteRepo repository.QuoteRepository,
	requestRepo repository.RequestRepository,
	stateLogRepo repository.StateLogRepository,
	outboxRepo repository.OutboxRepository,
	txMgr repository.TxManager,
	asyncDispatch AsyncDispatchUseCase,
) CreateRequestUseCase {
	uc := &createRequestUseCase{
		cfg:           cfg,
		log:           log,
		quoteRepo:     quoteRepo,
		requestRepo:   requestRepo,
		stateLogRepo:  stateLogRepo,
		outboxRepo:    outboxRepo,
		txMgr:         txMgr,
		asyncDispatch: asyncDispatch,
		now:           time.Now,
	}
	uc.dispatch = func(id uuid.UUID) { go uc.asyncDispatch.Run(context.Background(), id) }
	return uc
}

// parseSchedule validates the optional scheduled_at of a create request.
// nil/blank -> (nil, nil): on-demand. Otherwise it must be RFC3339 and between
// minAdvance and maxAdvance from now (INVALID_SCHEDULE, 400).
func parseSchedule(raw *string, now time.Time, minAdvance, maxAdvance time.Duration) (*time.Time, error) {
	if raw == nil || strings.TrimSpace(*raw) == "" {
		return nil, nil
	}
	t, err := time.Parse(time.RFC3339, strings.TrimSpace(*raw))
	if err != nil {
		return nil, domain.NewInvalidSchedule(
			"scheduled_at debe tener formato RFC3339 (por ejemplo 2026-11-20T08:30:00-05:00).")
	}
	t = t.UTC().Truncate(time.Second)
	if t.Before(now.Add(minAdvance)) {
		return nil, domain.NewInvalidSchedule(fmt.Sprintf(
			"La carrera debe programarse con al menos %d minutos de anticipación.", int(minAdvance.Minutes())))
	}
	if t.After(now.Add(maxAdvance)) {
		return nil, domain.NewInvalidSchedule(fmt.Sprintf(
			"La carrera puede programarse con un máximo de %d días de anticipación.", int(maxAdvance.Hours()/24)))
	}
	return &t, nil
}

// Execute creates an on-demand request (SEARCHING, dispatch starts now) or,
// when req.ScheduledAt is set, a scheduled one (SCHEDULED, fare locked from the
// quote, dispatch started later by the scheduled activation job).
func (uc *createRequestUseCase) Execute(ctx context.Context, userID uuid.UUID, req *dto.CreateRequestDTO, idempotencyKey string) (*domain.DispatchRequest, error) {
	// 1. Check idempotency
	if idempotencyKey != "" {
		existing, err := uc.requestRepo.GetByIdempotencyKey(ctx, idempotencyKey)
		if err != nil {
			uc.log.Error("idempotency check failed", zap.Error(err))
			return nil, domain.ErrInternal
		}
		if existing != nil {
			if existing.PassengerID != userID || existing.QuoteID.String() != req.QuoteID {
				return nil, domain.ErrIdempotencyConflict
			}
			uc.log.Info("idempotent request returned", zap.String("requestId", existing.ID.String()))
			return existing, nil
		}
	}

	// 2. Validate the optional schedule
	scheduledAt, err := parseSchedule(req.ScheduledAt, uc.now(), uc.cfg.ScheduledMinAdvance, uc.cfg.ScheduledMaxAdvance)
	if err != nil {
		return nil, err
	}
	status := domain.StatusSearching
	if scheduledAt != nil {
		status = domain.StatusScheduled
	}

	// 3. Get and validate quote
	quoteID, err := uuid.Parse(req.QuoteID)
	if err != nil {
		return nil, domain.ErrQuoteNotFound
	}

	quote, err := uc.quoteRepo.GetByID(ctx, quoteID)
	if err != nil {
		uc.log.Error("failed to get quote", zap.Error(err))
		return nil, domain.ErrInternal
	}
	if quote == nil {
		return nil, domain.ErrQuoteNotFound
	}

	if uc.now().After(quote.ExpiresAt) {
		return nil, domain.ErrQuoteExpired
	}

	if quote.PassengerID != userID {
		return nil, domain.ErrForbidden
	}

	// A quote priced for a scheduled time is only valid for that same time
	// (the fare may include night/holiday surcharges of that slot). Quotes
	// priced for "now" may be booked for any valid time (fare locked as is).
	if quote.ScheduledAt != nil && (scheduledAt == nil || !quote.ScheduledAt.Equal(*scheduledAt)) {
		return nil, domain.NewInvalidSchedule(
			"La hora programada no coincide con la de la cotización. Solicita una nueva cotización.")
	}

	// 4. Create request in transaction
	tx, err := uc.txMgr.Begin(ctx)
	if err != nil {
		return nil, domain.ErrInternal
	}
	defer tx.Rollback(ctx)

	dispatchReq := &domain.DispatchRequest{
		QuoteID:       quoteID,
		PassengerID:   userID,
		Status:        status,
		ScheduledAt:   scheduledAt,
		OriginLat:     quote.OriginLat,
		OriginLng:     quote.OriginLng,
		DestLat:       quote.DestLat,
		DestLng:       quote.DestLng,
		OriginAddress: req.OriginAddress,
		DestAddress:   req.DestAddress,
		Fare:          quote.Fare,
	}

	if idempotencyKey != "" {
		dispatchReq.IdempotencyKey = &idempotencyKey
	}
	if req.PaymentMethodID != "" {
		if pm, err := uuid.Parse(req.PaymentMethodID); err == nil {
			dispatchReq.PaymentMethodID = &pm
		}
	}
	dispatchReq.Currency = quote.Currency
	dispatchReq.DistanceKm = quote.DistanceKm
	dispatchReq.DurationSeconds = quote.DurationSeconds
	dispatchReq.PickupETASecs = quote.PickupETASeconds

	if err := uc.requestRepo.Create(ctx, tx, dispatchReq); err != nil {
		uc.log.Error("failed to create dispatch request", zap.Error(err))
		return nil, domain.ErrInternal
	}

	// 5. Insert state log
	stateLog := &domain.DispatchStateLog{
		RequestID:   dispatchReq.ID,
		ToStatus:    string(status),
		TriggeredBy: domain.ActorClient,
		ActorID:     &userID,
	}
	if scheduledAt != nil {
		stateLog.Metadata = map[string]interface{}{"scheduled_at": rfc3339(*scheduledAt)}
	}
	if err := uc.stateLogRepo.Insert(ctx, tx, stateLog); err != nil {
		uc.log.Error("failed to insert state log", zap.Error(err))
		return nil, domain.ErrInternal
	}

	// 6. Insert outbox event (same event for both flows; status/scheduled_at
	// tell consumers whether dispatch starts now or later)
	var scheduledAtStr interface{}
	if scheduledAt != nil {
		scheduledAtStr = rfc3339(*scheduledAt)
	}
	outboxEvt := &domain.OutboxEvent{
		AggregateType: domain.AggregateDispatchRequest,
		AggregateID:   dispatchReq.ID,
		EventType:     domain.EventRequestCreated,
		Payload: map[string]interface{}{
			"request_id":     dispatchReq.ID.String(),
			"passenger_id":   userID.String(),
			"quote_id":       quoteID.String(),
			"origin_lat":     quote.OriginLat,
			"origin_lng":     quote.OriginLng,
			"dest_lat":       quote.DestLat,
			"dest_lng":       quote.DestLng,
			"origin_address": req.OriginAddress,
			"dest_address":   req.DestAddress,
			"fare":           money(quote.Fare),
			"currency":       quote.Currency,
			"status":         string(status),
			"scheduled_at":   scheduledAtStr,
		},
	}
	if err := uc.outboxRepo.Insert(ctx, tx, outboxEvt); err != nil {
		uc.log.Error("failed to insert outbox event", zap.Error(err))
		return nil, domain.ErrInternal
	}

	if err := tx.Commit(ctx); err != nil {
		return nil, domain.ErrInternal
	}

	// 7. On-demand: launch async dispatch now (non-blocking). Scheduled: the
	// activation job starts it DISPATCH_SCHEDULED_LEAD_MINUTES before pickup.
	if status == domain.StatusSearching {
		uc.dispatch(dispatchReq.ID)
	}

	fieldsLog := []zap.Field{
		zap.String("requestId", dispatchReq.ID.String()),
		zap.String("userId", userID.String()),
		zap.String("status", string(status)),
	}
	if scheduledAt != nil {
		fieldsLog = append(fieldsLog, zap.Time("scheduledAt", *scheduledAt))
	}
	uc.log.Info("dispatch request created", fieldsLog...)

	return dispatchReq, nil
}
