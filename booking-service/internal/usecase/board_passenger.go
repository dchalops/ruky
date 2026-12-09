package usecase

import (
	"context"
	"fmt"

	"github.com/google/uuid"
	"github.com/ruky-app/booking-service/internal/domain"
	"github.com/ruky-app/booking-service/internal/repository"
	"go.uber.org/zap"
)

type BoardPassengerInput struct {
	TripInstanceID uuid.UUID `json:"tripInstanceId"`
	BookingID      uuid.UUID `json:"bookingId"`
	DriverID       uuid.UUID `json:"driverId"` // from JWT
}

type BoardPassengerUseCase struct {
	log         *zap.Logger
	bookingRepo repository.BookingRepository
	tripRepo    repository.TripRepository
	outboxRepo  repository.OutboxRepository
	txMgr       repository.TxManager
}

func NewBoardPassengerUseCase(
	log *zap.Logger,
	bookingRepo repository.BookingRepository,
	tripRepo repository.TripRepository,
	outboxRepo repository.OutboxRepository,
	txMgr repository.TxManager,
) *BoardPassengerUseCase {
	return &BoardPassengerUseCase{
		log: log, bookingRepo: bookingRepo,
		tripRepo: tripRepo, outboxRepo: outboxRepo, txMgr: txMgr,
	}
}

func (uc *BoardPassengerUseCase) Execute(ctx context.Context, in BoardPassengerInput) (*domain.Booking, error) {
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

	// CAS update DRIVER_ARRIVED → ON_BOARD
	updated, err := uc.bookingRepo.UpdateStatus(ctx, tx, in.BookingID, domain.BookingDriverArrived, domain.BookingOnBoard)
	if err != nil || updated == nil {
		return nil, domain.ErrConflict
	}

	fromStatus := string(domain.BookingDriverArrived)
	logEntry := &domain.BookingStateLog{
		ID:          uuid.New(),
		BookingID:   in.BookingID,
		FromStatus:  &fromStatus,
		ToStatus:    string(domain.BookingOnBoard),
		TriggeredBy: domain.TriggeredByDriver,
		ActorID:     &in.DriverID,
		Metadata:    map[string]interface{}{"tripInstanceId": in.TripInstanceID.String()},
	}
	if err := uc.bookingRepo.InsertStateLog(ctx, tx, logEntry); err != nil {
		return nil, fmt.Errorf("insert state log: %w", err)
	}

	outboxEvt := &domain.OutboxEvent{
		AggregateType: "booking",
		AggregateID:   in.BookingID,
		EventType:     "booking.boarded",
		Payload: map[string]interface{}{
			"bookingId":      in.BookingID.String(),
			"tripInstanceId": in.TripInstanceID.String(),
			"userId":         booking.UserID.String(),
			"driverId":       in.DriverID.String(),
		},
		Status: domain.OutboxPending,
	}
	if err := uc.outboxRepo.Insert(ctx, tx, outboxEvt); err != nil {
		return nil, fmt.Errorf("insert outbox: %w", err)
	}

	if err := tx.Commit(ctx); err != nil {
		return nil, fmt.Errorf("commit: %w", err)
	}

	return updated, nil
}
