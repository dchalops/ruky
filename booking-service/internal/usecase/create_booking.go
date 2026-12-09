package usecase

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/ruky-app/booking-service/internal/client"
	"github.com/ruky-app/booking-service/internal/config"
	"github.com/ruky-app/booking-service/internal/domain"
	"github.com/ruky-app/booking-service/internal/repository"
	reporedis "github.com/ruky-app/booking-service/internal/repository/redis"
	"go.uber.org/zap"
)

// ═════════════════════════════════════════════════════════════════════
// create_booking — Implements Caso 5A (Prompt 4 §5A) COMPLETE
// ═════════════════════════════════════════════════════════════════════

type CreateBookingInput struct {
	BookingID   uuid.UUID `json:"bookingId"`
	RouteID     uuid.UUID `json:"routeId"`
	ScheduleID  uuid.UUID `json:"scheduleId"`
	Date        time.Time `json:"date"`
	Seats       int       `json:"seats"`
	SeatNumbers []int     `json:"seatNumbers,omitempty"`
	// TripInstanceID is the unit (driver trip) chosen in the seat map; empty →
	// the oldest unit with room, else the schedule's waiting pool.
	TripInstanceID  uuid.UUID `json:"tripInstanceId,omitempty"`
	PickupStopID    uuid.UUID `json:"pickupStopId"`
	DropoffStopID   uuid.UUID `json:"dropoffStopId"`
	FareQuoteID     uuid.UUID `json:"fareQuoteId"`
	PaymentMethodID uuid.UUID `json:"paymentMethodId"`
	UserID          uuid.UUID `json:"userId"`
	IdempotencyKey  string    `json:"idempotencyKey"`
	PassengerNotes  *string   `json:"passengerNotes,omitempty"`
	// Bank transfer proof (paymentMethodId = domain.TransferPaymentMethodID).
	TransferReference *string `json:"transferReference,omitempty"`
	TransferReceiptID *string `json:"transferReceiptId,omitempty"`
}

type CreateBookingUseCase struct {
	cfg            *config.Config
	log            *zap.Logger
	bookingRepo    repository.BookingRepository
	tripRepo       repository.TripRepository
	outboxRepo     repository.OutboxRepository
	idempotency    repository.IdempotencyRepository
	lockMgr        repository.LockManager
	txMgr          repository.TxManager
	pricingClient  PricingClient
	matchingClient MatchingClient
	catalog        CatalogReader // optional: schedule departure time for new trips
	units          UnitReader    // optional: vehicle/driver shown in the seat map
}

// UnitReader loads the public data of a vehicle and its driver.
type UnitReader interface {
	GetVehicle(ctx context.Context, id uuid.UUID) (*domain.UnitVehicle, error)
	GetDriver(ctx context.Context, id uuid.UUID) (*domain.UnitDriver, error)
}

// WithUnits enables the vehicle/driver card of the seat map.
func (uc *CreateBookingUseCase) WithUnits(u UnitReader) *CreateBookingUseCase {
	uc.units = u
	return uc
}

// WithCatalog enables reading the schedule's departure time from
// catalog-service when a new trip_instance is created.
func (uc *CreateBookingUseCase) WithCatalog(c CatalogReader) *CreateBookingUseCase {
	uc.catalog = c
	return uc
}

type PricingClient interface {
	GetQuote(ctx context.Context, quoteID uuid.UUID) (*repository.FareQuote, error)
}

type MatchingClient interface {
	FindVehicle(ctx context.Context, routeID, scheduleID uuid.UUID, date time.Time, seats int, excludeDrivers, excludeVehicles []uuid.UUID) (*repository.MatchResult, error)
}

func NewCreateBookingUseCase(
	cfg *config.Config,
	log *zap.Logger,
	bookingRepo repository.BookingRepository,
	tripRepo repository.TripRepository,
	outboxRepo repository.OutboxRepository,
	idempotency repository.IdempotencyRepository,
	lockMgr repository.LockManager,
	txMgr repository.TxManager,
	pricingClient PricingClient,
	matchingClient MatchingClient,
) *CreateBookingUseCase {
	return &CreateBookingUseCase{
		cfg: cfg, log: log,
		bookingRepo: bookingRepo, tripRepo: tripRepo,
		outboxRepo: outboxRepo, idempotency: idempotency,
		lockMgr: lockMgr, txMgr: txMgr,
		pricingClient: pricingClient, matchingClient: matchingClient,
	}
}

func (uc *CreateBookingUseCase) Execute(ctx context.Context, in CreateBookingInput) (*domain.BookingResult, error) {
	requestBody, _ := json.Marshal(in)
	requestHash := reporedis.HashRequestBody(requestBody)

	// ─── PASO 1: Verificar idempotencia ─────────────────────────
	cached, err := uc.idempotency.Get(ctx, in.IdempotencyKey)
	if err == nil && cached != nil {
		if cached.RequestHash == requestHash {
			if cached.Status == repository.IdempotencyProcessing {
				return nil, domain.ErrIdempotencyKeyInProgress
			}
			if cached.Status == repository.IdempotencyCompleted {
				var result domain.BookingResult
				_ = json.Unmarshal(cached.ResponseBody, &result)
				return &result, nil
			}
			// FAILED → allow retry, fall through
		} else {
			return nil, domain.ErrIdempotencyKeyConflict
		}
	}

	// ─── PASO 2: Validaciones sincrónicas ───────────────────────
	if in.Seats < 1 || in.Seats > 4 {
		return nil, domain.ErrInvalidSeats
	}
	if len(in.SeatNumbers) > 0 && len(in.SeatNumbers) != in.Seats {
		return nil, domain.ErrInvalidSeatNumbers
	}
	if in.PaymentMethodID == domain.CashPaymentMethodID {
		return nil, domain.ErrCashNotAllowed
	}
	if in.PaymentMethodID == domain.TransferPaymentMethodID &&
		trimmed(in.TransferReference) == "" && trimmed(in.TransferReceiptID) == "" {
		return nil, domain.ErrTransferProofRequired
	}

	if in.Date.Before(time.Now().Truncate(24 * time.Hour)) {
		return nil, domain.ErrInvalidDate
	}

	// Check duplicate booking
	dup, err := uc.bookingRepo.FindDuplicate(ctx, in.UserID, in.RouteID, in.ScheduleID, in.Date)
	if err != nil {
		return nil, fmt.Errorf("check duplicate: %w", err)
	}
	if dup {
		return nil, domain.ErrDuplicateBooking
	}

	// Validate fare quote (pricing-service, timeout 1s)
	pricingCtx, pricingCancel := context.WithTimeout(ctx, 1*time.Second)
	defer pricingCancel()
	quote, err := uc.pricingClient.GetQuote(pricingCtx, in.FareQuoteID)
	if err != nil {
		return nil, fmt.Errorf("pricing service: %w", err)
	}
	if quote == nil {
		return nil, domain.ErrQuoteNotFound
	}
	if quote.ExpiresAt.Before(time.Now()) {
		return nil, domain.ErrFareExpired
	}
	if quote.Seats != in.Seats || quote.RouteID != in.RouteID {
		return nil, domain.ErrQuoteMismatch
	}

	// ─── PASO 3: Lock distribuido (Redis SETNX) ────────────────
	lockKey := fmt.Sprintf("trip:%s:%s:%s", in.RouteID, in.ScheduleID, in.Date.Format("2006-01-02"))
	lockToken, err := uc.lockMgr.Acquire(ctx, lockKey,
		uc.cfg.LockTTL, uc.cfg.LockMaxRetries, uc.cfg.LockBaseDelay, uc.cfg.LockMaxDelay)
	if err != nil {
		return nil, domain.ErrLockTimeout
	}
	defer func() {
		if releaseErr := uc.lockMgr.Release(ctx, lockKey, lockToken); releaseErr != nil {
			uc.log.Warn("failed to release lock", zap.Error(releaseErr), zap.String("key", lockKey))
		}
	}()

	// Register idempotency (after lock, before mutation)
	if cached == nil || cached.Status == repository.IdempotencyFailed {
		if err := uc.idempotency.Create(ctx, in.IdempotencyKey, in.UserID, requestHash); err != nil {
			uc.log.Warn("idempotency create failed (may already exist)", zap.Error(err))
		}
	}

	// ─── PASO 4-6: Find/create trip + capacity check + booking ──
	maxTripAttempts := 2
	var result *domain.BookingResult
	var usecaseErr error

	for attempt := 0; attempt < maxTripAttempts; attempt++ {
		tx, err := uc.txMgr.Begin(ctx)
		if err != nil {
			return nil, fmt.Errorf("begin tx: %w", err)
		}

		result, usecaseErr = uc.tryAssignBooking(ctx, tx, in, quote, attempt)
		if usecaseErr == nil {
			if commitErr := tx.Commit(ctx); commitErr != nil {
				return nil, fmt.Errorf("commit: %w", commitErr)
			}
			break
		}

		_ = tx.Rollback(ctx)

		// Only retry on capacity full (attempt overflow to new trip)
		if appErr, ok := domain.IsAppError(usecaseErr); ok && appErr.Type == "CAPACITY_FULL" && attempt+1 < maxTripAttempts {
			uc.log.Info("trip full, attempting overflow", zap.Int("attempt", attempt+1))
			continue
		}
		break
	}

	if usecaseErr != nil {
		_ = uc.saveIdempotencyError(ctx, in.IdempotencyKey, usecaseErr)
		return nil, usecaseErr
	}

	// ─── PASO 7: Save idempotency response ─────────────────────
	resultJSON, _ := json.Marshal(result)
	_ = uc.idempotency.SetCompleted(ctx, in.IdempotencyKey, http.StatusCreated, resultJSON)

	return result, nil
}

// tryAssignBooking performs the atomic booking within a single transaction.
func (uc *CreateBookingUseCase) tryAssignBooking(
	ctx context.Context, tx pgx.Tx,
	in CreateBookingInput, quote *repository.FareQuote, attempt int,
) (*domain.BookingResult, error) {

	// Units come from driver applications: a trip with a driver. Without a
	// unit with room the passenger books a place in the schedule's waiting
	// pool (no vehicle, no seat number) until a driver takes the route.
	var trip *domain.TripInstance
	var err error
	if in.TripInstanceID != uuid.Nil {
		trip, err = uc.tripRepo.FindByIDForUpdate(ctx, tx, in.TripInstanceID)
		if err != nil {
			return nil, fmt.Errorf("find chosen trip: %w", err)
		}
		if trip == nil || trip.ScheduleID != in.ScheduleID ||
			trip.DepartureDate.Format("2006-01-02") != in.Date.Format("2006-01-02") ||
			!trip.HasUnit() {
			return nil, domain.ErrTripNotBookable
		}
		ok, err := uc.unitCanPickUp(ctx, trip, in.PickupStopID)
		if err != nil {
			return nil, err
		}
		if !ok {
			return nil, domain.ErrTripNotBookable
		}
		if trip.AvailableSeats() < in.Seats {
			return nil, domain.ErrCapacityFull
		}
	} else {
		trip, err = uc.tripRepo.FindForUpdate(ctx, tx, in.ScheduleID, in.Date, in.Seats)
		if err != nil {
			// NOWAIT lock failure — another TX holds the row
			return nil, fmt.Errorf("find trip for update: %w", err)
		}
		if trip == nil {
			// A unit already on its way can still pick the passenger up if it
			// has not passed the boarding stop yet.
			trip, err = uc.inProgressUnitFor(ctx, tx, in)
			if err != nil {
				return nil, err
			}
		}
	}

	pendingUnit := trip == nil
	if pendingUnit {
		if len(in.SeatNumbers) > 0 {
			// Seats can only be chosen on a unit; the one shown is now full.
			return nil, domain.ErrSeatChoiceNeedsUnit
		}
		trip, err = uc.pendingTrip(ctx, tx, in)
		if err != nil {
			return nil, err
		}
	}

	// Departure window: only the waiting pool closes before departure. A
	// unit with free seats takes bookings whatever the time, until it has
	// passed the passenger's boarding stop (checked above).
	if pendingUnit {
		minutesToDeparture := time.Until(trip.DepartureDateTime()).Minutes()
		if minutesToDeparture < float64(uc.cfg.DepartureLockMinutes) {
			return nil, domain.ErrDepartureLockActive
		}
	}

	// ─── PASO 5: Verify capacity ────────────────────────────────
	if trip.AvailableSeats() < in.Seats {
		return nil, domain.ErrCapacityFull
	}

	// Numbered seats only on a unit: the chosen ones must still be free;
	// otherwise the lowest free seats are assigned.
	var seatNumbers []int
	if !pendingUnit {
		numbered, err := uc.tripRepo.OccupiedSeats(ctx, tx, trip.ID)
		if err != nil {
			return nil, fmt.Errorf("occupied seats: %w", err)
		}
		seatNumbers, err = domain.AssignSeats(trip.Capacity, trip.PassengersCount, numbered, in.SeatNumbers, in.Seats)
		if err != nil {
			return nil, err
		}
	}

	// ─── PASO 6: Create booking + assignment + outbox ───────────
	booking := &domain.Booking{
		ID:             in.BookingID,
		TripInstanceID: trip.ID,
		UserID:         in.UserID,
		Seats:          in.Seats,
		SeatNumbers:    seatNumbers,
		PickupStopID:   in.PickupStopID,
		DropoffStopID:  in.DropoffStopID,
		Status:         domain.BookingPendingPayment,
		LockedFare:     quote.Total,
		Currency:       quote.Currency,
		IdempotencyKey: &in.IdempotencyKey,
		PassengerNotes: in.PassengerNotes,
	}

	if err := uc.bookingRepo.Create(ctx, tx, booking); err != nil {
		return nil, fmt.Errorf("create booking: %w", err)
	}

	if err := uc.tripRepo.ReserveSeats(ctx, tx, trip.ID, in.BookingID, seatNumbers); err != nil { // no-op without seats
		if errors.Is(err, domain.ErrSeatsUnavailable) {
			return nil, domain.ErrSeatsUnavailable
		}
		return nil, fmt.Errorf("reserve seats: %w", err)
	}

	// Increment passengers_count
	if err := uc.tripRepo.IncrementPassengers(ctx, tx, trip.ID, in.Seats); err != nil {
		return nil, fmt.Errorf("increment passengers: %w", err)
	}

	// State log
	fromStatus := ""
	logEntry := &domain.BookingStateLog{
		ID:          uuid.New(),
		BookingID:   in.BookingID,
		FromStatus:  &fromStatus,
		ToStatus:    string(domain.BookingPendingPayment),
		TriggeredBy: domain.TriggeredByClient,
		ActorID:     &in.UserID,
		Metadata: map[string]interface{}{
			"seats":       in.Seats,
			"seatNumbers": seatNumbers,
			"routeId":     in.RouteID.String(),
			"fareQuoteId": in.FareQuoteID.String(),
			"lockedFare":  quote.Total.String(),
		},
	}
	if err := uc.bookingRepo.InsertStateLog(ctx, tx, logEntry); err != nil {
		return nil, fmt.Errorf("insert state log: %w", err)
	}

	// Outbox event: booking.created
	outboxEvt := &domain.OutboxEvent{
		AggregateType: "booking",
		AggregateID:   in.BookingID,
		EventType:     "booking.created",
		Payload: map[string]interface{}{
			"bookingId":       in.BookingID.String(),
			"tripInstanceId":  trip.ID.String(),
			"routeId":         in.RouteID.String(),
			"scheduleId":      in.ScheduleID.String(),
			"departureDate":   trip.DepartureDate.Format("2006-01-02"),
			"vehicleId":       uuidPtrStr(trip.VehicleID),
			"driverId":        uuidPtrStr(trip.DriverID),
			"userId":          in.UserID.String(),
			"seats":           in.Seats,
			"seatNumbers":     seatNumbers,
			"pendingUnit":     pendingUnit,
			"lockedFare":      quote.Total.String(),
			"currency":        quote.Currency,
			"pickupStopId":    in.PickupStopID.String(),
			"dropoffStopId":   in.DropoffStopID.String(),
			"paymentMethodId": in.PaymentMethodID.String(),
			// payment-service validates the receipt belongs to the passenger.
			"transferReference": trimmed(in.TransferReference),
			"transferReceiptId": trimmed(in.TransferReceiptID),
		},
		Status: domain.OutboxPending,
	}
	if err := uc.outboxRepo.Insert(ctx, tx, outboxEvt); err != nil {
		return nil, fmt.Errorf("insert outbox: %w", err)
	}

	return &domain.BookingResult{
		BookingID:      in.BookingID,
		TripInstanceID: trip.ID,
		VehicleID:      trip.VehicleID,
		DriverID:       trip.DriverID,
		Status:         domain.BookingPendingPayment,
		SeatNumbers:    seatNumbers,
		PendingUnit:    pendingUnit,
		LockedFare:     quote.Total,
		Currency:       quote.Currency,
		DepartureDate:  trip.DepartureDate.Format("2006-01-02"),
		DepartureTime:  trip.DepartureTime.Format("15:04"),
	}, nil
}

// pendingTrip returns (creating it if needed) the schedule+date waiting pool:
// a trip without unit where passengers book a place until a driver applies.
// It is closed inside the minimum-passengers check window (the deadline for
// drivers to take the route).
func (uc *CreateBookingUseCase) pendingTrip(
	ctx context.Context, tx pgx.Tx, in CreateBookingInput,
) (*domain.TripInstance, error) {
	// departure_time comes from the catalog schedule (HH:mm, service time zone).
	if uc.catalog == nil {
		return nil, domain.ErrScheduleNotFound
	}
	sched, err := uc.catalog.GetSchedule(ctx, in.RouteID, in.ScheduleID)
	switch {
	case errors.Is(err, client.ErrCatalogNotFound) || (err == nil && sched == nil):
		return nil, domain.ErrScheduleNotFound
	case err != nil:
		return nil, fmt.Errorf("catalog schedule: %w", err)
	}
	t, err := time.Parse("15:04", sched.DepartureTime)
	if err != nil {
		return nil, fmt.Errorf("invalid schedule departureTime %q", sched.DepartureTime)
	}
	if uc.insideApplicationDeadline(in.Date, sched.DepartureTime) {
		// No unit with room and drivers can no longer take the route.
		confirmed, cerr := uc.tripRepo.HasConfirmedTrip(ctx, in.ScheduleID, in.Date)
		if cerr != nil {
			return nil, fmt.Errorf("confirmed trip lookup: %w", cerr)
		}
		if confirmed {
			return nil, domain.ErrCapacityFull
		}
		return nil, domain.ErrScheduleClosedMinPassengers
	}

	pool, err := uc.tripRepo.FindPendingForUpdate(ctx, tx, in.ScheduleID, in.Date)
	if err != nil {
		return nil, fmt.Errorf("find waiting pool: %w", err)
	}
	if pool != nil {
		return pool, nil
	}
	pool = &domain.TripInstance{
		ID:            uuid.New(),
		RouteID:       in.RouteID,
		ScheduleID:    in.ScheduleID,
		DepartureDate: in.Date,
		DepartureTime: time.Date(0, 1, 1, t.Hour(), t.Minute(), 0, 0, time.UTC),
		Status:        domain.TripOpen,
		Capacity:      uc.pendingPoolMax(),
	}
	if err := uc.tripRepo.Create(ctx, tx, pool); err != nil {
		return nil, fmt.Errorf("create waiting pool: %w", err)
	}
	return pool, nil
}

func (uc *CreateBookingUseCase) pendingPoolMax() int {
	if uc.cfg.TripPendingPoolMax > 0 {
		return uc.cfg.TripPendingPoolMax
	}
	return 40
}

// insideApplicationDeadline: the schedule already departed — no driver can
// take it anymore, so booking without unit is closed (units with seats still
// take bookings until they pass the boarding stop).
func (uc *CreateBookingUseCase) insideApplicationDeadline(date time.Time, departureHHMM string) bool {
	t, err := time.Parse("15:04", departureHHMM)
	if err != nil {
		return false
	}
	departure := time.Date(date.Year(), date.Month(), date.Day(), t.Hour(), t.Minute(), 0, 0, domain.ServiceLocation)
	return !time.Now().Before(departure)
}

func (uc *CreateBookingUseCase) saveIdempotencyError(ctx context.Context, key string, err error) error {
	appErr, ok := domain.IsAppError(err)
	if !ok {
		appErr = domain.ErrInternal
	}
	body, _ := json.Marshal(appErr)
	return uc.idempotency.SetFailed(ctx, key, appErr.Status, body)
}

func uuidPtrStr(u *uuid.UUID) string {
	if u == nil {
		return ""
	}
	return u.String()
}

// SeatMap shows what a passenger can book for schedule+date:
//   - Units: the trips of the drivers who applied to this schedule and still
//     have free seats, each with its seat map and vehicle/driver card (the
//     passenger picks a unit and seats);
//   - Waiting: passengers already booked without unit (waiting pool);
//   - Closed: inside the application deadline with no unit with room.
func (uc *CreateBookingUseCase) SeatMap(ctx context.Context, routeID, scheduleID uuid.UUID, date time.Time, pickupStopID uuid.UUID) (*domain.SeatMap, error) {
	out := &domain.SeatMap{Units: []domain.UnitSeatMap{}, MinPassengers: uc.cfg.TripMinPassengersDefault}
	if uc.catalog != nil {
		if route, err := uc.catalog.GetRoute(ctx, routeID); err == nil && route != nil &&
			route.MinPassengers != nil && *route.MinPassengers > 0 {
			out.MinPassengers = *route.MinPassengers
		}
		sched, err := uc.catalog.GetSchedule(ctx, routeID, scheduleID)
		switch {
		case errors.Is(err, client.ErrCatalogNotFound):
			return nil, domain.ErrScheduleNotFound
		case err == nil && sched != nil:
			if t, perr := time.Parse("15:04", sched.DepartureTime); perr == nil {
				dep := time.Date(date.Year(), date.Month(), date.Day(), t.Hour(), t.Minute(), 0, 0, domain.ServiceLocation)
				deadline := dep // drivers can take it until departure
				out.ApplicationDeadline = deadline.Format(time.RFC3339)
				out.Closed = uc.insideApplicationDeadline(date, sched.DepartureTime)
			}
		}
	}

	all, err := uc.tripRepo.ListUnitTrips(ctx, scheduleID, date)
	if err != nil {
		return nil, fmt.Errorf("list units: %w", err)
	}
	for _, trip := range all {
		if trip.AvailableSeats() < 1 {
			continue
		}
		if ok, err := uc.unitCanPickUp(ctx, trip, pickupStopID); err != nil || !ok {
			continue
		}
		numbered, err := uc.tripRepo.OccupiedSeats(ctx, nil, trip.ID)
		if err != nil {
			return nil, fmt.Errorf("occupied seats: %w", err)
		}
		occupied := domain.EffectiveOccupied(trip.Capacity, trip.PassengersCount, numbered)
		out.Units = append(out.Units, domain.UnitSeatMap{
			TripInstanceID: trip.ID.String(),
			Capacity:       trip.Capacity,
			OccupiedSeats:  occupied,
			AvailableSeats: trip.Capacity - len(occupied),
			Passengers:     trip.PassengersCount,
			InProgress:     trip.Status == domain.TripInProgress,
			Unit:           uc.loadUnit(ctx, domain.UnitAssigned, trip.VehicleID, trip.DriverID),
		})
	}
	if pool, err := uc.tripRepo.FindPending(ctx, scheduleID, date); err == nil && pool != nil {
		out.WaitingPassengers = pool.PassengersCount
	}
	// Inside the deadline only units with room can still take passengers.
	if out.Closed && len(out.Units) > 0 {
		out.Closed = false
		out.WaitingClosed = true
	}
	if out.Closed {
		out.WaitingClosed = true
	}
	return out, nil
}

// loadUnit fetches the vehicle and driver cards; a failed lookup leaves that
// part nil instead of failing the seat map.
func (uc *CreateBookingUseCase) loadUnit(ctx context.Context, status string, vehicleID, driverID *uuid.UUID) *domain.UnitInfo {
	if uc.units == nil || (vehicleID == nil && driverID == nil) {
		return nil
	}
	unit := &domain.UnitInfo{Status: status}
	if vehicleID != nil {
		v, err := uc.units.GetVehicle(ctx, *vehicleID)
		if err != nil {
			uc.log.Warn("unit: vehicle lookup failed", zap.String("vehicleId", vehicleID.String()), zap.Error(err))
		}
		unit.Vehicle = v
	}
	if driverID != nil {
		d, err := uc.units.GetDriver(ctx, *driverID)
		if err != nil {
			uc.log.Warn("unit: driver lookup failed", zap.String("driverId", driverID.String()), zap.Error(err))
		}
		unit.Driver = d
	}
	if unit.Vehicle == nil && unit.Driver == nil {
		return nil
	}
	return unit
}

// unitCanPickUp: a unit that has not started (SCHEDULED/OPEN/LOCKED) takes
// bookings at any time; one IN_PROGRESS only while it has not passed the
// passenger's boarding stop.
func (uc *CreateBookingUseCase) unitCanPickUp(ctx context.Context, trip *domain.TripInstance, pickupStopID uuid.UUID) (bool, error) {
	switch trip.Status {
	case domain.TripScheduled, domain.TripOpen, domain.TripLocked:
		return true, nil
	case domain.TripInProgress:
		if pickupStopID == uuid.Nil {
			return false, nil
		}
		passed, err := uc.pickupPassed(ctx, trip, pickupStopID)
		return !passed, err
	default:
		return false, nil
	}
}

// pickupPassed reports whether the trip already left (or went beyond) the stop.
func (uc *CreateBookingUseCase) pickupPassed(ctx context.Context, trip *domain.TripInstance, pickupStopID uuid.UUID) (bool, error) {
	if uc.catalog == nil {
		return true, nil
	}
	stops, err := uc.catalog.GetRouteStops(ctx, trip.RouteID)
	if err != nil {
		return true, fmt.Errorf("route stops: %w", err)
	}
	seq := map[uuid.UUID]int{}
	for _, s := range stops {
		seq[s.ID] = s.Sequence
	}
	pickupSeq, ok := seq[pickupStopID]
	if !ok {
		return true, domain.ErrInvalidStopCombination
	}
	events, err := uc.tripRepo.ListStopEvents(ctx, trip.ID)
	if err != nil {
		return true, fmt.Errorf("stop events: %w", err)
	}
	for _, e := range events {
		s, known := seq[e.StopID]
		if !known {
			continue
		}
		if (e.Event == domain.StopEventDeparted && s >= pickupSeq) ||
			(e.Event == domain.StopEventArrived && s > pickupSeq) {
			return true, nil
		}
	}
	return false, nil
}

// inProgressUnitFor finds a unit already on its way with room for the seats
// that has not passed the boarding stop, and locks it.
func (uc *CreateBookingUseCase) inProgressUnitFor(ctx context.Context, tx pgx.Tx, in CreateBookingInput) (*domain.TripInstance, error) {
	units, err := uc.tripRepo.ListUnitTrips(ctx, in.ScheduleID, in.Date)
	if err != nil {
		return nil, fmt.Errorf("list units: %w", err)
	}
	for _, u := range units {
		if u.Status != domain.TripInProgress || u.AvailableSeats() < in.Seats {
			continue
		}
		ok, err := uc.unitCanPickUp(ctx, u, in.PickupStopID)
		if err != nil || !ok {
			continue
		}
		locked, err := uc.tripRepo.FindByIDForUpdate(ctx, tx, u.ID)
		if err != nil {
			return nil, fmt.Errorf("lock unit: %w", err)
		}
		if locked != nil && locked.Status == domain.TripInProgress && locked.AvailableSeats() >= in.Seats {
			return locked, nil
		}
	}
	return nil, nil
}

// trimmed returns the trimmed value of an optional string ("" when nil).
func trimmed(v *string) string {
	if v == nil {
		return ""
	}
	return strings.TrimSpace(*v)
}
