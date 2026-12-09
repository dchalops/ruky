package usecase

import (
	"context"
	"fmt"
	"math"
	"time"

	"github.com/google/uuid"
	"github.com/ruky-app/booking-service/internal/domain"
	"github.com/ruky-app/booking-service/internal/repository"
	"github.com/shopspring/decimal"
	"go.uber.org/zap"
)

// ═════════════════════════════════════════════════════════════════════
// cancel_booking — Implements Caso 5D (Prompt 4 §5D)
// Cancellation with temporal penalty policy:
//   >30 min  → refund 100%, fee 0%
//   5-30 min → refund 70%,  fee 30%
//   0-5 min  → refund 0%,   fee 70%
//   departed → not cancellable (admin can force)
// ═════════════════════════════════════════════════════════════════════

type CancelBookingInput struct {
	BookingID   uuid.UUID `json:"bookingId"`
	CancelledBy uuid.UUID `json:"cancelledBy"` // user_id of canceller
	Reason      string    `json:"reason"`
	ActorRole   string    `json:"actorRole"` // CLIENT, ADMIN, SUPER_ADMIN, SUPPORT
}

type CancelBookingUseCase struct {
	log         *zap.Logger
	bookingRepo repository.BookingRepository
	tripRepo    repository.TripRepository
	outboxRepo  repository.OutboxRepository
	txMgr       repository.TxManager
}

func NewCancelBookingUseCase(
	log *zap.Logger,
	bookingRepo repository.BookingRepository,
	tripRepo repository.TripRepository,
	outboxRepo repository.OutboxRepository,
	txMgr repository.TxManager,
) *CancelBookingUseCase {
	return &CancelBookingUseCase{
		log: log, bookingRepo: bookingRepo,
		tripRepo: tripRepo, outboxRepo: outboxRepo, txMgr: txMgr,
	}
}

func (uc *CancelBookingUseCase) Execute(ctx context.Context, in CancelBookingInput) (*domain.CancellationResult, error) {
	tx, err := uc.txMgr.Begin(ctx)
	if err != nil {
		return nil, fmt.Errorf("begin tx: %w", err)
	}
	defer tx.Rollback(ctx)

	// ─── PASO 1: Load and validate booking ──────────────────────
	booking, err := uc.bookingRepo.FindByIDForUpdate(ctx, tx, in.BookingID)
	if err != nil {
		return nil, fmt.Errorf("find booking: %w", err)
	}
	if booking == nil {
		return nil, domain.ErrBookingNotFound
	}

	// Terminal states
	switch booking.Status {
	case domain.BookingCompleted, domain.BookingCancelledClient,
		domain.BookingCancelledSystem, domain.BookingRefunded, domain.BookingNoShow:
		return nil, domain.ErrBookingAlreadyCancelled
	case domain.BookingOnBoard:
		return nil, domain.ErrCancellationNotAllowed
	}

	// Permission check
	if in.CancelledBy != booking.UserID {
		if in.ActorRole != "ADMIN" && in.ActorRole != "SUPER_ADMIN" && in.ActorRole != "SUPPORT" {
			return nil, domain.ErrForbidden
		}
	}

	// ─── PASO 2: Calculate cancellation policy ──────────────────
	trip, err := uc.tripRepo.FindByID(ctx, booking.TripInstanceID)
	if err != nil || trip == nil {
		return nil, fmt.Errorf("find trip: %w", err)
	}

	departureAt := trip.DepartureDateTime()
	minutesToDeparture := time.Until(departureAt).Minutes()

	var refundPct, feePct float64
	var policy domain.CancellationPolicy
	var message string

	switch {
	case minutesToDeparture > 30:
		refundPct, feePct = 1.00, 0.00
		policy = domain.PolicyFullRefund
	case minutesToDeparture > 5:
		refundPct, feePct = 0.70, 0.30
		policy = domain.PolicyPartial30PctFee
	case minutesToDeparture > 0:
		refundPct, feePct = 0.00, 0.70
		policy = domain.PolicyNoRefund70PctFee
	default:
		// Already departed
		if in.ActorRole == "ADMIN" || in.ActorRole == "SUPER_ADMIN" {
			refundPct, feePct = 1.00, 0.00
			policy = domain.PolicyAdminForceRefund
		} else {
			return nil, domain.ErrCancellationWindowClosed
		}
	}

	refundAmount := booking.LockedFare.Mul(decimal.NewFromFloat(refundPct)).Round(2)
	feeCharged := booking.LockedFare.Mul(decimal.NewFromFloat(feePct)).Round(2)

	// Ensure refund + fee ≤ total fare
	if refundAmount.Add(feeCharged).GreaterThan(booking.LockedFare) {
		feeCharged = booking.LockedFare.Sub(refundAmount)
	}

	// ─── PASO 3: Execute cancellation atomically ────────────────
	targetStatus := domain.BookingCancelledClient
	if in.ActorRole != "CLIENT" {
		targetStatus = domain.BookingCancelledSystem
	}

	// CAS update
	updated, err := uc.bookingRepo.UpdateStatus(ctx, tx, in.BookingID, booking.Status, targetStatus)
	if err != nil || updated == nil {
		return nil, domain.ErrConflict
	}

	// Record cancellation
	cancellation := &domain.Cancellation{
		ID:            uuid.New(),
		BookingID:     in.BookingID,
		CancelledBy:   cancelledByCategory(in.ActorRole), // VARCHAR(10); the actor ID is in booking_state_log
		Reason:        in.Reason,
		PolicyApplied: policy,
		RefundAmount:  refundAmount,
		FeeCharged:    feeCharged,
	}
	if err := uc.bookingRepo.InsertCancellation(ctx, tx, cancellation); err != nil {
		return nil, fmt.Errorf("insert cancellation: %w", err)
	}

	// Decrement passengers
	if err := uc.tripRepo.ReleaseBookingSeats(ctx, tx, booking.ID); err != nil {
		return nil, fmt.Errorf("release seats: %w", err)
	}
	if err := uc.tripRepo.DecrementPassengers(ctx, tx, booking.TripInstanceID, booking.Seats); err != nil {
		return nil, fmt.Errorf("decrement passengers: %w", err)
	}

	// State log
	triggeredBy := domain.TriggeredByClient
	if in.ActorRole != "CLIENT" {
		triggeredBy = domain.TriggeredByAdmin
	}
	fromStatus := string(booking.Status)
	logEntry := &domain.BookingStateLog{
		ID:          uuid.New(),
		BookingID:   in.BookingID,
		FromStatus:  &fromStatus,
		ToStatus:    string(targetStatus),
		TriggeredBy: triggeredBy,
		ActorID:     &in.CancelledBy,
		Metadata: map[string]interface{}{
			"policy":             string(policy),
			"refundAmount":       refundAmount.String(),
			"feeCharged":         feeCharged.String(),
			"minutesToDeparture": math.Round(minutesToDeparture),
		},
	}
	if err := uc.bookingRepo.InsertStateLog(ctx, tx, logEntry); err != nil {
		return nil, fmt.Errorf("insert state log: %w", err)
	}

	// Outbox: booking.cancelled
	driverID := ""
	if trip.DriverID != nil {
		driverID = trip.DriverID.String()
	}
	paymentID := ""
	if booking.PaymentID != nil {
		paymentID = booking.PaymentID.String()
	}

	outboxEvt := &domain.OutboxEvent{
		AggregateType: "booking",
		AggregateID:   in.BookingID,
		EventType:     "booking.cancelled",
		Payload: map[string]interface{}{
			"bookingId":      in.BookingID.String(),
			"userId":         booking.UserID.String(),
			"tripInstanceId": booking.TripInstanceID.String(),
			"driverId":       driverID,
			"transactionId":  paymentID,
			"refundAmount":   refundAmount.String(),
			"feeCharged":     feeCharged.String(),
			"policy":         string(policy),
			"reason":         in.Reason,
			"cancelledBy":    in.CancelledBy.String(),
			// payment-service wallet rule: a passenger who cancels at least
			// CANCEL_CREDIT_MIN_HOURS before departure keeps the fare as credit.
			"cancelledByRole": cancelledByCategory(in.ActorRole),
			"departureAt":     departureAt.UTC().Format(time.RFC3339),
		},
		Status: domain.OutboxPending,
	}
	if err := uc.outboxRepo.Insert(ctx, tx, outboxEvt); err != nil {
		return nil, fmt.Errorf("insert outbox: %w", err)
	}

	if err := tx.Commit(ctx); err != nil {
		return nil, fmt.Errorf("commit: %w", err)
	}

	// Build user-facing message. Money is settled by payment-service with
	// the wallet rule (CANCEL_CREDIT_MIN_HOURS): paid fares become credit
	// when cancelled early enough, otherwise they are lost; cash is not charged.
	switch policy {
	case domain.PolicyAdminForceRefund:
		message = "Reserva cancelada por administración. Si habías pagado, el valor queda como saldo a favor."
	default:
		message = "Reserva cancelada. Si pagaste por adelantado, revisa «Mi saldo»: el valor queda como saldo a favor cuando cancelas con la anticipación requerida."
	}

	return &domain.CancellationResult{
		BookingID:    in.BookingID,
		Status:       targetStatus,
		Policy:       policy,
		RefundAmount: refundAmount,
		FeeCharged:   feeCharged,
		Currency:     booking.Currency,
		Message:      message,
	}, nil
}

// cancelledByCategory maps the actor role to cancellations.cancelled_by
// (VARCHAR(10): CLIENT | DRIVER | SYSTEM | ADMIN).
func cancelledByCategory(role string) string {
	switch role {
	case "CLIENT", "DRIVER":
		return role
	case "":
		return "SYSTEM"
	}
	return "ADMIN"
}
