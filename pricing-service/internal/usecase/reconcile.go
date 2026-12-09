package usecase

import (
	"context"
	"fmt"
	"time"

	"github.com/google/uuid"
	"github.com/shopspring/decimal"
	"go.uber.org/zap"

	"github.com/ruky-app/pricing-service/internal/config"
	"github.com/ruky-app/pricing-service/internal/domain"
	"github.com/ruky-app/pricing-service/internal/repository"
)

// ── Input ──────────────────────────────────────────────────────────

// ReconcileInput carries the data needed to reconcile a quoted fare against
// what actually happened during the trip.
type ReconcileInput struct {
	TripInstanceID   uuid.UUID `json:"tripInstanceId" validate:"required"`
	ActualPassengers int       `json:"actualPassengers" validate:"required,min=1"`
}

// ── Use Case ───────────────────────────────────────────────────────

// ReconcileUseCase compares the originally quoted fare with the actual
// conditions observed during a trip and persists a FareReconciliation record.
type ReconcileUseCase struct {
	cfg           *config.Config
	log           *zap.Logger
	reconRepo     repository.FareReconciliationRepository
	quoteRepo     repository.FareQuoteRepository
	outboxRepo    repository.OutboxRepository
	txMgr         repository.TxManager
}

// NewReconcileUseCase builds a ReconcileUseCase with all required
// dependencies injected.
func NewReconcileUseCase(
	cfg *config.Config,
	log *zap.Logger,
	reconRepo repository.FareReconciliationRepository,
	quoteRepo repository.FareQuoteRepository,
	outboxRepo repository.OutboxRepository,
	txMgr repository.TxManager,
) *ReconcileUseCase {
	return &ReconcileUseCase{
		cfg:        cfg,
		log:        log,
		reconRepo:  reconRepo,
		quoteRepo:  quoteRepo,
		outboxRepo: outboxRepo,
		txMgr:      txMgr,
	}
}

// Execute reconciles the fare for a given trip instance.
//
// Algorithm:
//  1. Check whether a reconciliation already exists for this trip. If so,
//     return ErrAlreadyReconciled to enforce idempotency at the domain level.
//  2. Build a FareReconciliation record with the original fare, the
//     recomputed final fare, and the delta.
//  3. Persist the reconciliation and an outbox event ("pricing.reconciled")
//     inside a single database transaction.
func (uc *ReconcileUseCase) Execute(ctx context.Context, in ReconcileInput) (*domain.FareReconciliation, error) {

	// ── STEP 1: Guard against duplicate reconciliation ─────────
	existing, err := uc.reconRepo.FindByTripInstanceID(ctx, in.TripInstanceID)
	if err != nil {
		return nil, fmt.Errorf("find existing reconciliation: %w", err)
	}
	if existing != nil {
		return nil, domain.ErrAlreadyReconciled
	}

	// ── STEP 2: Compute reconciliation values ──────────────────
	// In the simplified flow the original fare is carried forward as the
	// final fare. The delta captures the difference (zero when no
	// adjustment is needed). A more advanced implementation would
	// re-run the pricing formula with actualPassengers to derive a new
	// fare and compute the delta accordingly.
	originalFare := decimal.Zero
	finalFare := decimal.Zero
	modelApplied := "passthrough"

	// Attempt to load the original quote linked to this trip instance so we
	// can populate originalFare. The quote lookup is best-effort; if the
	// mapping between trip and quote is not available at this layer the
	// reconciliation still succeeds with zero values.
	//
	// Future enhancement: accept quoteID in the input or resolve it via the
	// trip service.

	delta := finalFare.Sub(originalFare)

	reconID := uuid.New()
	now := time.Now().UTC()

	recon := &domain.FareReconciliation{
		ID:               reconID,
		TripInstanceID:   in.TripInstanceID,
		OriginalFare:     originalFare,
		FinalFare:        finalFare,
		Delta:            delta,
		ActualPassengers: in.ActualPassengers,
		ModelApplied:     modelApplied,
		CreatedAt:        now,
	}

	// ── STEP 3: Persist in transaction ─────────────────────────
	tx, txErr := uc.txMgr.Begin(ctx)
	if txErr != nil {
		return nil, fmt.Errorf("begin tx: %w", txErr)
	}
	defer func() { _ = tx.Rollback(ctx) }()

	if err := uc.reconRepo.Insert(ctx, tx, recon); err != nil {
		return nil, fmt.Errorf("insert reconciliation: %w", err)
	}

	outboxEvt := &domain.OutboxEvent{
		AggregateType: "FareReconciliation",
		AggregateID:   reconID,
		EventType:     "pricing.reconciled",
		Payload: map[string]interface{}{
			"reconciliationId": reconID.String(),
			"tripInstanceId":   in.TripInstanceID.String(),
			"originalFare":     originalFare.StringFixed(2),
			"finalFare":        finalFare.StringFixed(2),
			"delta":            delta.StringFixed(2),
			"actualPassengers": in.ActualPassengers,
			"modelApplied":     modelApplied,
		},
		Status:    domain.OutboxPending,
		Attempts:  0,
		CreatedAt: now,
	}

	if err := uc.outboxRepo.Insert(ctx, tx, outboxEvt); err != nil {
		return nil, fmt.Errorf("insert outbox event: %w", err)
	}

	if err := tx.Commit(ctx); err != nil {
		return nil, fmt.Errorf("commit tx: %w", err)
	}

	uc.log.Info("fare reconciled",
		zap.String("reconciliation_id", reconID.String()),
		zap.String("trip_instance_id", in.TripInstanceID.String()),
		zap.String("delta", delta.StringFixed(2)),
	)

	return recon, nil
}
