package usecase

import (
	"context"
	"errors"
	"fmt"
	"sort"
	"time"

	"github.com/google/uuid"
	"github.com/ruky-app/booking-service/internal/client"
	"github.com/ruky-app/booking-service/internal/config"
	"github.com/ruky-app/booking-service/internal/domain"
	"github.com/ruky-app/booking-service/internal/repository"
	"go.uber.org/zap"
)

// ═════════════════════════════════════════════════════════════════════
// Driver applications (shared routes).
//
// A driver applies ("toma la ruta") to a schedule on a date until
// TRIP_MIN_PASSENGERS_CHECK_HOURS before departure. Applying creates the
// driver's trip with their vehicle's seats and moves the schedule's waiting
// pool into it (oldest bookings first, as many as fit): each passenger gets
// the lowest free seats and a push (booking.unit_assigned). Passengers then
// see this unit in the seat map and pick seats on it.
// ═════════════════════════════════════════════════════════════════════

// ApplicationsCatalog is the catalog data driver applications need.
type ApplicationsCatalog interface {
	GetRoute(ctx context.Context, routeID uuid.UUID) (*domain.RouteInfo, error)
	GetSchedule(ctx context.Context, routeID, scheduleID uuid.UUID) (*domain.ScheduleInfo, error)
	ListActiveRoutes(ctx context.Context) ([]client.RouteSummary, error)
	GetAvailability(ctx context.Context, routeID uuid.UUID, date time.Time) ([]client.ScheduleOnDate, error)
}

// DriverUnitReader reads the applying driver's vehicle and public name.
type DriverUnitReader interface {
	GetVehicleByDriver(ctx context.Context, driverID uuid.UUID) (*client.DriverVehicle, error)
	GetDriver(ctx context.Context, id uuid.UUID) (*domain.UnitDriver, error)
	GetDriverEligibility(ctx context.Context, driverID uuid.UUID) (*client.DriverEligibility, error)
	CheckPicoPlaca(ctx context.Context, driverID uuid.UUID, from, to time.Time) (*client.PicoPlacaCheck, error)
}

// picoPlacaTripSpan: routes carry no duration; a shared route is checked
// from its departure for this long against pico y placa.
const picoPlacaTripSpan = 90 * time.Minute

// RouteOffer is one schedule a driver can take on a date.
type RouteOffer struct {
	RouteID             string     `json:"routeId"`
	RouteName           string     `json:"routeName"`
	ShortName           *string    `json:"shortName"`
	OriginName          string     `json:"originName"`
	DestinationName     string     `json:"destinationName"`
	ScheduleID          string     `json:"scheduleId"`
	Date                string     `json:"date"`
	DepartureTime       string     `json:"departureTime"`
	ArrivalTime         string     `json:"arrivalTime"`
	WaitingPassengers   int        `json:"waitingPassengers"`
	MinPassengers       int        `json:"minPassengers"`
	Units               int        `json:"units"`
	ApplicationOpen     bool       `json:"applicationOpen"`
	ApplicationDeadline string     `json:"applicationDeadline"`
	// LateTake: inside the 3 h window — taking it now is under the driver's
	// responsibility (no automatic cancellation for the minimum).
	LateTake bool       `json:"lateTake"`
	MyTrip   *OfferTrip `json:"myTrip"`
}

// OfferTrip is the driver's own trip on that schedule.
type OfferTrip struct {
	TripInstanceID string `json:"tripInstanceId"`
	Passengers     int    `json:"passengers"`
	Capacity       int    `json:"capacity"`
	Status         string `json:"status"`
	// Confirmed: minimum reached, late take or the driver accepted.
	Confirmed bool `json:"confirmed"`
	// DecisionPending: below the minimum, the driver must answer whether
	// they run it (POST .../route-applications/:tripId/decision) before
	// DecisionDeadline, or it is cancelled.
	DecisionPending  bool   `json:"decisionPending"`
	DecisionDeadline string `json:"decisionDeadline,omitempty"`
}

// ApplyResult is returned when a driver takes a schedule.
type ApplyResult struct {
	TripInstanceID     string `json:"tripInstanceId"`
	Capacity           int    `json:"capacity"`
	Passengers         int    `json:"passengers"`
	AssignedFromWaiting int   `json:"assignedFromWaiting"`
	AlreadyApplied     bool   `json:"alreadyApplied"`
	MinPassengers      int    `json:"minPassengers"`
	// LateTake: taken inside the 3 h window, confirmed under the driver's responsibility.
	LateTake bool `json:"lateTake"`
}

type DriverApplicationsUseCase struct {
	cfg         *config.Config
	log         *zap.Logger
	bookingRepo repository.BookingRepository
	tripRepo    repository.TripRepository
	outboxRepo  repository.OutboxRepository
	txMgr       repository.TxManager
	catalog     ApplicationsCatalog
	units       DriverUnitReader
	changes     ScheduleChangeStore // optional (WithScheduleChanges)
	now         func() time.Time
}

func NewDriverApplicationsUseCase(
	cfg *config.Config,
	log *zap.Logger,
	bookingRepo repository.BookingRepository,
	tripRepo repository.TripRepository,
	outboxRepo repository.OutboxRepository,
	txMgr repository.TxManager,
	catalog ApplicationsCatalog,
	units DriverUnitReader,
) *DriverApplicationsUseCase {
	return &DriverApplicationsUseCase{
		cfg: cfg, log: log, bookingRepo: bookingRepo, tripRepo: tripRepo, outboxRepo: outboxRepo,
		txMgr: txMgr, catalog: catalog, units: units, now: time.Now,
	}
}

// checkBefore: the minimum-passengers check (3 h). A take after it is a
// "late take": confirmed right away, under the driver's responsibility.
func (uc *DriverApplicationsUseCase) checkBefore() time.Duration {
	return time.Duration(uc.cfg.TripMinPassengersCheckHours) * time.Hour
}

// takeDeadline: drivers can take a schedule until its departure time (a
// late take, under their responsibility); waiting passengers go with them.
func (uc *DriverApplicationsUseCase) takeDeadline(dep time.Time) time.Time {
	return dep
}

func (uc *DriverApplicationsUseCase) minFor(route *domain.RouteInfo) int {
	if route != nil && route.MinPassengers != nil && *route.MinPassengers > 0 {
		return *route.MinPassengers
	}
	if uc.cfg.TripMinPassengersDefault > 0 {
		return uc.cfg.TripMinPassengersDefault
	}
	return 1
}

func departureOn(date time.Time, hhmm string) (time.Time, bool) {
	t, err := time.Parse("15:04", hhmm)
	if err != nil {
		return time.Time{}, false
	}
	return time.Date(date.Year(), date.Month(), date.Day(), t.Hour(), t.Minute(), 0, 0, domain.ServiceLocation), true
}

func isActiveTrip(s domain.TripStatus) bool {
	return s == domain.TripScheduled || s == domain.TripOpen || s == domain.TripLocked || s == domain.TripInProgress
}

// RouteOffers lists the schedules operating on date that the driver can still
// take (today: not departed nor inside the final notice; future days: all),
// plus the driver's own trips, with waiting passengers and units.
func (uc *DriverApplicationsUseCase) RouteOffers(ctx context.Context, driverID uuid.UUID, date time.Time) ([]RouteOffer, error) {
	routes, err := uc.catalog.ListActiveRoutes(ctx)
	if err != nil {
		return nil, fmt.Errorf("catalog routes: %w", err)
	}
	mine := map[uuid.UUID]*domain.TripInstance{}
	myTrips, err := uc.tripRepo.FindByDriver(ctx, driverID, date, date)
	if err != nil {
		return nil, fmt.Errorf("driver trips: %w", err)
	}
	for _, t := range myTrips {
		if isActiveTrip(t.Status) {
			mine[t.ScheduleID] = t
		}
	}

	now := uc.now()
	offers := []RouteOffer{}
	for _, r := range routes {
		schedules, err := uc.catalog.GetAvailability(ctx, r.ID, date)
		if err != nil {
			uc.log.Warn("route offers: availability failed", zap.String("routeId", r.ID.String()), zap.Error(err))
			continue
		}
		minimum := uc.minFor(&domain.RouteInfo{MinPassengers: r.MinPassengers})
		for _, s := range schedules {
			dep, ok := departureOn(date, s.DepartureTime)
			if !ok || !dep.After(now) {
				continue
			}
			deadline := uc.takeDeadline(dep)
			offer := RouteOffer{
				RouteID: r.ID.String(), RouteName: r.Name, ShortName: r.ShortName,
				OriginName: r.OriginName, DestinationName: r.DestinationName,
				ScheduleID: s.ScheduleID.String(), Date: date.Format("2006-01-02"),
				DepartureTime: s.DepartureTime, ArrivalTime: s.ArrivalTime,
				MinPassengers: minimum, ApplicationOpen: now.Before(deadline),
				ApplicationDeadline: deadline.Format(time.RFC3339),
				LateTake:            !now.Before(dep.Add(-uc.checkBefore())),
			}
			if pool, err := uc.tripRepo.FindPending(ctx, s.ScheduleID, date); err == nil && pool != nil {
				offer.WaitingPassengers = pool.PassengersCount
			}
			if units, err := uc.tripRepo.ListUnitTrips(ctx, s.ScheduleID, date); err == nil {
				offer.Units = len(units)
			}
			if t := mine[s.ScheduleID]; t != nil {
				offer.MyTrip = &OfferTrip{
					TripInstanceID: t.ID.String(), Passengers: t.PassengersCount,
					Capacity: t.Capacity, Status: string(t.Status),
				}
				if st, err := uc.tripRepo.GetMinState(ctx, nil, t.ID); err == nil && st != nil {
					offer.MyTrip.Confirmed = st.CheckedAt != nil
					offer.MyTrip.DecisionPending = st.CheckedAt == nil && st.DecisionRequestedAt != nil
					if offer.MyTrip.DecisionPending {
						offer.MyTrip.DecisionDeadline = deadline.Format(time.RFC3339)
					}
				}
			}
			// Only schedules the driver can still take (today: not departed and
			// outside the final notice; future days: all), plus their own trips.
			if !offer.ApplicationOpen && offer.MyTrip == nil {
				continue
			}
			offers = append(offers, offer)
		}
	}
	sort.SliceStable(offers, func(i, j int) bool {
		if offers[i].DepartureTime != offers[j].DepartureTime {
			return offers[i].DepartureTime < offers[j].DepartureTime
		}
		return offers[i].RouteName < offers[j].RouteName
	})
	return offers, nil
}

// Apply makes the driver take schedule+date with their vehicle.
func (uc *DriverApplicationsUseCase) Apply(ctx context.Context, driverID, routeID, scheduleID uuid.UUID, date time.Time) (*ApplyResult, error) {
	sched, err := uc.catalog.GetSchedule(ctx, routeID, scheduleID)
	if errors.Is(err, client.ErrCatalogNotFound) || (err == nil && sched == nil) {
		return nil, domain.ErrScheduleNotFound
	}
	if err != nil {
		return nil, fmt.Errorf("catalog schedule: %w", err)
	}
	operating, err := uc.catalog.GetAvailability(ctx, routeID, date)
	if err != nil {
		return nil, fmt.Errorf("catalog availability: %w", err)
	}
	runs := false
	for _, s := range operating {
		if s.ScheduleID == scheduleID {
			runs = true
			break
		}
	}
	if !runs {
		return nil, domain.ErrScheduleNotFound
	}
	dep, ok := departureOn(date, sched.DepartureTime)
	if !ok {
		return nil, domain.ErrScheduleNotFound
	}
	if !uc.now().Before(uc.takeDeadline(dep)) {
		return nil, domain.ErrApplicationClosed
	}
	// Inside the 3 h window the minimum check already ran: a late take is
	// confirmed right away, under the driver's responsibility.
	lateTake := !uc.now().Before(dep.Add(-uc.checkBefore()))
	route, err := uc.catalog.GetRoute(ctx, routeID)
	if err != nil {
		return nil, fmt.Errorf("catalog route: %w", err)
	}
	minimum := uc.minFor(route)

	// One trip per driver per schedule; none within ±2 h of another.
	myTrips, err := uc.tripRepo.FindByDriver(ctx, driverID, date, date)
	if err != nil {
		return nil, fmt.Errorf("driver trips: %w", err)
	}
	for _, t := range myTrips {
		if !isActiveTrip(t.Status) {
			continue
		}
		if t.ScheduleID == scheduleID {
			return &ApplyResult{
				TripInstanceID: t.ID.String(), Capacity: t.Capacity, Passengers: t.PassengersCount,
				AlreadyApplied: true, MinPassengers: minimum,
			}, nil
		}
		gap := t.DepartureDateTime().Sub(dep)
		if gap < 0 {
			gap = -gap
		}
		if gap < 2*time.Hour {
			return nil, domain.ErrDriverScheduleConflict
		}
	}

	// Only active drivers with approved documents (KYC) can take routes.
	eligibility, err := uc.units.GetDriverEligibility(ctx, driverID)
	if err != nil {
		return nil, fmt.Errorf("driver eligibility: %w", err)
	}
	if eligibility == nil || !eligibility.Eligible() {
		return nil, domain.ErrDriverNotEligible
	}
	// Monthly subscription unpaid or administrative block: same message the
	// driver app shows.
	if !eligibility.AccessEnabled {
		detail := eligibility.AccessMessage
		if detail == "" {
			detail = "Tu cuenta está bloqueada. Comunícate con la administración de Ruky."
		}
		return nil, domain.NewAppError("DRIVER_ACCESS_BLOCKED", "Acceso bloqueado", 403, detail)
	}

	// Pico y placa (Quito): the vehicle cannot circulate during the trip.
	// Fails open: a catalog outage never blocks drivers.
	if pp, err := uc.units.CheckPicoPlaca(ctx, driverID, dep, dep.Add(picoPlacaTripSpan)); err != nil {
		uc.log.Warn("pico y placa check failed", zap.String("driverId", driverID.String()), zap.Error(err))
	} else if pp != nil && pp.Restricted {
		detail := "Tu vehículo tiene pico y placa en el horario de esta ruta."
		if pp.Message != nil && *pp.Message != "" {
			detail = *pp.Message
		}
		return nil, domain.NewAppError("PICO_Y_PLACA", "Pico y placa", 403, detail)
	}

	vehicle, err := uc.units.GetVehicleByDriver(ctx, driverID)
	if err != nil {
		return nil, fmt.Errorf("driver vehicle: %w", err)
	}
	if vehicle == nil || vehicle.Status != "ACTIVE" || vehicle.Capacity < 1 {
		return nil, domain.ErrDriverNoVehicle
	}
	vehicleID, err := uuid.Parse(vehicle.ID)
	if err != nil {
		return nil, domain.ErrDriverNoVehicle
	}
	driverName := "Tu conductor"
	if d, err := uc.units.GetDriver(ctx, driverID); err == nil && d != nil {
		driverName = d.DisplayName
	}
	routeName := ""
	if route != nil {
		routeName = route.Name
		if route.ShortName != nil && *route.ShortName != "" {
			routeName = *route.ShortName + " " + route.Name
		}
	}

	tx, err := uc.txMgr.Begin(ctx)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback(ctx) //nolint:errcheck

	t, _ := time.Parse("15:04", sched.DepartureTime)
	trip := &domain.TripInstance{
		ID:            uuid.New(),
		RouteID:       routeID,
		ScheduleID:    scheduleID,
		VehicleID:     &vehicleID,
		DriverID:      &driverID,
		DepartureDate: date,
		DepartureTime: time.Date(0, 1, 1, t.Hour(), t.Minute(), 0, 0, time.UTC),
		Status:        domain.TripOpen,
		Capacity:      vehicle.Capacity,
	}
	if err := uc.tripRepo.Create(ctx, tx, trip); err != nil {
		return nil, fmt.Errorf("create trip: %w", err)
	}
	if lateTake {
		if err := uc.tripRepo.MarkMinPassengersChecked(ctx, tx, trip.ID, uc.now()); err != nil {
			return nil, fmt.Errorf("confirm late take: %w", err)
		}
	}

	assigned := 0
	pool, err := uc.tripRepo.FindPendingForUpdate(ctx, tx, scheduleID, date)
	if err != nil {
		return nil, fmt.Errorf("lock waiting pool: %w", err)
	}
	if pool != nil {
		bookings, err := uc.bookingRepo.FindActiveByTripInstance(ctx, tx, pool.ID)
		if err != nil {
			return nil, fmt.Errorf("waiting bookings: %w", err)
		}
		sort.SliceStable(bookings, func(i, j int) bool { return bookings[i].CreatedAt.Before(bookings[j].CreatedAt) })
		taken := []int{}
		for _, b := range bookings {
			if b.Status != domain.BookingPendingPayment && b.Status != domain.BookingPaid {
				continue
			}
			seats, err := domain.AssignSeats(trip.Capacity, len(taken), taken, nil, b.Seats)
			if err != nil {
				continue // does not fit: stays waiting for another unit
			}
			if err := uc.bookingRepo.MoveToTrip(ctx, tx, b.ID, trip.ID); err != nil {
				return nil, fmt.Errorf("move booking: %w", err)
			}
			if err := uc.tripRepo.ReserveSeats(ctx, tx, trip.ID, b.ID, seats); err != nil {
				return nil, fmt.Errorf("reserve seats: %w", err)
			}
			if err := uc.tripRepo.DecrementPassengers(ctx, tx, pool.ID, b.Seats); err != nil {
				return nil, fmt.Errorf("pool passengers: %w", err)
			}
			if err := uc.tripRepo.IncrementPassengers(ctx, tx, trip.ID, b.Seats); err != nil {
				return nil, fmt.Errorf("trip passengers: %w", err)
			}
			taken = append(taken, seats...)
			assigned += b.Seats

			if b.Status == domain.BookingPaid {
				if _, err := uc.bookingRepo.UpdateStatus(ctx, tx, b.ID, domain.BookingPaid, domain.BookingAssigned); err != nil {
					return nil, fmt.Errorf("assign booking: %w", err)
				}
				from := string(domain.BookingPaid)
				if err := uc.bookingRepo.InsertStateLog(ctx, tx, &domain.BookingStateLog{
					ID: uuid.New(), BookingID: b.ID, FromStatus: &from,
					ToStatus: string(domain.BookingAssigned), TriggeredBy: domain.TriggeredByDriver, ActorID: &driverID,
					Metadata: map[string]interface{}{"trigger": "driver.applied", "tripInstanceId": trip.ID.String(), "seatNumbers": seats},
				}); err != nil {
					return nil, fmt.Errorf("state log: %w", err)
				}
			}
			if err := uc.outboxRepo.Insert(ctx, tx, &domain.OutboxEvent{
				AggregateType: "booking",
				AggregateID:   b.ID,
				EventType:     "booking.unit_assigned",
				Payload: map[string]interface{}{
					"bookingId":      b.ID.String(),
					"userId":         b.UserID.String(),
					"tripInstanceId": trip.ID.String(),
					"driverId":       driverID.String(),
					"vehicleId":      vehicleID.String(),
					"seatNumbers":    seats,
					"driverName":     driverName,
					"vehiclePlate":   vehicle.Plate,
					"vehicleModel":   vehicle.Brand + " " + vehicle.Model,
					"vehicleColor":   vehicle.Color,
					"routeName":      routeName,
					"departureDate":  date.Format("2006-01-02"),
					"departureTime":  sched.DepartureTime,
				},
				Status: domain.OutboxPending,
			}); err != nil {
				return nil, fmt.Errorf("insert outbox: %w", err)
			}
		}
	}

	if err := uc.outboxRepo.Insert(ctx, tx, &domain.OutboxEvent{
		AggregateType: "trip_instance",
		AggregateID:   trip.ID,
		EventType:     "trip.driver_applied",
		Payload: map[string]interface{}{
			"tripInstanceId": trip.ID.String(), "routeId": routeID.String(), "scheduleId": scheduleID.String(),
			"date": date.Format("2006-01-02"), "departureTime": sched.DepartureTime,
			"driverId": driverID.String(), "vehicleId": vehicleID.String(), "capacity": vehicle.Capacity,
			"assignedFromWaiting": assigned,
			"lateTake":            lateTake,
		},
		Status: domain.OutboxPending,
	}); err != nil {
		return nil, fmt.Errorf("insert outbox: %w", err)
	}
	if err := tx.Commit(ctx); err != nil {
		return nil, fmt.Errorf("commit: %w", err)
	}
	uc.log.Info("driver applied to schedule",
		zap.String("driverId", driverID.String()), zap.String("tripId", trip.ID.String()),
		zap.Int("assignedFromWaiting", assigned))
	return &ApplyResult{
		TripInstanceID: trip.ID.String(), Capacity: trip.Capacity, Passengers: assigned,
		AssignedFromWaiting: assigned, MinPassengers: minimum, LateTake: lateTake,
	}, nil
}

// Withdraw cancels the driver's application while it has no passengers.
func (uc *DriverApplicationsUseCase) Withdraw(ctx context.Context, driverID, tripID uuid.UUID) error {
	tx, err := uc.txMgr.Begin(ctx)
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx) //nolint:errcheck
	trip, err := uc.tripRepo.FindByIDForUpdate(ctx, tx, tripID)
	if err != nil {
		return fmt.Errorf("find trip: %w", err)
	}
	if trip == nil || !trip.IsAssignedDriver(driverID) {
		return domain.ErrTripNotFound
	}
	if trip.Status != domain.TripScheduled && trip.Status != domain.TripOpen {
		return domain.ErrTripNotBookable
	}
	if trip.PassengersCount > 0 {
		return domain.ErrApplicationHasPassengers
	}
	if err := uc.tripRepo.SetCancelled(ctx, tx, trip.ID, domain.ReasonDriverWithdrew, uc.now()); err != nil {
		return fmt.Errorf("cancel trip: %w", err)
	}
	return tx.Commit(ctx)
}
