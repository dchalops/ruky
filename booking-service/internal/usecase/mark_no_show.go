package usecase

import (
	"context"
	"fmt"
	"math"
	"time"

	"github.com/google/uuid"
	"github.com/ruky-app/booking-service/internal/config"
	"github.com/ruky-app/booking-service/internal/domain"
	"github.com/ruky-app/booking-service/internal/repository"
	"github.com/shopspring/decimal"
	"go.uber.org/zap"
)

// ═════════════════════════════════════════════════════════════════════
// mark_no_show — Implements Caso 5F (Prompt 4 §5F)
// Driver marks passenger as no-show after minimum wait at stop.
// Fee: 50% of locked_fare. Driver receives 50% of that fee.
// ═════════════════════════════════════════════════════════════════════

type MarkNoShowInput struct {
	TripInstanceID uuid.UUID `json:"tripInstanceId"`
	BookingID      uuid.UUID `json:"bookingId"`
	DriverID       uuid.UUID `json:"driverId"` // from JWT
}

type MarkNoShowUseCase struct {
	cfg         *config.Config
	log         *zap.Logger
	bookingRepo repository.BookingRepository
	tripRepo    repository.TripRepository
	outboxRepo  repository.OutboxRepository
	txMgr       repository.TxManager
}

func NewMarkNoShowUseCase(
	cfg *config.Config,
	log *zap.Logger,
	bookingRepo repository.BookingRepository,
	tripRepo repository.TripRepository,
	outboxRepo repository.OutboxRepository,
	txMgr repository.TxManager,
) *MarkNoShowUseCase {
	return &MarkNoShowUseCase{
		cfg: cfg, log: log,
		bookingRepo: bookingRepo, tripRepo: tripRepo,
		outboxRepo: outboxRepo, txMgr: txMgr,
	}
}

func (uc *MarkNoShowUseCase) Execute(ctx context.Context, in MarkNoShowInput) (*domain.NoShowResult, error) {
	// ─── PASO 1: Validations ────────────────────────────────────
	trip, err := uc.tripRepo.FindByID(ctx, in.TripInstanceID)
	if err != nil || trip == nil {
		return nil, domain.ErrTripNotFound
	}
	if trip.Status != domain.TripInProgress {
		return nil, domain.ErrTripNotInProgress
	}
	if trip.DriverID == nil || *trip.DriverID != in.DriverID {
		return nil, domain.ErrDriverNotAssigned
	}

	tx, err := uc.txMgr.Begin(ctx)
	if err != nil {
		return nil, fmt.Errorf("begin tx: %w", err)
	}
	defer tx.Rollback(ctx)

	booking, err := uc.bookingRepo.FindByIDForUpdate(ctx, tx, in.BookingID)
	if err != nil || booking == nil {
		return nil, domain.ErrBookingNotFound
	}
	if booking.TripInstanceID != in.TripInstanceID {
		return nil, domain.ErrBookingNotOnTrip
	}
	if booking.Status != domain.BookingDriverArrived {
		return nil, domain.ErrInvalidStateTransition
	}

	// Check minimum wait time
	arrivedAt, err := uc.bookingRepo.FindDriverArrivedAt(ctx, in.BookingID)
	if err != nil || arrivedAt == nil {
		return nil, domain.NewAppError("INTERNAL_ERROR", "Error interno", 500, "No se encontró registro de llegada del conductor")
	}

	timeSinceArrival := time.Since(*arrivedAt).Minutes()
	waitRequired := float64(uc.cfg.NoShowWaitMinutes)

	if timeSinceArrival < waitRequired {
		remaining := waitRequired - timeSinceArrival
		return nil, domain.NewAppError(
			"NO_SHOW_WAIT_NOT_MET",
			"Tiempo de espera no cumplido",
			409,
			fmt.Sprintf("Debes esperar %.0f minutos más antes de marcar no-show. Tiempo mínimo de espera: %d minutos.", remaining, uc.cfg.NoShowWaitMinutes),
		)
	}

	// ─── PASO 2: Calculate fees ─────────────────────────────────
	noShowFeePct := decimal.NewFromFloat(0.50)
	driverSharePct := decimal.NewFromFloat(0.50)

	noShowFee := booking.LockedFare.Mul(noShowFeePct).Round(2)
	driverEarning := noShowFee.Mul(driverSharePct).Round(2)
	platformEarning := noShowFee.Sub(driverEarning)
	refundToClient := booking.LockedFare.Sub(noShowFee)

	// ─── PASO 3: Execute atomically ─────────────────────────────
	// CAS update
	updated, err := uc.bookingRepo.UpdateStatus(ctx, tx, in.BookingID, domain.BookingDriverArrived, domain.BookingNoShow)
	if err != nil || updated == nil {
		return nil, domain.ErrConflict
	}

	// Record cancellation/no-show
	cancellation := &domain.Cancellation{
		ID:            uuid.New(),
		BookingID:     in.BookingID,
		CancelledBy:   "DRIVER", // VARCHAR(10); the driver ID is in booking_state_log.actor_id
		Reason:        "Pasajero no se presentó en la parada",
		PolicyApplied: domain.PolicyNoShow,
		RefundAmount:  decimal.Zero,
		FeeCharged:    noShowFee,
	}
	if err := uc.bookingRepo.InsertCancellation(ctx, tx, cancellation); err != nil {
		return nil, fmt.Errorf("insert cancellation: %w", err)
	}

	// Decrement passengers (didn't board)
	if err := uc.tripRepo.ReleaseBookingSeats(ctx, tx, booking.ID); err != nil {
		return nil, fmt.Errorf("release seats: %w", err)
	}
	if err := uc.tripRepo.DecrementPassengers(ctx, tx, in.TripInstanceID, booking.Seats); err != nil {
		return nil, fmt.Errorf("decrement passengers: %w", err)
	}

	// State log
	fromStatus := string(domain.BookingDriverArrived)
	waitMinutes := math.Round(timeSinceArrival*10) / 10
	logEntry := &domain.BookingStateLog{
		ID:          uuid.New(),
		BookingID:   in.BookingID,
		FromStatus:  &fromStatus,
		ToStatus:    string(domain.BookingNoShow),
		TriggeredBy: domain.TriggeredByDriver,
		ActorID:     &in.DriverID,
		Metadata: map[string]interface{}{
			"waitMinutes":     waitMinutes,
			"noShowFee":       noShowFee.String(),
			"driverEarning":   driverEarning.String(),
			"platformEarning": platformEarning.String(),
		},
	}
	if err := uc.bookingRepo.InsertStateLog(ctx, tx, logEntry); err != nil {
		return nil, fmt.Errorf("insert state log: %w", err)
	}

	// Outbox: booking.no_show
	outboxEvt := &domain.OutboxEvent{
		AggregateType: "booking",
		AggregateID:   in.BookingID,
		EventType:     "booking.no_show",
		Payload: map[string]interface{}{
			"bookingId":       in.BookingID.String(),
			"userId":          booking.UserID.String(),
			"driverId":        in.DriverID.String(),
			"tripInstanceId":  in.TripInstanceID.String(),
			"noShowFee":       noShowFee.String(),
			"driverEarning":   driverEarning.String(),
			"platformEarning": platformEarning.String(),
			"waitMinutes":     waitMinutes,
		},
		Status: domain.OutboxPending,
	}
	if err := uc.outboxRepo.Insert(ctx, tx, outboxEvt); err != nil {
		return nil, fmt.Errorf("insert outbox: %w", err)
	}

	if err := tx.Commit(ctx); err != nil {
		return nil, fmt.Errorf("commit: %w", err)
	}

	return &domain.NoShowResult{
		BookingID:      in.BookingID,
		Status:         domain.BookingNoShow,
		NoShowFee:      noShowFee,
		DriverEarning:  driverEarning,
		RefundToClient: refundToClient,
		WaitMinutes:    waitMinutes,
	}, nil
}
