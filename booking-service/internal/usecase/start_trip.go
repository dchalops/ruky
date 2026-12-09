package usecase

import (
	"context"
	"fmt"
	"time"

	"github.com/google/uuid"
	"github.com/ruky-app/booking-service/internal/config"
	"github.com/ruky-app/booking-service/internal/domain"
	"github.com/ruky-app/booking-service/internal/repository"
	"go.uber.org/zap"
)

type StartTripInput struct {
	TripInstanceID uuid.UUID `json:"tripInstanceId"`
	DriverID       uuid.UUID `json:"driverId"` // from JWT
}

// StartTripUseCase: LOCKED → IN_PROGRESS by the assigned driver.
//
// No scheduler closes seat sales (OPEN → LOCKED) yet, so an OPEN trip is
// locked lazily here when the driver starts it within the start window
// (cfg.TripStartWindowMinutes before departure). Confirmed bookings move to
// DRIVER_ON_WAY (PAID → ASSIGNED → DRIVER_ON_WAY), per the booking state
// machine (ASSIGNED → DRIVER_ON_WAY on trip.started).
type StartTripUseCase struct {
	cfg         *config.Config
	log         *zap.Logger
	bookingRepo repository.BookingRepository
	tripRepo    repository.TripRepository
	outboxRepo  repository.OutboxRepository
	txMgr       repository.TxManager
	now         func() time.Time
}

func NewStartTripUseCase(
	cfg *config.Config,
	log *zap.Logger,
	bookingRepo repository.BookingRepository,
	tripRepo repository.TripRepository,
	outboxRepo repository.OutboxRepository,
	txMgr repository.TxManager,
) *StartTripUseCase {
	return &StartTripUseCase{
		cfg: cfg, log: log, bookingRepo: bookingRepo, tripRepo: tripRepo,
		outboxRepo: outboxRepo, txMgr: txMgr, now: time.Now,
	}
}

func (uc *StartTripUseCase) Execute(ctx context.Context, in StartTripInput) (*domain.TripInstance, error) {
	tx, err := uc.txMgr.Begin(ctx)
	if err != nil {
		return nil, fmt.Errorf("begin tx: %w", err)
	}
	defer tx.Rollback(ctx) //nolint:errcheck

	trip, err := uc.tripRepo.FindByIDForUpdate(ctx, tx, in.TripInstanceID)
	if err != nil || trip == nil {
		return nil, domain.ErrTripNotFound
	}
	if !trip.IsAssignedDriver(in.DriverID) {
		return nil, domain.ErrTripNotStartable
	}

	now := uc.now()

	switch trip.Status {
	case domain.TripLocked:
		// ready to start
	case domain.TripOpen:
		window := time.Duration(uc.cfg.TripStartWindowMinutes) * time.Minute
		startFrom := trip.DepartureDateTime().Add(-window)
		if now.Before(startFrom) {
			return nil, domain.NewAppError(
				domain.ErrTripStartTooEarly.Type, domain.ErrTripStartTooEarly.Title, domain.ErrTripStartTooEarly.Status,
				fmt.Sprintf("Puedes iniciar el viaje desde las %s (%d min antes de la salida).",
					startFrom.In(domain.ServiceLocation).Format("15:04"), uc.cfg.TripStartWindowMinutes),
			)
		}
		if err := uc.tripRepo.UpdateStatus(ctx, tx, trip.ID, domain.TripOpen, domain.TripLocked); err != nil {
			return nil, domain.ErrConflict
		}
		if err := uc.tripRepo.SetLockedAt(ctx, tx, trip.ID, now); err != nil {
			return nil, fmt.Errorf("set locked_at: %w", err)
		}
		if err := uc.outboxRepo.Insert(ctx, tx, &domain.OutboxEvent{
			AggregateType: "trip_instance",
			AggregateID:   trip.ID,
			EventType:     "trip.locked",
			Payload: map[string]interface{}{
				"tripInstanceId":  trip.ID.String(),
				"lockedAt":        now.UTC().Format(time.RFC3339),
				"reason":          "DRIVER_START",
				"passengersCount": trip.PassengersCount,
			},
			Status: domain.OutboxPending,
		}); err != nil {
			return nil, fmt.Errorf("insert outbox: %w", err)
		}
		trip.LockedAt = &now
	default:
		return nil, domain.ErrTripNotLocked
	}

	if err := uc.tripRepo.UpdateStatus(ctx, tx, trip.ID, domain.TripLocked, domain.TripInProgress); err != nil {
		return nil, fmt.Errorf("update status: %w", err)
	}
	if err := uc.tripRepo.SetStartedAt(ctx, tx, trip.ID, now); err != nil {
		return nil, fmt.Errorf("set started_at: %w", err)
	}

	// Confirmed bookings: → DRIVER_ON_WAY
	bookings, err := uc.bookingRepo.FindActiveByTripInstance(ctx, tx, trip.ID)
	if err != nil {
		return nil, fmt.Errorf("find active bookings: %w", err)
	}
	for _, b := range bookings {
		if b.Status != domain.BookingPaid && b.Status != domain.BookingAssigned {
			continue
		}
		path, ok := b.Status.ForwardPath(domain.BookingDriverOnWay)
		if !ok {
			continue
		}
		prev := b.Status
		for _, next := range path {
			updated, err := uc.bookingRepo.UpdateStatus(ctx, tx, b.ID, prev, next)
			if err != nil || updated == nil {
				return nil, domain.ErrConflict
			}
			from := string(prev)
			if err := uc.bookingRepo.InsertStateLog(ctx, tx, &domain.BookingStateLog{
				ID:          uuid.New(),
				BookingID:   b.ID,
				FromStatus:  &from,
				ToStatus:    string(next),
				TriggeredBy: domain.TriggeredByDriver,
				ActorID:     &in.DriverID,
				Metadata:    map[string]interface{}{"tripInstanceId": trip.ID.String(), "action": "trip_start"},
			}); err != nil {
				return nil, fmt.Errorf("insert state log: %w", err)
			}
			prev = next
		}
	}

	outboxEvt := &domain.OutboxEvent{
		AggregateType: "trip_instance",
		AggregateID:   in.TripInstanceID,
		EventType:     "trip.started",
		Payload: map[string]interface{}{
			"tripInstanceId": in.TripInstanceID.String(),
			"driverId":       in.DriverID.String(),
			"startedAt":      now.UTC().Format(time.RFC3339),
		},
		Status: domain.OutboxPending,
	}
	if err := uc.outboxRepo.Insert(ctx, tx, outboxEvt); err != nil {
		return nil, fmt.Errorf("insert outbox: %w", err)
	}

	if err := tx.Commit(ctx); err != nil {
		return nil, fmt.Errorf("commit: %w", err)
	}

	trip.Status = domain.TripInProgress
	trip.StartedAt = &now
	return trip, nil
}
