package usecase

import (
	"context"
	"fmt"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/ruky-app/booking-service/internal/domain"
	"github.com/ruky-app/booking-service/internal/repository"
	"go.uber.org/zap"
)

// ═════════════════════════════════════════════════════════════════════
// Minimum-passengers rule (shared routes), in two moments:
//
// 1. checkBefore (3 h) before departure, for each unit (driver trip):
//    - passengers >= route minimum → confirmed (min_passengers_checked_at);
//    - below the minimum → the DRIVER is asked whether they run it anyway
//      (trip.min_decision_requested push). Accept → confirmed and passengers
//      get booking.trip_confirmed; decline → cancelled.
//    Waiting pools (no unit) keep waiting: a driver may still take the
//    schedule late, until departure, under their own responsibility.
// 2. finalNotice (15 min) before departure:
//    - units still waiting for the driver's answer → cancelled
//      (MIN_PASSENGERS_NOT_MET), so passengers learn it ≥ 15 min before;
//    - waiting pools still without unit → passengers are warned
//      (booking.unit_pending_notice: still looking for a driver).
// 3. At departure: waiting pools still without unit → cancelled
//    (NO_UNIT_AVAILABLE).
// 3b. At departure, units with a driver: passengers get trip.departure_wait
//    (the driver waits ROUTE_WAIT_MINUTES, catalog parameter, default 5).
// 4. startGrace (60 min) after departure: a unit the driver never started
//    is cancelled (TRIP_NOT_STARTED) with a full refund — no booking is left
//    active on a past day.
// A cancellation releases seats, refunds in full (booking.cancelled → payment
// + passenger push) and, for a unit, tells the driver (trip.cancelled) the
// other schedules of the day with passengers waiting for a unit.
//
// The route minimum is catalog routes.min_passengers, else defaultMin.
// Trips missed while the service was down are checked as soon as it runs.
// ═════════════════════════════════════════════════════════════════════

// RouteReader reads the route's name and minimum passengers.
type RouteReader interface {
	GetRoute(ctx context.Context, routeID uuid.UUID) (*domain.RouteInfo, error)
}

type MinPassengersOutcome string

const (
	MinPassengersConfirmed MinPassengersOutcome = "CONFIRMED"
	MinPassengersCancelled MinPassengersOutcome = "CANCELLED"
	MinPassengersSkipped   MinPassengersOutcome = "SKIPPED"
	// MinPassengersAwaitingDriver: below the minimum, the driver was asked.
	MinPassengersAwaitingDriver MinPassengersOutcome = "AWAITING_DRIVER"
)

// Driver answers for a trip below the minimum.
const (
	MinDecisionAccepted = "ACCEPTED"
	MinDecisionDeclined = "DECLINED"
)

type CheckMinPassengersUseCase struct {
	log         *zap.Logger
	bookingRepo repository.BookingRepository
	tripRepo    repository.TripRepository
	outboxRepo  repository.OutboxRepository
	txMgr       repository.TxManager
	routes      RouteReader
	defaultMin  int
	checkBefore time.Duration
	finalNotice time.Duration
	startGrace  time.Duration
	now         func() time.Time
	// departureWait reads ROUTE_WAIT_MINUTES (see departure_notice.go).
	departureWait func(ctx context.Context) int
}

// WithStartGrace sets how long after departure a trip may still be started.
func (uc *CheckMinPassengersUseCase) WithStartGrace(d time.Duration) *CheckMinPassengersUseCase {
	if d > 0 {
		uc.startGrace = d
	}
	return uc
}

// ExpireNotStarted cancels the trips not started startGrace after their
// departure; returns how many were cancelled.
func (uc *CheckMinPassengersUseCase) ExpireNotStarted(ctx context.Context) (int, error) {
	stale, err := uc.tripRepo.FindNotStarted(ctx, uc.now().Add(-uc.startGrace), 100)
	if err != nil {
		return 0, fmt.Errorf("find trips not started: %w", err)
	}
	cancelled := 0
	for _, t := range stale {
		ok, err := uc.ExpireTrip(ctx, t.ID)
		if err != nil {
			uc.log.Warn("expire trip failed", zap.String("tripId", t.ID.String()), zap.Error(err))
			continue
		}
		if ok {
			cancelled++
		}
	}
	return cancelled, nil
}

// ExpireTrip cancels one trip that was never started (full refund, passenger
// and driver push). A trip already started or closed is left alone.
func (uc *CheckMinPassengersUseCase) ExpireTrip(ctx context.Context, tripID uuid.UUID) (bool, error) {
	trip, err := uc.tripRepo.FindByID(ctx, tripID)
	if err != nil || trip == nil {
		return false, err
	}
	minimum, routeName, err := uc.routeInfo(ctx, trip.RouteID)
	if err != nil {
		// The name only decorates the push: cancel anyway.
		minimum, routeName = uc.defaultMin, ""
	}

	tx, err := uc.txMgr.Begin(ctx)
	if err != nil {
		return false, err
	}
	defer tx.Rollback(ctx) //nolint:errcheck

	trip, err = uc.tripRepo.FindByIDForUpdate(ctx, tx, tripID)
	if err != nil || trip == nil {
		return false, err
	}
	switch trip.Status {
	case domain.TripScheduled, domain.TripOpen, domain.TripLocked:
	default:
		return false, nil
	}
	now := uc.now()
	if now.Before(trip.DepartureDateTime().Add(uc.startGrace)) {
		return false, nil
	}
	reason := domain.ReasonTripNotStarted
	if !trip.HasUnit() {
		reason = domain.ReasonNoUnitAvailable
	}
	if err := uc.cancelLocked(ctx, tx, trip, reason, minimum, routeName, now, true); err != nil {
		return false, err
	}
	return true, tx.Commit(ctx)
}

// WithFinalNotice sets the last moment (before departure) for the driver's
// answer and for a late take; passengers learn the outcome by then.
func (uc *CheckMinPassengersUseCase) WithFinalNotice(d time.Duration) *CheckMinPassengersUseCase {
	if d > 0 {
		uc.finalNotice = d
	}
	return uc
}

func NewCheckMinPassengersUseCase(
	log *zap.Logger,
	bookingRepo repository.BookingRepository,
	tripRepo repository.TripRepository,
	outboxRepo repository.OutboxRepository,
	txMgr repository.TxManager,
	routes RouteReader,
	defaultMin int,
	checkBefore time.Duration,
) *CheckMinPassengersUseCase {
	if defaultMin < 1 {
		defaultMin = 1
	}
	return &CheckMinPassengersUseCase{
		log: log, bookingRepo: bookingRepo, tripRepo: tripRepo, outboxRepo: outboxRepo,
		txMgr: txMgr, routes: routes, defaultMin: defaultMin, checkBefore: checkBefore,
		finalNotice: 15 * time.Minute, startGrace: 60 * time.Minute, now: time.Now,
	}
}

// Run checks every interval until ctx is cancelled (first pass right away).
func (uc *CheckMinPassengersUseCase) Run(ctx context.Context, interval time.Duration) {
	ticker := time.NewTicker(interval)
	defer ticker.Stop()
	for {
		if _, err := uc.Execute(ctx); err != nil {
			uc.log.Error("min passengers sweep failed", zap.Error(err))
		}
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
		}
	}
}

// Execute checks the trips that reached their check time; returns how many
// were cancelled.
func (uc *CheckMinPassengersUseCase) Execute(ctx context.Context) (int, error) {
	expired, err := uc.ExpireNotStarted(ctx)
	if err != nil {
		uc.log.Error("expire trips not started failed", zap.Error(err))
	}
	// At departure: tell passengers how long the driver waits.
	if _, err := uc.NotifyDepartures(ctx); err != nil {
		uc.log.Error("departure notices failed", zap.Error(err))
	}
	due, err := uc.tripRepo.FindDueMinPassengersCheck(ctx, uc.now().Add(uc.checkBefore), 100)
	if err != nil {
		return 0, fmt.Errorf("find trips to check: %w", err)
	}
	cancelled := expired
	for _, t := range due {
		outcome, err := uc.CheckTrip(ctx, t.ID)
		if err != nil {
			uc.log.Warn("min passengers check failed", zap.String("tripId", t.ID.String()), zap.Error(err))
			continue
		}
		if outcome == MinPassengersCancelled {
			cancelled++
		}
	}
	return cancelled, nil
}

// routeInfo returns the route minimum and display name.
func (uc *CheckMinPassengersUseCase) routeInfo(ctx context.Context, routeID uuid.UUID) (int, string, error) {
	minimum := uc.defaultMin
	routeName := ""
	if uc.routes == nil {
		return minimum, routeName, nil
	}
	route, err := uc.routes.GetRoute(ctx, routeID)
	if err != nil {
		return 0, "", err
	}
	if route != nil {
		if route.MinPassengers != nil && *route.MinPassengers > 0 {
			minimum = *route.MinPassengers
		}
		routeName = route.Name
		if route.ShortName != nil && *route.ShortName != "" {
			routeName = *route.ShortName + " " + route.Name
		}
	}
	return minimum, routeName, nil
}

// CheckTrip applies the rule to one trip.
func (uc *CheckMinPassengersUseCase) CheckTrip(ctx context.Context, tripID uuid.UUID) (MinPassengersOutcome, error) {
	trip, err := uc.tripRepo.FindByID(ctx, tripID)
	if err != nil || trip == nil {
		return MinPassengersSkipped, err
	}
	// Route data outside the transaction (HTTP call). Never cancel a trip on
	// a guess: on error, retry on the next sweep.
	minimum, routeName, err := uc.routeInfo(ctx, trip.RouteID)
	if err != nil {
		return MinPassengersSkipped, fmt.Errorf("route lookup: %w", err)
	}

	tx, err := uc.txMgr.Begin(ctx)
	if err != nil {
		return MinPassengersSkipped, err
	}
	defer tx.Rollback(ctx) //nolint:errcheck

	trip, err = uc.tripRepo.FindByIDForUpdate(ctx, tx, tripID)
	if err != nil || trip == nil {
		return MinPassengersSkipped, err
	}
	if trip.Status != domain.TripScheduled && trip.Status != domain.TripOpen {
		return MinPassengersSkipped, nil
	}
	state, err := uc.tripRepo.GetMinState(ctx, tx, trip.ID)
	if err != nil {
		return MinPassengersSkipped, fmt.Errorf("min state: %w", err)
	}
	if state != nil && state.CheckedAt != nil {
		return MinPassengersSkipped, nil // already confirmed
	}

	now := uc.now()
	pastFinal := !now.Before(trip.DepartureDateTime().Add(-uc.finalNotice))

	if !trip.HasUnit() {
		if !now.Before(trip.DepartureDateTime()) {
			// Departure time and no driver took it.
			if err := uc.cancelLocked(ctx, tx, trip, domain.ReasonNoUnitAvailable, minimum, routeName, now, false); err != nil {
				return MinPassengersSkipped, err
			}
			return MinPassengersCancelled, tx.Commit(ctx)
		}
		if pastFinal && (state == nil || state.DecisionRequestedAt == nil) && trip.PassengersCount > 0 {
			// 15 min before: warn the waiting passengers (once); a driver may
			// still take it until departure.
			if err := uc.warnWaitingPool(ctx, tx, trip, routeName, now); err != nil {
				return MinPassengersSkipped, err
			}
			return MinPassengersAwaitingDriver, tx.Commit(ctx)
		}
		return MinPassengersSkipped, nil // a driver may still take it late
	}

	if trip.PassengersCount >= minimum {
		if err := uc.tripRepo.MarkMinPassengersChecked(ctx, tx, trip.ID, now); err != nil {
			return MinPassengersSkipped, fmt.Errorf("mark checked: %w", err)
		}
		if err := tx.Commit(ctx); err != nil {
			return MinPassengersSkipped, fmt.Errorf("commit: %w", err)
		}
		uc.log.Info("trip reached minimum passengers",
			zap.String("tripId", trip.ID.String()), zap.Int("passengers", trip.PassengersCount), zap.Int("minimum", minimum))
		return MinPassengersConfirmed, nil
	}

	if pastFinal {
		// The driver did not confirm in time: passengers are told now (≥ 15 min before).
		if err := uc.cancelLocked(ctx, tx, trip, domain.ReasonMinPassengersNotMet, minimum, routeName, now, true); err != nil {
			return MinPassengersSkipped, err
		}
		return MinPassengersCancelled, tx.Commit(ctx)
	}
	if state != nil && state.DecisionRequestedAt != nil {
		return MinPassengersAwaitingDriver, nil
	}

	// Below the minimum: ask the driver whether they run it anyway.
	deadline := trip.DepartureDateTime().Add(-uc.finalNotice)
	if err := uc.tripRepo.MarkMinDecisionRequested(ctx, tx, trip.ID, now); err != nil {
		return MinPassengersSkipped, fmt.Errorf("mark decision requested: %w", err)
	}
	if err := uc.outboxRepo.Insert(ctx, tx, &domain.OutboxEvent{
		AggregateType: "trip_instance",
		AggregateID:   trip.ID,
		EventType:     "trip.min_decision_requested",
		Payload: map[string]interface{}{
			"tripInstanceId":   trip.ID.String(),
			"driverId":         uuidPtrStr(trip.DriverID),
			"routeName":        routeName,
			"departureDate":    trip.DepartureDate.Format("2006-01-02"),
			"departureTime":    trip.DepartureTime.Format("15:04"),
			"passengers":       trip.PassengersCount,
			"minPassengers":    minimum,
			"decisionDeadline": deadline.Format(time.RFC3339),
		},
		Status: domain.OutboxPending,
	}); err != nil {
		return MinPassengersSkipped, fmt.Errorf("insert outbox: %w", err)
	}
	if err := tx.Commit(ctx); err != nil {
		return MinPassengersSkipped, fmt.Errorf("commit: %w", err)
	}
	uc.log.Info("trip below minimum: driver asked to confirm",
		zap.String("tripId", trip.ID.String()), zap.Int("passengers", trip.PassengersCount), zap.Int("minimum", minimum))
	return MinPassengersAwaitingDriver, nil
}

// DriverDecision records the driver's answer for their trip below the
// minimum: accept → confirmed (passengers notified); decline → cancelled.
func (uc *CheckMinPassengersUseCase) DriverDecision(ctx context.Context, driverID, tripID uuid.UUID, accept bool) error {
	trip, err := uc.tripRepo.FindByID(ctx, tripID)
	if err != nil {
		return err
	}
	if trip == nil || !trip.IsAssignedDriver(driverID) {
		return domain.ErrTripNotFound
	}
	minimum, routeName, err := uc.routeInfo(ctx, trip.RouteID)
	if err != nil {
		return fmt.Errorf("route lookup: %w", err)
	}

	tx, err := uc.txMgr.Begin(ctx)
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx) //nolint:errcheck
	trip, err = uc.tripRepo.FindByIDForUpdate(ctx, tx, tripID)
	if err != nil || trip == nil {
		return domain.ErrTripNotFound
	}
	if trip.Status != domain.TripScheduled && trip.Status != domain.TripOpen {
		return domain.ErrTripNotBookable
	}
	state, err := uc.tripRepo.GetMinState(ctx, tx, trip.ID)
	if err != nil {
		return fmt.Errorf("min state: %w", err)
	}
	if state != nil && state.CheckedAt != nil {
		return nil // already confirmed: idempotent
	}
	now := uc.now()

	if !accept {
		if err := uc.tripRepo.SetMinDecision(ctx, tx, trip.ID, MinDecisionDeclined); err != nil {
			return err
		}
		if err := uc.cancelLocked(ctx, tx, trip, domain.ReasonMinPassengersNotMet, minimum, routeName, now, false); err != nil {
			return err
		}
		return tx.Commit(ctx)
	}

	if err := uc.tripRepo.SetMinDecision(ctx, tx, trip.ID, MinDecisionAccepted); err != nil {
		return err
	}
	if err := uc.tripRepo.MarkMinPassengersChecked(ctx, tx, trip.ID, now); err != nil {
		return fmt.Errorf("mark checked: %w", err)
	}
	bookings, err := uc.bookingRepo.FindActiveByTripInstance(ctx, tx, trip.ID)
	if err != nil {
		return fmt.Errorf("find bookings: %w", err)
	}
	for _, b := range bookings {
		if err := uc.outboxRepo.Insert(ctx, tx, &domain.OutboxEvent{
			AggregateType: "booking",
			AggregateID:   b.ID,
			EventType:     "booking.trip_confirmed",
			Payload: map[string]interface{}{
				"bookingId":      b.ID.String(),
				"userId":         b.UserID.String(),
				"tripInstanceId": trip.ID.String(),
				"routeName":      routeName,
				"departureDate":  trip.DepartureDate.Format("2006-01-02"),
				"departureTime":  trip.DepartureTime.Format("15:04"),
				"seats":          b.Seats,
			},
			Status: domain.OutboxPending,
		}); err != nil {
			return fmt.Errorf("insert outbox: %w", err)
		}
	}
	return tx.Commit(ctx)
}

// cancelLocked cancels a locked trip and its active bookings (full refund,
// seats released, passenger push via booking.cancelled). notifyDriver sends
// trip.cancelled with alternatives to the trip's driver.
func (uc *CheckMinPassengersUseCase) cancelLocked(
	ctx context.Context, tx pgx.Tx, trip *domain.TripInstance,
	reason string, minimum int, routeName string, now time.Time, notifyDriver bool,
) error {
	bookings, err := uc.bookingRepo.FindActiveByTripInstance(ctx, tx, trip.ID)
	if err != nil {
		return fmt.Errorf("find bookings: %w", err)
	}
	if err := uc.tripRepo.SetCancelled(ctx, tx, trip.ID, reason, now); err != nil {
		return fmt.Errorf("cancel trip: %w", err)
	}

	departureDate := trip.DepartureDate.Format("2006-01-02")
	departureTime := trip.DepartureTime.Format("15:04")
	passengerIDs := []string{}
	for _, b := range bookings {
		if !b.Status.CanTransitionTo(domain.BookingCancelledSystem) {
			continue
		}
		updated, err := uc.bookingRepo.UpdateStatus(ctx, tx, b.ID, b.Status, domain.BookingCancelledSystem)
		if err != nil || updated == nil {
			return fmt.Errorf("cancel booking %s: %v", b.ID, err)
		}
		if err := uc.bookingRepo.InsertCancellation(ctx, tx, &domain.Cancellation{
			ID:            uuid.New(),
			BookingID:     b.ID,
			CancelledBy:   "SYSTEM",
			Reason:        reason,
			PolicyApplied: domain.PolicyFullRefund,
			RefundAmount:  b.LockedFare,
		}); err != nil {
			return fmt.Errorf("insert cancellation: %w", err)
		}
		if err := uc.tripRepo.ReleaseBookingSeats(ctx, tx, b.ID); err != nil {
			return fmt.Errorf("release seats: %w", err)
		}
		if err := uc.tripRepo.DecrementPassengers(ctx, tx, trip.ID, b.Seats); err != nil {
			return fmt.Errorf("decrement passengers: %w", err)
		}
		from := string(b.Status)
		if err := uc.bookingRepo.InsertStateLog(ctx, tx, &domain.BookingStateLog{
			ID:          uuid.New(),
			BookingID:   b.ID,
			FromStatus:  &from,
			ToStatus:    string(domain.BookingCancelledSystem),
			TriggeredBy: domain.TriggeredBySystem,
			Metadata: map[string]interface{}{
				"reason": reason, "minimum": minimum, "passengers": trip.PassengersCount,
			},
		}); err != nil {
			return fmt.Errorf("insert state log: %w", err)
		}
		transactionID := ""
		if b.PaymentID != nil {
			transactionID = b.PaymentID.String()
		}
		if err := uc.outboxRepo.Insert(ctx, tx, &domain.OutboxEvent{
			AggregateType: "booking",
			AggregateID:   b.ID,
			EventType:     "booking.cancelled",
			Payload: map[string]interface{}{
				"bookingId":      b.ID.String(),
				"userId":         b.UserID.String(),
				"tripInstanceId": trip.ID.String(),
				"driverId":       uuidPtrStr(trip.DriverID),
				"transactionId":  transactionID,
				"refundAmount":   b.LockedFare.String(),
				"feeCharged":     "0",
				"policy":         string(domain.PolicyFullRefund),
				"reason":         reason,
				"cancelledBy":    "SYSTEM",
				"routeName":      routeName,
				"departureDate":  departureDate,
				"departureTime":  departureTime,
				"minPassengers":  minimum,
				"seats":          b.Seats,
			},
			Status: domain.OutboxPending,
		}); err != nil {
			return fmt.Errorf("insert outbox: %w", err)
		}
		passengerIDs = append(passengerIDs, b.UserID.String())
	}

	if trip.HasUnit() && notifyDriver {
		if err := uc.outboxRepo.Insert(ctx, tx, &domain.OutboxEvent{
			AggregateType: "trip_instance",
			AggregateID:   trip.ID,
			EventType:     "trip.cancelled",
			Payload: map[string]interface{}{
				"tripInstanceId": trip.ID.String(),
				"routeId":        trip.RouteID.String(),
				"routeName":      routeName,
				"driverId":       uuidPtrStr(trip.DriverID),
				"vehicleId":      uuidPtrStr(trip.VehicleID),
				"departureDate":  departureDate,
				"departureTime":  departureTime,
				"reason":         reason,
				"minPassengers":  minimum,
				"passengers":     trip.PassengersCount,
				"passengerIds":   passengerIDs,
				"alternatives":   uc.alternatives(ctx, trip, now),
			},
			Status: domain.OutboxPending,
		}); err != nil {
			return fmt.Errorf("insert trip outbox: %w", err)
		}
	}
	uc.log.Warn("trip cancelled at minimum-passengers check", zap.String("reason", reason),
		zap.String("tripId", trip.ID.String()), zap.Int("passengers", trip.PassengersCount),
		zap.Int("minimum", minimum), zap.Int("bookingsCancelled", len(passengerIDs)))
	return nil
}

// alternatives lists the other schedules of the trip's day that still have
// passengers waiting for a unit and can be taken ("MM-01 18:00 · 2 pasajeros").
func (uc *CheckMinPassengersUseCase) alternatives(ctx context.Context, trip *domain.TripInstance, now time.Time) []string {
	out := []string{}
	// Schedules still open to a (late) take: not departed yet.
	pools, err := uc.tripRepo.ListPendingWithPassengers(ctx, trip.DepartureDate, now)
	if err != nil {
		uc.log.Warn("alternatives lookup failed", zap.Error(err))
		return out
	}
	for _, p := range pools {
		if p.ScheduleID == trip.ScheduleID {
			continue
		}
		name := ""
		if uc.routes != nil {
			if r, err := uc.routes.GetRoute(ctx, p.RouteID); err == nil && r != nil {
				name = r.Name
				if r.ShortName != nil && *r.ShortName != "" {
					name = *r.ShortName
				}
			}
		}
		plural := "pasajeros"
		if p.PassengersCount == 1 {
			plural = "pasajero"
		}
		out = append(out, fmt.Sprintf("%s %s · %d %s", name, p.DepartureTime.Format("15:04"), p.PassengersCount, plural))
	}
	return out
}

// warnWaitingPool tells the passengers waiting without unit, 15 min before
// departure, that a driver may still take the trip until departure; if none
// does, it is cancelled with no charge. Reuses min_decision_requested_at as
// the "already warned" marker of the pool.
func (uc *CheckMinPassengersUseCase) warnWaitingPool(ctx context.Context, tx pgx.Tx, trip *domain.TripInstance, routeName string, now time.Time) error {
	if err := uc.tripRepo.MarkMinDecisionRequested(ctx, tx, trip.ID, now); err != nil {
		return fmt.Errorf("mark pool warned: %w", err)
	}
	bookings, err := uc.bookingRepo.FindActiveByTripInstance(ctx, tx, trip.ID)
	if err != nil {
		return fmt.Errorf("find bookings: %w", err)
	}
	for _, b := range bookings {
		if err := uc.outboxRepo.Insert(ctx, tx, &domain.OutboxEvent{
			AggregateType: "booking",
			AggregateID:   b.ID,
			EventType:     "booking.unit_pending_notice",
			Payload: map[string]interface{}{
				"bookingId":      b.ID.String(),
				"userId":         b.UserID.String(),
				"tripInstanceId": trip.ID.String(),
				"routeName":      routeName,
				"departureDate":  trip.DepartureDate.Format("2006-01-02"),
				"departureTime":  trip.DepartureTime.Format("15:04"),
			},
			Status: domain.OutboxPending,
		}); err != nil {
			return fmt.Errorf("insert outbox: %w", err)
		}
	}
	return nil
}
