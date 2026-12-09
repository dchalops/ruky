package usecase

import (
	"context"
	"fmt"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/ruky-app/booking-service/internal/config"
	"github.com/ruky-app/booking-service/internal/domain"
	"github.com/ruky-app/booking-service/internal/repository"
	"go.uber.org/zap"
)

// ═════════════════════════════════════════════════════════════════════
// Stop arrival / departure during an IN_PROGRESS shared trip.
//
// arrive: every confirmed booking that boards at the stop moves to
//         DRIVER_ARRIVED (walking PAID → ASSIGNED → DRIVER_ON_WAY when
//         needed, each step logged). The DRIVER_ARRIVED log entry starts the
//         no-show wait timer used by mark_no_show. Emits trip.driver_arrived
//         per passenger and trip.stop_arrived for the trip.
// depart: allowed once no confirmed passenger of the stop is still waiting
//         to be boarded or marked no-show. Records the departure and emits
//         trip.stop_departed.
// Both are idempotent and only the assigned driver (or an admin) may call them.
// ═════════════════════════════════════════════════════════════════════

type StopActionInput struct {
	TripInstanceID uuid.UUID
	StopID         uuid.UUID
	ActorID        uuid.UUID
	ActorRole      string
}

type StopActionResult struct {
	TripInstanceID    uuid.UUID   `json:"tripInstanceId"`
	StopID            uuid.UUID   `json:"stopId"`
	Status            string      `json:"status"` // ARRIVED | DEPARTED
	At                time.Time   `json:"at"`
	PassengersArrived []uuid.UUID `json:"passengersArrived,omitempty"` // bookings now DRIVER_ARRIVED
	NoShowWaitMinutes int         `json:"noShowWaitMinutes,omitempty"`
	AlreadyRecorded   bool        `json:"alreadyRecorded"`
}

type TripStopsUseCase struct {
	cfg         *config.Config
	log         *zap.Logger
	bookingRepo repository.BookingRepository
	tripRepo    repository.TripRepository
	outboxRepo  repository.OutboxRepository
	txMgr       repository.TxManager
	catalog     CatalogReader
	now         func() time.Time
}

func NewTripStopsUseCase(
	cfg *config.Config,
	log *zap.Logger,
	bookingRepo repository.BookingRepository,
	tripRepo repository.TripRepository,
	outboxRepo repository.OutboxRepository,
	txMgr repository.TxManager,
	catalog CatalogReader,
) *TripStopsUseCase {
	return &TripStopsUseCase{
		cfg: cfg, log: log, bookingRepo: bookingRepo, tripRepo: tripRepo,
		outboxRepo: outboxRepo, txMgr: txMgr, catalog: catalog, now: time.Now,
	}
}

// loadOperableTrip validates the trip, the actor and the stop before mutating.
func (uc *TripStopsUseCase) loadOperableTrip(ctx context.Context, in StopActionInput) (*domain.TripInstance, error) {
	trip, err := uc.tripRepo.FindByID(ctx, in.TripInstanceID)
	if err != nil {
		uc.log.Error("find trip failed", zap.String("tripId", in.TripInstanceID.String()), zap.Error(err))
		return nil, domain.ErrInternal
	}
	if trip == nil {
		return nil, domain.ErrTripNotFound
	}
	if !canOperateTrip(trip, in.ActorID, in.ActorRole) {
		return nil, domain.ErrDriverNotAssigned
	}
	if trip.Status != domain.TripInProgress {
		return nil, domain.ErrTripNotInProgress
	}
	// The stop must belong to the route. If catalog-service is unavailable the
	// check is skipped (graceful degradation: the driver must not be blocked).
	if uc.catalog != nil {
		stops, err := uc.catalog.GetRouteStops(ctx, trip.RouteID)
		if err != nil {
			uc.log.Warn("catalog: stop validation skipped", zap.String("routeId", trip.RouteID.String()), zap.Error(err))
		} else if len(stops) > 0 {
			found := false
			for _, s := range stops {
				if s.ID == in.StopID {
					found = true
					break
				}
			}
			if !found {
				return nil, domain.ErrStopNotOnRoute
			}
		}
	}
	return trip, nil
}

// lockTrip re-reads the trip FOR UPDATE: it serializes stop events of a trip.
func (uc *TripStopsUseCase) lockTrip(ctx context.Context, tx pgx.Tx, id uuid.UUID) error {
	trip, err := uc.tripRepo.FindByIDForUpdate(ctx, tx, id)
	if err != nil || trip == nil {
		return domain.ErrTripNotFound
	}
	if trip.Status != domain.TripInProgress {
		return domain.ErrTripNotInProgress
	}
	return nil
}

func (uc *TripStopsUseCase) lastStopEvent(ctx context.Context, tripID, stopID uuid.UUID) (*domain.TripStopEvent, error) {
	events, err := uc.tripRepo.ListStopEvents(ctx, tripID)
	if err != nil {
		return nil, fmt.Errorf("list stop events: %w", err)
	}
	var last *domain.TripStopEvent
	for _, e := range events {
		if e.StopID == stopID {
			last = e
		}
	}
	return last, nil
}

func triggeredByFor(trip *domain.TripInstance, actorID uuid.UUID) domain.TriggeredBy {
	if trip.IsAssignedDriver(actorID) {
		return domain.TriggeredByDriver
	}
	return domain.TriggeredByAdmin
}

func driverIDString(trip *domain.TripInstance) string {
	if trip.DriverID == nil {
		return ""
	}
	return trip.DriverID.String()
}

// awaitingPickup: confirmed bookings that have not yet reached DRIVER_ARRIVED.
func awaitingPickup(s domain.BookingStatus) bool {
	return s == domain.BookingPaid || s == domain.BookingAssigned || s == domain.BookingDriverOnWay
}

// Arrive — POST /trips/:id/stops/:stopId/arrive
func (uc *TripStopsUseCase) Arrive(ctx context.Context, in StopActionInput) (*StopActionResult, error) {
	trip, err := uc.loadOperableTrip(ctx, in)
	if err != nil {
		return nil, err
	}

	tx, err := uc.txMgr.Begin(ctx)
	if err != nil {
		return nil, fmt.Errorf("begin tx: %w", err)
	}
	defer tx.Rollback(ctx) //nolint:errcheck

	if err := uc.lockTrip(ctx, tx, trip.ID); err != nil {
		return nil, err
	}
	last, err := uc.lastStopEvent(ctx, trip.ID, in.StopID)
	if err != nil {
		return nil, err
	}

	now := uc.now().UTC()
	by := triggeredByFor(trip, in.ActorID)
	result := &StopActionResult{
		TripInstanceID: trip.ID, StopID: in.StopID, Status: domain.StopArrived,
		At: now, NoShowWaitMinutes: uc.cfg.NoShowWaitMinutes,
	}

	if last != nil && last.Event == domain.StopEventArrived {
		result.AlreadyRecorded = true
		result.At = last.CreatedAt
	} else {
		evt := &domain.TripStopEvent{TripInstanceID: trip.ID, StopID: in.StopID, Event: domain.StopEventArrived, ActorID: &in.ActorID}
		if err := uc.tripRepo.InsertStopEvent(ctx, tx, evt); err != nil {
			return nil, fmt.Errorf("insert stop event: %w", err)
		}
		if !evt.CreatedAt.IsZero() {
			result.At = evt.CreatedAt
		}
		if err := uc.outboxRepo.Insert(ctx, tx, &domain.OutboxEvent{
			AggregateType: "trip_instance",
			AggregateID:   trip.ID,
			EventType:     "trip.stop_arrived",
			Payload: map[string]interface{}{
				"tripInstanceId": trip.ID.String(),
				"routeId":        trip.RouteID.String(),
				"stopId":         in.StopID.String(),
				"driverId":       driverIDString(trip),
				"actorId":        in.ActorID.String(),
				"arrivedAt":      result.At.Format(time.RFC3339),
			},
			Status: domain.OutboxPending,
		}); err != nil {
			return nil, fmt.Errorf("insert outbox: %w", err)
		}
	}

	// Even on a repeated arrive, passengers confirmed meanwhile are moved too.
	bookings, err := uc.bookingRepo.FindActiveByTripInstance(ctx, tx, trip.ID)
	if err != nil {
		return nil, fmt.Errorf("find active bookings: %w", err)
	}
	for _, b := range bookings {
		if b.PickupStopID != in.StopID || !awaitingPickup(b.Status) {
			continue
		}
		path, ok := b.Status.ForwardPath(domain.BookingDriverArrived)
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
				TriggeredBy: by,
				ActorID:     &in.ActorID,
				Metadata: map[string]interface{}{
					"tripInstanceId": trip.ID.String(),
					"stopId":         in.StopID.String(),
					"action":         "stop_arrive",
				},
			}); err != nil {
				return nil, fmt.Errorf("insert state log: %w", err)
			}
			prev = next
		}

		// Flat string payload: notification-service consumers expect a string map.
		if err := uc.outboxRepo.Insert(ctx, tx, &domain.OutboxEvent{
			AggregateType: "booking",
			AggregateID:   b.ID,
			EventType:     "trip.driver_arrived",
			Payload: map[string]interface{}{
				"booking_id":       b.ID.String(),
				"passenger_id":     b.UserID.String(),
				"trip_id":          trip.ID.String(),
				"trip_instance_id": trip.ID.String(),
				"route_id":         trip.RouteID.String(),
				"stop_id":          in.StopID.String(),
				"driver_id":        driverIDString(trip),
				"seats":            fmt.Sprintf("%d", b.Seats),
				"wait_minutes":     fmt.Sprintf("%d", uc.cfg.NoShowWaitMinutes),
				"arrived_at":       now.Format(time.RFC3339),
			},
			Status: domain.OutboxPending,
		}); err != nil {
			return nil, fmt.Errorf("insert outbox: %w", err)
		}
		result.PassengersArrived = append(result.PassengersArrived, b.ID)
	}

	if err := tx.Commit(ctx); err != nil {
		return nil, fmt.Errorf("commit: %w", err)
	}
	return result, nil
}

// Depart — POST /trips/:id/stops/:stopId/depart
func (uc *TripStopsUseCase) Depart(ctx context.Context, in StopActionInput) (*StopActionResult, error) {
	trip, err := uc.loadOperableTrip(ctx, in)
	if err != nil {
		return nil, err
	}

	tx, err := uc.txMgr.Begin(ctx)
	if err != nil {
		return nil, fmt.Errorf("begin tx: %w", err)
	}
	defer tx.Rollback(ctx) //nolint:errcheck

	if err := uc.lockTrip(ctx, tx, trip.ID); err != nil {
		return nil, err
	}

	bookings, err := uc.bookingRepo.FindActiveByTripInstance(ctx, tx, trip.ID)
	if err != nil {
		return nil, fmt.Errorf("find active bookings: %w", err)
	}
	pending, boarded := 0, 0
	for _, b := range bookings {
		if b.PickupStopID != in.StopID {
			continue
		}
		switch {
		case awaitingPickup(b.Status) || b.Status == domain.BookingDriverArrived:
			pending++
		case b.Status == domain.BookingOnBoard:
			boarded++
		}
	}
	if pending > 0 {
		return nil, domain.NewAppError(
			domain.ErrPassengersPendingAtStop.Type, domain.ErrPassengersPendingAtStop.Title, domain.ErrPassengersPendingAtStop.Status,
			fmt.Sprintf("Hay %d reserva(s) en esta parada sin abordar ni marcar como no-show. Registra la llegada y resuelve cada pasajero antes de salir.", pending),
		)
	}

	last, err := uc.lastStopEvent(ctx, trip.ID, in.StopID)
	if err != nil {
		return nil, err
	}
	result := &StopActionResult{TripInstanceID: trip.ID, StopID: in.StopID, Status: domain.StopDeparted, At: uc.now().UTC()}
	if last != nil && last.Event == domain.StopEventDeparted {
		result.AlreadyRecorded = true
		result.At = last.CreatedAt
		return result, nil
	}

	evt := &domain.TripStopEvent{TripInstanceID: trip.ID, StopID: in.StopID, Event: domain.StopEventDeparted, ActorID: &in.ActorID}
	if err := uc.tripRepo.InsertStopEvent(ctx, tx, evt); err != nil {
		return nil, fmt.Errorf("insert stop event: %w", err)
	}
	if !evt.CreatedAt.IsZero() {
		result.At = evt.CreatedAt
	}
	if err := uc.outboxRepo.Insert(ctx, tx, &domain.OutboxEvent{
		AggregateType: "trip_instance",
		AggregateID:   trip.ID,
		EventType:     "trip.stop_departed",
		Payload: map[string]interface{}{
			"tripInstanceId":    trip.ID.String(),
			"routeId":           trip.RouteID.String(),
			"stopId":            in.StopID.String(),
			"driverId":          driverIDString(trip),
			"actorId":           in.ActorID.String(),
			"boardedBookings":   boarded,
			"departedAt":        result.At.Format(time.RFC3339),
			"arrivalRegistered": last != nil && last.Event == domain.StopEventArrived,
		},
		Status: domain.OutboxPending,
	}); err != nil {
		return nil, fmt.Errorf("insert outbox: %w", err)
	}

	if err := tx.Commit(ctx); err != nil {
		return nil, fmt.Errorf("commit: %w", err)
	}
	return result, nil
}
