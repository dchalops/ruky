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

// TriggerSOSUseCase records an emergency alert raised by the passenger (or the
// assigned driver) of a booking and publishes `booking.sos_triggered` through
// the outbox so notification-service can alert the operations team.
//
// An SOS never changes the booking state and is never rejected because of the
// booking status: during an emergency the alert must always go out.
type TriggerSOSUseCase struct {
	log         *zap.Logger
	bookingRepo repository.BookingRepository
	outboxRepo  repository.OutboxRepository
	txMgr       repository.TxManager
}

func NewTriggerSOSUseCase(
	log *zap.Logger,
	bookingRepo repository.BookingRepository,
	outboxRepo repository.OutboxRepository,
	txMgr repository.TxManager,
) *TriggerSOSUseCase {
	return &TriggerSOSUseCase{log: log, bookingRepo: bookingRepo, outboxRepo: outboxRepo, txMgr: txMgr}
}

type TriggerSOSInput struct {
	BookingID uuid.UUID
	ActorID   uuid.UUID
	ActorRole string
	Lat       *float64
	Lng       *float64
	Message   string
}

type SOSResult struct {
	SosID       uuid.UUID `json:"sosId"`
	BookingID   uuid.UUID `json:"bookingId"`
	TriggeredAt time.Time `json:"triggeredAt"`
	Message     string    `json:"message"`
}

func (uc *TriggerSOSUseCase) Execute(ctx context.Context, in TriggerSOSInput) (*SOSResult, error) {
	v, err := uc.bookingRepo.FindViewByID(ctx, in.BookingID)
	if err != nil {
		uc.log.Error("sos: find booking failed", zap.String("bookingId", in.BookingID.String()), zap.Error(err))
		return nil, domain.ErrInternal
	}
	if v == nil {
		return nil, domain.ErrBookingNotFound
	}

	isPassenger := v.UserID == in.ActorID
	isDriver := v.DriverID != nil && *v.DriverID == in.ActorID
	if !isPassenger && !isDriver {
		// Same response as a missing booking: do not leak existence.
		return nil, domain.ErrBookingNotFound
	}

	sosID := uuid.New()
	now := time.Now().UTC()

	str := func(id *uuid.UUID) string {
		if id == nil {
			return ""
		}
		return id.String()
	}
	coord := func(f *float64) string {
		if f == nil {
			return ""
		}
		return fmt.Sprintf("%.6f", *f)
	}
	triggeredBy := "PASSENGER"
	if isDriver && !isPassenger {
		triggeredBy = "DRIVER"
	}

	// All payload values are strings: notification-service consumers expect a flat string map.
	evt := &domain.OutboxEvent{
		AggregateType: "booking",
		AggregateID:   in.BookingID,
		EventType:     "booking.sos_triggered",
		Payload: map[string]interface{}{
			"sos_id":           sosID.String(),
			"booking_id":       in.BookingID.String(),
			"trip_instance_id": v.TripInstanceID.String(),
			"route_id":         v.RouteID.String(),
			"passenger_id":     v.UserID.String(),
			"driver_id":        str(v.DriverID),
			"vehicle_id":       str(v.VehicleID),
			"triggered_by":     triggeredBy,
			"actor_id":         in.ActorID.String(),
			"actor_role":       in.ActorRole,
			"lat":              coord(in.Lat),
			"lng":              coord(in.Lng),
			"message":          in.Message,
			"booking_status":   string(v.Status),
			"triggered_at":     now.Format(time.RFC3339),
		},
		Status: domain.OutboxPending,
	}

	tx, err := uc.txMgr.Begin(ctx)
	if err != nil {
		return nil, fmt.Errorf("begin tx: %w", err)
	}
	defer tx.Rollback(ctx) //nolint:errcheck

	if err := uc.outboxRepo.Insert(ctx, tx, evt); err != nil {
		return nil, fmt.Errorf("insert outbox: %w", err)
	}
	if err := tx.Commit(ctx); err != nil {
		return nil, fmt.Errorf("commit: %w", err)
	}

	uc.log.Warn("SOS triggered",
		zap.String("sosId", sosID.String()),
		zap.String("bookingId", in.BookingID.String()),
		zap.String("triggeredBy", triggeredBy),
	)

	return &SOSResult{
		SosID:       sosID,
		BookingID:   in.BookingID,
		TriggeredAt: now,
		Message:     "Alerta SOS enviada al equipo de operaciones de Ruky.",
	}, nil
}
