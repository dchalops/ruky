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

type CompleteTripInput struct {
	TripInstanceID uuid.UUID `json:"tripInstanceId"`
	DriverID       uuid.UUID `json:"driverId"` // from JWT
}

type CompleteTripUseCase struct {
	log         *zap.Logger
	bookingRepo repository.BookingRepository
	tripRepo    repository.TripRepository
	outboxRepo  repository.OutboxRepository
	txMgr       repository.TxManager
}

func NewCompleteTripUseCase(
	log *zap.Logger,
	bookingRepo repository.BookingRepository,
	tripRepo repository.TripRepository,
	outboxRepo repository.OutboxRepository,
	txMgr repository.TxManager,
) *CompleteTripUseCase {
	return &CompleteTripUseCase{
		log: log, bookingRepo: bookingRepo,
		tripRepo: tripRepo, outboxRepo: outboxRepo, txMgr: txMgr,
	}
}

func (uc *CompleteTripUseCase) Execute(ctx context.Context, in CompleteTripInput) (*domain.TripInstance, error) {
	tx, err := uc.txMgr.Begin(ctx)
	if err != nil {
		return nil, fmt.Errorf("begin tx: %w", err)
	}
	defer tx.Rollback(ctx)

	trip, err := uc.tripRepo.FindByIDForUpdate(ctx, tx, in.TripInstanceID)
	if err != nil || trip == nil {
		return nil, domain.ErrTripNotFound
	}
	if trip.Status != domain.TripInProgress {
		return nil, domain.ErrTripNotInProgress
	}
	if trip.DriverID == nil || *trip.DriverID != in.DriverID {
		return nil, domain.ErrDriverNotAssigned
	}

	now := time.Now()

	if err := uc.tripRepo.UpdateStatus(ctx, tx, in.TripInstanceID, domain.TripInProgress, domain.TripCompleted); err != nil {
		return nil, fmt.Errorf("update status: %w", err)
	}
	if err := uc.tripRepo.SetCompletedAt(ctx, tx, in.TripInstanceID, now); err != nil {
		return nil, fmt.Errorf("set completed_at: %w", err)
	}

	// Transition all ON_BOARD bookings to COMPLETED
	activeBookings, err := uc.bookingRepo.FindActiveByTripInstance(ctx, tx, in.TripInstanceID)
	if err != nil {
		return nil, fmt.Errorf("find active bookings: %w", err)
	}

	for _, b := range activeBookings {
		if b.Status == domain.BookingOnBoard {
			_, err := uc.bookingRepo.UpdateStatus(ctx, tx, b.ID, domain.BookingOnBoard, domain.BookingCompleted)
			if err != nil {
				uc.log.Warn("failed to complete booking", zap.String("bookingId", b.ID.String()), zap.Error(err))
				continue
			}

			fromStatus := string(domain.BookingOnBoard)
			logEntry := &domain.BookingStateLog{
				ID:          uuid.New(),
				BookingID:   b.ID,
				FromStatus:  &fromStatus,
				ToStatus:    string(domain.BookingCompleted),
				TriggeredBy: domain.TriggeredByDriver,
				ActorID:     &in.DriverID,
				Metadata:    map[string]interface{}{"tripInstanceId": in.TripInstanceID.String()},
			}
			_ = uc.bookingRepo.InsertStateLog(ctx, tx, logEntry)

			// Outbox: booking.completed — payment-service settles the booking
			// (cash collected / card capture) and records the driver's earning.
			if err := uc.outboxRepo.Insert(ctx, tx, bookingCompletedEvent(trip, b, in.DriverID, now)); err != nil {
				return nil, fmt.Errorf("insert booking.completed outbox: %w", err)
			}
		}
	}

	// Outbox: trip.completed
	outboxEvt := &domain.OutboxEvent{
		AggregateType: "trip_instance",
		AggregateID:   in.TripInstanceID,
		EventType:     "trip.completed",
		Payload: map[string]interface{}{
			"tripInstanceId":  in.TripInstanceID.String(),
			"driverId":        in.DriverID.String(),
			"completedAt":     now.Format(time.RFC3339),
			"passengersCount": trip.PassengersCount,
		},
		Status: domain.OutboxPending,
	}
	if err := uc.outboxRepo.Insert(ctx, tx, outboxEvt); err != nil {
		return nil, fmt.Errorf("insert outbox: %w", err)
	}

	if err := tx.Commit(ctx); err != nil {
		return nil, fmt.Errorf("commit: %w", err)
	}

	trip.Status = domain.TripCompleted
	trip.CompletedAt = &now
	return trip, nil
}

// bookingCompletedEvent is the per-booking completion event of the payment
// saga. transactionId is the payment-service transaction confirmed by
// payment.succeeded (stored as bookings.payment_id).
func bookingCompletedEvent(trip *domain.TripInstance, b *domain.Booking, driverID uuid.UUID, at time.Time) *domain.OutboxEvent {
	fare := b.LockedFare
	if b.FinalFare != nil {
		fare = *b.FinalFare
	}
	transactionID := ""
	if b.PaymentID != nil && *b.PaymentID != uuid.Nil {
		transactionID = b.PaymentID.String()
	}
	return &domain.OutboxEvent{
		AggregateType: "booking",
		AggregateID:   b.ID,
		EventType:     "booking.completed",
		Payload: map[string]interface{}{
			"bookingId":      b.ID.String(),
			"userId":         b.UserID.String(),
			"driverId":       driverID.String(),
			"tripInstanceId": trip.ID.String(),
			"routeId":        trip.RouteID.String(),
			"seats":          b.Seats,
			"lockedFare":     b.LockedFare.String(),
			"finalFare":      fare.String(),
			"currency":       b.Currency,
			"transactionId":  transactionID,
			"completedAt":    at.Format(time.RFC3339),
		},
		Status: domain.OutboxPending,
	}
}
