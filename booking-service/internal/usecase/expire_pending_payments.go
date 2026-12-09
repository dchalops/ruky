package usecase

import (
	"context"
	"fmt"
	"time"

	"github.com/google/uuid"
	"github.com/ruky-app/booking-service/internal/domain"
	"github.com/ruky-app/booking-service/internal/repository"
	"go.uber.org/zap"
)

// ═════════════════════════════════════════════════════════════════════
// Payment saga timeout (docs/06-algoritmos/05-concurrencia.md §8D, rule 5):
// bookings still PENDING_PAYMENT after BookingTimeoutMin minutes (e.g.
// payment-service down) are cancelled by the system and their seats released.
// The booking.cancelled event carries a full refund and an empty
// transactionId: payment-service refunds a charge that slipped through, or
// records a placeholder that blocks a late charge.
// ═════════════════════════════════════════════════════════════════════

const ReasonPaymentTimeout = "PAYMENT_TIMEOUT"

type ExpirePendingPaymentsUseCase struct {
	log         *zap.Logger
	bookingRepo repository.BookingRepository
	tripRepo    repository.TripRepository
	outboxRepo  repository.OutboxRepository
	txMgr       repository.TxManager
	timeout     time.Duration
	now         func() time.Time
}

func NewExpirePendingPaymentsUseCase(
	log *zap.Logger,
	bookingRepo repository.BookingRepository,
	tripRepo repository.TripRepository,
	outboxRepo repository.OutboxRepository,
	txMgr repository.TxManager,
	timeout time.Duration,
) *ExpirePendingPaymentsUseCase {
	return &ExpirePendingPaymentsUseCase{
		log: log, bookingRepo: bookingRepo, tripRepo: tripRepo,
		outboxRepo: outboxRepo, txMgr: txMgr, timeout: timeout, now: time.Now,
	}
}

// Run sweeps every interval until ctx is cancelled.
func (uc *ExpirePendingPaymentsUseCase) Run(ctx context.Context, interval time.Duration) {
	ticker := time.NewTicker(interval)
	defer ticker.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
			if n, err := uc.Execute(ctx); err != nil {
				uc.log.Error("payment timeout sweep failed", zap.Error(err))
			} else if n > 0 {
				uc.log.Warn("bookings cancelled by payment timeout", zap.Int("count", n))
			}
		}
	}
}

// Execute cancels the expired bookings and returns how many were cancelled.
func (uc *ExpirePendingPaymentsUseCase) Execute(ctx context.Context) (int, error) {
	expired, err := uc.bookingRepo.FindPendingPaymentBefore(ctx, uc.now().Add(-uc.timeout), 100)
	if err != nil {
		return 0, fmt.Errorf("find expired bookings: %w", err)
	}
	cancelled := 0
	for _, b := range expired {
		ok, err := uc.expire(ctx, b.ID)
		if err != nil {
			uc.log.Warn("payment timeout: cancel failed", zap.String("bookingId", b.ID.String()), zap.Error(err))
			continue
		}
		if ok {
			cancelled++
		}
	}
	return cancelled, nil
}

func (uc *ExpirePendingPaymentsUseCase) expire(ctx context.Context, bookingID uuid.UUID) (bool, error) {
	tx, err := uc.txMgr.Begin(ctx)
	if err != nil {
		return false, err
	}
	defer tx.Rollback(ctx) //nolint:errcheck

	// CAS: a payment event may have moved it meanwhile.
	b, err := uc.bookingRepo.UpdateStatus(ctx, tx, bookingID, domain.BookingPendingPayment, domain.BookingCancelledSystem)
	if err != nil || b == nil {
		return false, nil
	}

	if err := uc.bookingRepo.InsertCancellation(ctx, tx, &domain.Cancellation{
		ID:            uuid.New(),
		BookingID:     b.ID,
		CancelledBy:   "SYSTEM",
		Reason:        ReasonPaymentTimeout,
		PolicyApplied: domain.PolicyFullRefund,
		RefundAmount:  b.LockedFare,
	}); err != nil {
		return false, fmt.Errorf("insert cancellation: %w", err)
	}
	if err := uc.tripRepo.ReleaseBookingSeats(ctx, tx, b.ID); err != nil {
		return false, fmt.Errorf("release seats: %w", err)
	}
	if err := uc.tripRepo.DecrementPassengers(ctx, tx, b.TripInstanceID, b.Seats); err != nil {
		return false, fmt.Errorf("decrement passengers: %w", err)
	}
	from := string(domain.BookingPendingPayment)
	if err := uc.bookingRepo.InsertStateLog(ctx, tx, &domain.BookingStateLog{
		ID:          uuid.New(),
		BookingID:   b.ID,
		FromStatus:  &from,
		ToStatus:    string(domain.BookingCancelledSystem),
		TriggeredBy: domain.TriggeredBySystem,
		Metadata:    map[string]interface{}{"reason": ReasonPaymentTimeout, "timeoutMinutes": uc.timeout.Minutes()},
	}); err != nil {
		return false, fmt.Errorf("insert state log: %w", err)
	}
	if err := uc.outboxRepo.Insert(ctx, tx, &domain.OutboxEvent{
		AggregateType: "booking",
		AggregateID:   b.ID,
		EventType:     "booking.cancelled",
		Payload: map[string]interface{}{
			"bookingId":      b.ID.String(),
			"userId":         b.UserID.String(),
			"tripInstanceId": b.TripInstanceID.String(),
			"driverId":       "",
			"transactionId":  "",
			"refundAmount":   b.LockedFare.String(),
			"feeCharged":     "0",
			"policy":         string(domain.PolicyFullRefund),
			"reason":         ReasonPaymentTimeout,
			"cancelledBy":    "SYSTEM",
		},
		Status: domain.OutboxPending,
	}); err != nil {
		return false, fmt.Errorf("insert outbox: %w", err)
	}
	if err := tx.Commit(ctx); err != nil {
		return false, fmt.Errorf("commit: %w", err)
	}
	return true, nil
}
