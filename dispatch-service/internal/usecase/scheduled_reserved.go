package usecase

import (
	"context"
	"time"

	"github.com/google/uuid"
	"github.com/ruky-ec/dispatch-service/internal/client"
	"github.com/ruky-ec/dispatch-service/internal/domain"
	"github.com/ruky-ec/dispatch-service/internal/repository"
	"go.uber.org/zap"
)

// reservationDeps lets the activation job hand a scheduled ride straight to
// the driver who took it in advance.
type reservationDeps struct {
	board      repository.DriverBoardRepository
	offerRepo  repository.OfferRepository
	outboxRepo repository.OutboxRepository
	users      client.UserClient
}

// WithReservations enables direct assignment of taken scheduled rides.
func (uc *scheduledActivationUseCase) WithReservations(
	board repository.DriverBoardRepository,
	offerRepo repository.OfferRepository,
	outboxRepo repository.OutboxRepository,
	users client.UserClient,
) ScheduledActivationUseCase {
	uc.reservations = &reservationDeps{board: board, offerRepo: offerRepo, outboxRepo: outboxRepo, users: users}
	return uc
}

// reservedDriver returns the driver who took the ride if they can run it now
// (not on another private trip, still allowed to work); nil otherwise.
func (uc *scheduledActivationUseCase) reservedDriver(ctx context.Context, id uuid.UUID) *uuid.UUID {
	if uc.reservations == nil {
		return nil
	}
	driverID, err := uc.reservations.board.GetReservation(ctx, id)
	if err != nil || driverID == nil {
		return nil
	}
	if active, err := uc.requestRepo.GetActiveByDriver(ctx, *driverID); err != nil || active != nil {
		uc.log.Info("reserved driver busy, searching another one",
			zap.String("requestId", id.String()), zap.String("driverId", driverID.String()))
		return nil
	}
	if uc.reservations.users != nil {
		if a, err := uc.reservations.users.DriverAccess(ctx, *driverID); err == nil && !a.Allowed {
			uc.log.Info("reserved driver not allowed to work, searching another one",
				zap.String("requestId", id.String()), zap.String("driverId", driverID.String()))
			return nil
		}
	}
	return driverID
}

// assignReserved moves SCHEDULED -> ASSIGNED to the driver who took the ride.
// Returns false (no error) when the request was no longer SCHEDULED.
func (uc *scheduledActivationUseCase) assignReserved(ctx context.Context, id, driverID uuid.UUID, now time.Time) (bool, error) {
	tx, err := uc.txMgr.Begin(ctx)
	if err != nil {
		return false, err
	}
	defer tx.Rollback(ctx)

	req, err := uc.requestRepo.GetByIDForUpdate(ctx, tx, id)
	if err != nil || req == nil {
		return false, err
	}
	won, err := uc.requestRepo.CompareAndSetStatus(ctx, tx, id, domain.StatusScheduled, domain.StatusAssigned, map[string]interface{}{
		"assigned_driver_id": driverID,
		"assigned_at":        now,
	})
	if err != nil || !won {
		return false, err
	}

	// An ACCEPTED offer keeps the history consistent (and keeps this driver
	// out of a later search if they back out).
	offer := &domain.DispatchOffer{
		RequestID: id, DriverID: driverID, Status: domain.OfferStatusAccepted,
		Score: 1, ExpiresAt: now, PickupETASeconds: req.PickupETASecs,
	}
	if err := uc.reservations.offerRepo.Create(ctx, tx, offer); err != nil {
		return false, err
	}

	fromStatus := string(domain.StatusScheduled)
	if err := uc.stateLogRepo.Insert(ctx, tx, &domain.DispatchStateLog{
		RequestID:   id,
		FromStatus:  &fromStatus,
		ToStatus:    string(domain.StatusAssigned),
		TriggeredBy: domain.ActorSystem,
		Metadata: map[string]interface{}{
			"reason":    "scheduled_reserved_driver",
			"driver_id": driverID.String(),
		},
	}); err != nil {
		return false, err
	}

	eta := req.PickupETASecs
	if err := uc.reservations.outboxRepo.Insert(ctx, tx, &domain.OutboxEvent{
		AggregateType: domain.AggregateDispatchRequest,
		AggregateID:   id,
		EventType:     domain.EventDriverAssigned,
		Payload: map[string]interface{}{
			"request_id":         id.String(),
			"passenger_id":       req.PassengerID.String(),
			"driver_id":          driverID.String(),
			"offer_id":           offer.ID.String(),
			"pickup_eta_seconds": eta,
			"eta_minutes":        (eta + 59) / 60,
			"fare":               money(req.Fare),
			"currency":           req.Currency,
			"assigned_at":        rfc3339(now),
			"scheduled":          true,
		},
	}); err != nil {
		return false, err
	}
	if err := tx.Commit(ctx); err != nil {
		return false, err
	}

	uc.hub.Broadcast(id.String(), wsMessage(domain.WSDriverAccepted, id, domain.StatusAssigned, map[string]interface{}{
		"driver_id":          driverID.String(),
		"offer_id":           offer.ID.String(),
		"pickup_eta_seconds": eta,
	}))
	uc.log.Info("scheduled ride assigned to the driver who took it",
		zap.String("requestId", id.String()), zap.String("driverId", driverID.String()))
	return true, nil
}
