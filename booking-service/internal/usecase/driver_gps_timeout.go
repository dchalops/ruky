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
// driver.gps_timeout — Caso 5E (docs/06-algoritmos/03-matching-edge-cases.md,
// handle_driver_gps_timeout):
//
//  1. Lock the trip; ignore unless it is LOCKED/IN_PROGRESS and still
//     assigned to the driver (stale/repeated events are no-ops).
//  2. Ask matching-service for a replacement (excluding the driver and the
//     vehicle, capacity ≥ passengers) → update the trip, emit
//     trip.driver_reassigned.
//  3. No replacement:
//     IN_PROGRESS → passengers on board: never cancel; emit
//                   trip.emergency_no_driver (ops alert, deduplicated).
//     LOCKED      → cancel the trip + its bookings with full refund
//                   (booking.emergency_cancelled per booking).
// ═════════════════════════════════════════════════════════════════════

type GPSTimeoutOutcome string

const (
	GPSTimeoutIgnored    GPSTimeoutOutcome = "IGNORED"
	GPSTimeoutReassigned GPSTimeoutOutcome = "REASSIGNED"
	GPSTimeoutEmergency  GPSTimeoutOutcome = "EMERGENCY"
	GPSTimeoutCancelled  GPSTimeoutOutcome = "CANCELLED"

	gpsTimeoutReason = "GPS_TIMEOUT"
	// Repeated timeouts for the same trip+driver inside this window do not
	// raise a second emergency alert.
	emergencyAlertDedupWindow = 15 * time.Minute
	maxReassignAttempts       = 3
)

type DriverGPSTimeoutInput struct {
	DriverID          uuid.UUID
	TripInstanceID    uuid.UUID
	SecondsWithoutGPS float64
	LastKnownLocation map[string]interface{} // {lat, lng} as published by location-service
	LastSeenAt        string
}

type DriverGPSTimeoutUseCase struct {
	log         *zap.Logger
	bookingRepo repository.BookingRepository
	tripRepo    repository.TripRepository
	outboxRepo  repository.OutboxRepository
	txMgr       repository.TxManager
	matching    MatchingClient
	now         func() time.Time
}

func NewDriverGPSTimeoutUseCase(
	log *zap.Logger,
	bookingRepo repository.BookingRepository,
	tripRepo repository.TripRepository,
	outboxRepo repository.OutboxRepository,
	txMgr repository.TxManager,
	matching MatchingClient,
) *DriverGPSTimeoutUseCase {
	return &DriverGPSTimeoutUseCase{
		log: log, bookingRepo: bookingRepo, tripRepo: tripRepo,
		outboxRepo: outboxRepo, txMgr: txMgr, matching: matching, now: time.Now,
	}
}

func (uc *DriverGPSTimeoutUseCase) Execute(ctx context.Context, in DriverGPSTimeoutInput) (GPSTimeoutOutcome, error) {
	tx, err := uc.txMgr.Begin(ctx)
	if err != nil {
		return "", err
	}
	defer tx.Rollback(ctx) //nolint:errcheck

	// ─── PASO 1: lock + validate ────────────────────────────────
	trip, err := uc.tripRepo.FindByIDForUpdate(ctx, tx, in.TripInstanceID)
	if err != nil || trip == nil {
		return GPSTimeoutIgnored, nil
	}
	if trip.Status != domain.TripLocked && trip.Status != domain.TripInProgress {
		return GPSTimeoutIgnored, nil
	}
	if trip.DriverID == nil || *trip.DriverID != in.DriverID {
		return GPSTimeoutIgnored, nil // already reassigned
	}

	bookings, err := uc.bookingRepo.FindActiveByTripInstance(ctx, tx, trip.ID)
	if err != nil {
		return "", fmt.Errorf("find bookings: %w", err)
	}
	passengerIDs, bookingIDs := passengersOf(bookings)

	uc.log.Warn("driver GPS timeout: attempting reassignment",
		zap.String("tripId", trip.ID.String()), zap.String("driverId", in.DriverID.String()),
		zap.String("tripStatus", string(trip.Status)), zap.Float64("secondsWithoutGps", in.SecondsWithoutGPS))

	// ─── PASO 2: reassignment ───────────────────────────────────
	if match := uc.findReplacement(ctx, trip); match != nil {
		if err := uc.tripRepo.UpdateDriver(ctx, tx, trip.ID, match.VehicleID, match.DriverID); err != nil {
			return "", fmt.Errorf("update driver: %w", err)
		}
		if err := uc.outboxRepo.Insert(ctx, tx, &domain.OutboxEvent{
			AggregateType: "trip_instance",
			AggregateID:   trip.ID,
			EventType:     "trip.driver_reassigned",
			Payload: map[string]interface{}{
				"tripInstanceId": trip.ID.String(),
				"routeId":        trip.RouteID.String(),
				"scheduleId":     trip.ScheduleID.String(),
				"departureDate":  trip.DepartureDate.Format("2006-01-02"),
				"departureTime":  trip.DepartureTime.Format("15:04"),
				"tripStatus":     string(trip.Status),
				"oldDriverId":    in.DriverID.String(),
				"oldVehicleId":   uuidPtrStr(trip.VehicleID),
				"newDriverId":    match.DriverID.String(),
				"newVehicleId":   match.VehicleID.String(),
				"reason":         gpsTimeoutReason,
				"passengerIds":   passengerIDs,
				"bookingIds":     bookingIDs,
			},
			Status: domain.OutboxPending,
		}); err != nil {
			return "", fmt.Errorf("insert outbox: %w", err)
		}
		if err := tx.Commit(ctx); err != nil {
			return "", fmt.Errorf("commit: %w", err)
		}
		uc.log.Warn("driver GPS timeout: trip reassigned",
			zap.String("tripId", trip.ID.String()), zap.String("newDriverId", match.DriverID.String()))
		return GPSTimeoutReassigned, nil
	}

	// ─── PASO 3: no replacement ─────────────────────────────────
	if trip.Status == domain.TripInProgress {
		return uc.raiseEmergency(ctx, tx, trip, in, passengerIDs, bookingIDs)
	}
	return uc.cancelLockedTrip(ctx, tx, trip, in.DriverID, bookings)
}

// findReplacement asks matching-service for another vehicle+driver. A vehicle
// that already runs another trip of the same schedule+date (an overflow trip
// matching hands back as "reused") is excluded and the search retried.
func (uc *DriverGPSTimeoutUseCase) findReplacement(ctx context.Context, trip *domain.TripInstance) *repository.MatchResult {
	if uc.matching == nil {
		return nil
	}
	excludeDrivers := []uuid.UUID{*trip.DriverID}
	var excludeVehicles []uuid.UUID
	if trip.VehicleID != nil {
		excludeVehicles = append(excludeVehicles, *trip.VehicleID)
	}
	seats := trip.PassengersCount
	if seats < 1 {
		seats = 1
	}

	for attempt := 0; attempt < maxReassignAttempts; attempt++ {
		mctx, cancel := context.WithTimeout(ctx, 3*time.Second)
		match, err := uc.matching.FindVehicle(mctx, trip.RouteID, trip.ScheduleID, trip.DepartureDate, seats, excludeDrivers, excludeVehicles)
		cancel()
		if err != nil {
			uc.log.Warn("driver GPS timeout: matching unavailable", zap.Error(err))
			return nil
		}
		if match == nil || match.DriverID == uuid.Nil || match.VehicleID == uuid.Nil {
			return nil
		}
		if match.Capacity > 0 && match.Capacity < seats {
			return nil
		}
		if !uc.assignedElsewhere(ctx, trip, match) {
			return match
		}
		excludeDrivers = append(excludeDrivers, match.DriverID)
		excludeVehicles = append(excludeVehicles, match.VehicleID)
	}
	return nil
}

// assignedElsewhere: the candidate already drives another active trip of the
// same schedule and date in booking-service.
func (uc *DriverGPSTimeoutUseCase) assignedElsewhere(ctx context.Context, trip *domain.TripInstance, match *repository.MatchResult) bool {
	trips, err := uc.tripRepo.FindByDriver(ctx, match.DriverID, trip.DepartureDate, trip.DepartureDate)
	if err != nil {
		return true // be conservative
	}
	for _, t := range trips {
		if t.ID != trip.ID && t.ScheduleID == trip.ScheduleID && !t.Status.IsTerminal() {
			return true
		}
	}
	return false
}

func (uc *DriverGPSTimeoutUseCase) raiseEmergency(
	ctx context.Context, tx pgx.Tx, trip *domain.TripInstance, in DriverGPSTimeoutInput,
	passengerIDs, bookingIDs []string,
) (GPSTimeoutOutcome, error) {
	driverID := in.DriverID.String()
	already, err := uc.outboxRepo.ExistsSince(ctx, tx, trip.ID, "trip.emergency_no_driver", driverID, uc.now().Add(-emergencyAlertDedupWindow))
	if err != nil {
		return "", fmt.Errorf("check previous alert: %w", err)
	}
	if already {
		uc.log.Warn("driver GPS timeout: emergency already raised", zap.String("tripId", trip.ID.String()))
		return GPSTimeoutEmergency, nil
	}
	location := in.LastKnownLocation
	if location == nil {
		location = map[string]interface{}{}
	}
	if err := uc.outboxRepo.Insert(ctx, tx, &domain.OutboxEvent{
		AggregateType: "trip_instance",
		AggregateID:   trip.ID,
		EventType:     "trip.emergency_no_driver",
		Payload: map[string]interface{}{
			"tripInstanceId":    trip.ID.String(),
			"routeId":           trip.RouteID.String(),
			"driverId":          driverID,
			"vehicleId":         uuidPtrStr(trip.VehicleID),
			"tripStatus":        string(trip.Status),
			"lastKnownLocation": location,
			"lastSeenAt":        in.LastSeenAt,
			"secondsWithoutGps": in.SecondsWithoutGPS,
			"passengerIds":      passengerIDs,
			"bookingIds":        bookingIDs,
			"reason":            gpsTimeoutReason,
		},
		Status: domain.OutboxPending,
	}); err != nil {
		return "", fmt.Errorf("insert outbox: %w", err)
	}
	if err := tx.Commit(ctx); err != nil {
		return "", fmt.Errorf("commit: %w", err)
	}
	uc.log.Error("driver GPS timeout: NO replacement for trip with passengers on board",
		zap.String("tripId", trip.ID.String()), zap.Int("passengers", len(passengerIDs)))
	return GPSTimeoutEmergency, nil
}

// cancelLockedTrip: the trip has not started → cancel it and every active
// booking with a full refund (payment-service consumes booking.emergency_cancelled).
func (uc *DriverGPSTimeoutUseCase) cancelLockedTrip(
	ctx context.Context, tx pgx.Tx, trip *domain.TripInstance, driverID uuid.UUID, bookings []*domain.Booking,
) (GPSTimeoutOutcome, error) {
	const reason = "DRIVER_UNAVAILABLE"
	if err := uc.tripRepo.SetCancelled(ctx, tx, trip.ID, reason, uc.now()); err != nil {
		return "", fmt.Errorf("cancel trip: %w", err)
	}
	for _, b := range bookings {
		if !b.Status.CanTransitionTo(domain.BookingCancelledSystem) {
			continue
		}
		updated, err := uc.bookingRepo.UpdateStatus(ctx, tx, b.ID, b.Status, domain.BookingCancelledSystem)
		if err != nil || updated == nil {
			uc.log.Warn("failed to cancel booking", zap.String("bookingId", b.ID.String()), zap.Error(err))
			continue
		}
		if err := uc.bookingRepo.InsertCancellation(ctx, tx, &domain.Cancellation{
			ID:            uuid.New(),
			BookingID:     b.ID,
			CancelledBy:   "SYSTEM",
			Reason:        reason,
			PolicyApplied: domain.PolicyFullRefund,
			RefundAmount:  b.LockedFare,
		}); err != nil {
			return "", fmt.Errorf("insert cancellation: %w", err)
		}
		from := string(b.Status)
		if err := uc.bookingRepo.InsertStateLog(ctx, tx, &domain.BookingStateLog{
			ID:          uuid.New(),
			BookingID:   b.ID,
			FromStatus:  &from,
			ToStatus:    string(domain.BookingCancelledSystem),
			TriggeredBy: domain.TriggeredBySystem,
			Metadata:    map[string]interface{}{"reason": reason, "driverId": driverID.String(), "trigger": "driver.gps_timeout"},
		}); err != nil {
			return "", fmt.Errorf("insert state log: %w", err)
		}
		transactionID := ""
		if b.PaymentID != nil {
			transactionID = b.PaymentID.String()
		}
		if err := uc.outboxRepo.Insert(ctx, tx, &domain.OutboxEvent{
			AggregateType: "booking",
			AggregateID:   b.ID,
			EventType:     "booking.emergency_cancelled",
			Payload: map[string]interface{}{
				"bookingId":      b.ID.String(),
				"userId":         b.UserID.String(),
				"tripInstanceId": trip.ID.String(),
				"driverId":       driverID.String(),
				"transactionId":  transactionID,
				"refundAmount":   b.LockedFare.String(),
				"reason":         reason,
			},
			Status: domain.OutboxPending,
		}); err != nil {
			return "", fmt.Errorf("insert outbox: %w", err)
		}
	}
	if err := tx.Commit(ctx); err != nil {
		return "", fmt.Errorf("commit: %w", err)
	}
	uc.log.Warn("driver GPS timeout: LOCKED trip cancelled with full refund", zap.String("tripId", trip.ID.String()))
	return GPSTimeoutCancelled, nil
}

// passengersOf returns the distinct passenger ids and the booking ids of the
// trip's active bookings (on board or still to be picked up).
func passengersOf(bookings []*domain.Booking) (passengerIDs, bookingIDs []string) {
	passengerIDs, bookingIDs = []string{}, []string{}
	seen := map[uuid.UUID]bool{}
	for _, b := range bookings {
		bookingIDs = append(bookingIDs, b.ID.String())
		if !seen[b.UserID] {
			seen[b.UserID] = true
			passengerIDs = append(passengerIDs, b.UserID.String())
		}
	}
	return passengerIDs, bookingIDs
}
