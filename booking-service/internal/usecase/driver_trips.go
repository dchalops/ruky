package usecase

import (
	"context"
	"fmt"
	"sort"
	"time"

	"github.com/google/uuid"
	"github.com/ruky-app/booking-service/internal/config"
	"github.com/ruky-app/booking-service/internal/domain"
	"github.com/ruky-app/booking-service/internal/repository"
	"go.uber.org/zap"
)

// CatalogReader reads route data owned by catalog-service.
type CatalogReader interface {
	GetRoute(ctx context.Context, routeID uuid.UUID) (*domain.RouteInfo, error)
	GetRouteStops(ctx context.Context, routeID uuid.UUID) ([]domain.RouteStop, error)
	GetSchedule(ctx context.Context, routeID, scheduleID uuid.UUID) (*domain.ScheduleInfo, error)
}

// tripOperatorRoles may act on any trip besides its assigned driver.
var tripOperatorRoles = map[string]bool{"ADMIN": true, "SUPER_ADMIN": true}

// canOperateTrip: only the assigned driver (or an admin) may mutate a trip.
func canOperateTrip(t *domain.TripInstance, actorID uuid.UUID, role string) bool {
	return t.IsAssignedDriver(actorID) || tripOperatorRoles[role]
}

// canViewTrip: the assigned driver or any staff member (incl. SUPPORT).
func canViewTrip(t *domain.TripInstance, actorID uuid.UUID, role string) bool {
	return t.IsAssignedDriver(actorID) || IsStaffRole(role)
}

func shortID(id uuid.UUID) string { return id.String()[:8] }

// ═════════════════════════════════════════════════════════════════════
// DriverTripsUseCase — read side of the driver app (trip view, next
// trip, schedule) and the admin "active trip of a driver" lookup.
// ═════════════════════════════════════════════════════════════════════

// PassengerReader reads the public identity of a passenger (user-service).
type PassengerReader interface {
	GetPassenger(ctx context.Context, id uuid.UUID) (*domain.PassengerInfo, error)
}

type DriverTripsUseCase struct {
	cfg         *config.Config
	log         *zap.Logger
	bookingRepo repository.BookingRepository
	tripRepo    repository.TripRepository
	catalog     CatalogReader
	passengers  PassengerReader // optional: without it passengers are "Pasajero N"
	now         func() time.Time
}

// WithPassengers shows the passengers' real names (first name + last initial).
func (uc *DriverTripsUseCase) WithPassengers(r PassengerReader) *DriverTripsUseCase {
	uc.passengers = r
	return uc
}



func NewDriverTripsUseCase(
	cfg *config.Config,
	log *zap.Logger,
	bookingRepo repository.BookingRepository,
	tripRepo repository.TripRepository,
	catalog CatalogReader,
) *DriverTripsUseCase {
	return &DriverTripsUseCase{cfg: cfg, log: log, bookingRepo: bookingRepo, tripRepo: tripRepo, catalog: catalog, now: time.Now}
}

// GetTripView returns the driver's view of a trip: ordered stops with their
// progress and the passengers (booking status) boarding/alighting at each.
// Users who may not see the trip get TRIP_NOT_FOUND (no existence leak).
func (uc *DriverTripsUseCase) GetTripView(ctx context.Context, tripID, actorID uuid.UUID, role string) (*domain.DriverTripView, error) {
	trip, err := uc.tripRepo.FindByID(ctx, tripID)
	if err != nil {
		uc.log.Error("find trip failed", zap.String("tripId", tripID.String()), zap.Error(err))
		return nil, domain.ErrInternal
	}
	if trip == nil || !canViewTrip(trip, actorID, role) {
		return nil, domain.ErrTripNotFound
	}
	return uc.buildView(ctx, trip)
}

func (uc *DriverTripsUseCase) routeName(ctx context.Context, routeID uuid.UUID) string {
	if uc.catalog != nil {
		if r, err := uc.catalog.GetRoute(ctx, routeID); err == nil && r != nil && r.Name != "" {
			return r.Name
		} else if err != nil {
			uc.log.Warn("catalog: route lookup failed", zap.String("routeId", routeID.String()), zap.Error(err))
		}
	}
	return "Ruta " + shortID(routeID)
}

func (uc *DriverTripsUseCase) routeStops(ctx context.Context, routeID uuid.UUID) ([]domain.RouteStop, bool) {
	if uc.catalog == nil {
		return nil, false
	}
	stops, err := uc.catalog.GetRouteStops(ctx, routeID)
	if err != nil {
		uc.log.Warn("catalog: stops lookup failed", zap.String("routeId", routeID.String()), zap.Error(err))
		return nil, false
	}
	if len(stops) == 0 {
		return nil, false
	}
	sorted := append([]domain.RouteStop(nil), stops...)
	sort.SliceStable(sorted, func(i, j int) bool { return sorted[i].Sequence < sorted[j].Sequence })
	return sorted, true
}

// stopProgress is the latest known state of a stop derived from its events.
type stopProgress struct {
	last       domain.StopEventType
	arrivedAt  *time.Time
	departedAt *time.Time
}

func stopProgressByStop(events []*domain.TripStopEvent) map[uuid.UUID]*stopProgress {
	out := map[uuid.UUID]*stopProgress{}
	for _, e := range events {
		p := out[e.StopID]
		if p == nil {
			p = &stopProgress{}
			out[e.StopID] = p
		}
		at := e.CreatedAt
		p.last = e.Event
		switch e.Event {
		case domain.StopEventArrived:
			p.arrivedAt = &at
			p.departedAt = nil
		case domain.StopEventDeparted:
			p.departedAt = &at
		}
	}
	return out
}

func (p *stopProgress) status() string {
	switch {
	case p == nil:
		return domain.StopPending
	case p.last == domain.StopEventDeparted:
		return domain.StopDeparted
	case p.last == domain.StopEventArrived:
		return domain.StopArrived
	}
	return domain.StopPending
}

// fallbackStops builds a minimal stop list from the bookings when the route's
// stops cannot be read from catalog-service (names/coordinates unknown).
func fallbackStops(bookings []*domain.Booking) []domain.RouteStop {
	seen := map[uuid.UUID]bool{}
	var stops []domain.RouteStop
	add := func(id uuid.UUID) {
		if seen[id] {
			return
		}
		seen[id] = true
		stops = append(stops, domain.RouteStop{ID: id, Name: "Parada " + shortID(id), Sequence: len(stops) + 1})
	}
	for _, b := range bookings {
		add(b.PickupStopID)
	}
	for _, b := range bookings {
		add(b.DropoffStopID)
	}
	return stops
}

func (uc *DriverTripsUseCase) buildView(ctx context.Context, trip *domain.TripInstance) (*domain.DriverTripView, error) {
	bookings, err := uc.bookingRepo.ListByTripInstance(ctx, trip.ID)
	if err != nil {
		uc.log.Error("list trip bookings failed", zap.String("tripId", trip.ID.String()), zap.Error(err))
		return nil, domain.ErrInternal
	}
	events, err := uc.tripRepo.ListStopEvents(ctx, trip.ID)
	if err != nil {
		uc.log.Error("list stop events failed", zap.String("tripId", trip.ID.String()), zap.Error(err))
		return nil, domain.ErrInternal
	}

	stops, stopsAvailable := uc.routeStops(ctx, trip.RouteID)
	if !stopsAvailable {
		stops = fallbackStops(bookings)
	}
	stopIndex := make(map[uuid.UUID]int, len(stops))
	stopName := func(id uuid.UUID) string {
		if i, ok := stopIndex[id]; ok {
			return stops[i].Name
		}
		return "Parada " + shortID(id)
	}
	for i, s := range stops {
		stopIndex[s.ID] = i
	}

	// Passengers (cancelled/refunded bookings are not listed).
	var arrivedIDs []uuid.UUID
	for _, b := range bookings {
		if b.Status == domain.BookingDriverArrived {
			arrivedIDs = append(arrivedIDs, b.ID)
		}
	}
	arrivedAt, err := uc.bookingRepo.FindDriverArrivedAtByBookings(ctx, arrivedIDs)
	if err != nil {
		uc.log.Warn("find driver arrived timestamps failed", zap.Error(err))
		arrivedAt = map[uuid.UUID]time.Time{}
	}

	boarding := map[uuid.UUID]int{}
	alighting := map[uuid.UUID]int{}
	passengers := make([]domain.TripPassengerView, 0, len(bookings))
	for _, b := range bookings {
		status := domain.PassengerStatusFor(b.Status)
		if status == "" {
			continue
		}
		if status != domain.PassengerNoShow {
			boarding[b.PickupStopID] += b.Seats
			alighting[b.DropoffStopID] += b.Seats
		}
		p := domain.TripPassengerView{
			BookingID:         b.ID,
			UserID:            b.UserID,
			BoardingStopID:    b.PickupStopID,
			BoardingStopName:  stopName(b.PickupStopID),
			AlightingStopID:   b.DropoffStopID,
			AlightingStopName: stopName(b.DropoffStopID),
			Passengers:        b.Seats,
			Status:            status,
			BookingStatus:     b.Status,
			PassengerNotes:    b.PassengerNotes,
		}
		if at, ok := arrivedAt[b.ID]; ok {
			at := at
			p.ArrivedAt = &at
		}
		passengers = append(passengers, p)
	}
	// Order by boarding stop along the route, then booking time (stable).
	sort.SliceStable(passengers, func(i, j int) bool {
		return stopIndex[passengers[i].BoardingStopID] < stopIndex[passengers[j].BoardingStopID]
	})
	seatsBy, err := uc.tripRepo.SeatsByBooking(ctx, trip.ID)
	if err != nil {
		uc.log.Warn("seats by booking failed", zap.String("tripId", trip.ID.String()), zap.Error(err))
		seatsBy = map[uuid.UUID][]int{}
	}
	for i := range passengers {
		seats := seatsBy[passengers[i].BookingID]
		if seats == nil {
			seats = []int{}
		}
		passengers[i].SeatNumbers = seats
		// Identity lives in user-service; fall back to a stable label.
		passengers[i].PassengerName = fmt.Sprintf("Pasajero %d", i+1)
		if uc.passengers == nil {
			continue
		}
		info, err := uc.passengers.GetPassenger(ctx, passengers[i].UserID)
		if err != nil {
			uc.log.Warn("passenger lookup failed", zap.String("userId", passengers[i].UserID.String()), zap.Error(err))
			continue
		}
		if info != nil {
			if info.DisplayName != "" {
				passengers[i].PassengerName = info.DisplayName
			}
			passengers[i].PassengerAvatar = info.AvatarURL
		}
	}

	progress := stopProgressByStop(events)
	stopViews := make([]domain.TripStopView, len(stops))
	for i, s := range stops {
		p := progress[s.ID]
		v := domain.TripStopView{
			ID: s.ID, Name: s.Name, Lat: s.Lat, Lng: s.Lng, Order: s.Sequence, Address: s.Address,
			Status:         p.status(),
			BoardingCount:  boarding[s.ID],
			AlightingCount: alighting[s.ID],
		}
		if p != nil {
			v.ArrivedAt, v.DepartedAt = p.arrivedAt, p.departedAt
		}
		stopViews[i] = v
	}

	var current *int
	switch trip.Status {
	case domain.TripInProgress:
		for i := range stopViews {
			if stopViews[i].Status != domain.StopDeparted {
				i := i
				current = &i
				break
			}
		}
	case domain.TripCompleted, domain.TripCancelled:
		// no current stop
	default:
		if len(stopViews) > 0 {
			zero := 0
			current = &zero
		}
	}

	return &domain.DriverTripView{
		ID:               trip.ID,
		RouteID:          trip.RouteID,
		RouteName:        uc.routeName(ctx, trip.RouteID),
		ScheduleID:       trip.ScheduleID,
		VehicleID:        trip.VehicleID,
		DriverID:         trip.DriverID,
		DepartureDate:    trip.DepartureDate.Format("2006-01-02"),
		DepartureTime:    trip.DepartureTime.Format("15:04"),
		Status:           trip.Status,
		PassengersCount:  trip.PassengersCount,
		Capacity:         trip.Capacity,
		StartedAt:        trip.StartedAt,
		CompletedAt:      trip.CompletedAt,
		CurrentStopIndex: current,
		StopsAvailable:   stopsAvailable,
		NoShowWaitMin:    uc.cfg.NoShowWaitMinutes,
		Stops:            stopViews,
		Passengers:       passengers,
	}, nil
}

func (uc *DriverTripsUseCase) summary(ctx context.Context, t *domain.TripInstance, withFirstStop bool) domain.DriverTripSummary {
	s := domain.DriverTripSummary{
		TripInstanceID: t.ID,
		RouteID:        t.RouteID,
		RouteName:      uc.routeName(ctx, t.RouteID),
		ScheduleID:     t.ScheduleID,
		VehicleID:      t.VehicleID,
		DepartureDate:  t.DepartureDate.Format("2006-01-02"),
		DepartureTime:  t.DepartureTime.Format("15:04"),
		Status:         t.Status,
		PassengerCount: t.PassengersCount,
		TotalSeats:     t.Capacity,
	}
	if withFirstStop {
		if stops, ok := uc.routeStops(ctx, t.RouteID); ok {
			s.BoardingStopName = stops[0].Name
		}
	}
	return s
}

// nextTripGrace keeps a not-yet-started trip as "next" for a while after its
// planned departure (the driver may be running late).
const nextTripGrace = 30 * time.Minute

// NextTrip returns the driver's in-progress trip or the next one to operate.
func (uc *DriverTripsUseCase) NextTrip(ctx context.Context, driverID uuid.UUID) (*domain.DriverTripSummary, error) {
	notBefore := uc.now().In(domain.ServiceLocation).Add(-nextTripGrace)
	trip, err := uc.tripRepo.FindNextForDriver(ctx, driverID, notBefore)
	if err != nil {
		uc.log.Error("find next trip failed", zap.String("driverId", driverID.String()), zap.Error(err))
		return nil, domain.ErrInternal
	}
	if trip == nil {
		return nil, domain.ErrNoUpcomingTrip
	}
	s := uc.summary(ctx, trip, true)
	return &s, nil
}

// MaxScheduleRangeDays bounds GET /drivers/me/schedule.
const MaxScheduleRangeDays = 31

// Schedule lists the driver's trips departing between from and to (inclusive dates).
func (uc *DriverTripsUseCase) Schedule(ctx context.Context, driverID uuid.UUID, from, to time.Time) ([]domain.DriverTripSummary, error) {
	if to.Before(from) || to.Sub(from) > MaxScheduleRangeDays*24*time.Hour {
		return nil, domain.ErrInvalidDateRange
	}
	trips, err := uc.tripRepo.FindByDriver(ctx, driverID, from, to)
	if err != nil {
		uc.log.Error("find driver trips failed", zap.String("driverId", driverID.String()), zap.Error(err))
		return nil, domain.ErrInternal
	}
	out := make([]domain.DriverTripSummary, 0, len(trips))
	for _, t := range trips {
		out = append(out, uc.summary(ctx, t, false))
	}
	return out, nil
}

// ActiveTrip returns the driver's IN_PROGRESS (else LOCKED) trip, or nil.
func (uc *DriverTripsUseCase) ActiveTrip(ctx context.Context, driverID uuid.UUID) (*domain.TripInstance, error) {
	trip, err := uc.tripRepo.FindActiveForDriver(ctx, driverID)
	if err != nil {
		uc.log.Error("find active trip failed", zap.String("driverId", driverID.String()), zap.Error(err))
		return nil, domain.ErrInternal
	}
	return trip, nil
}

// Today returns the current date in the service time zone (YYYY-MM-DD at 00:00).
func (uc *DriverTripsUseCase) Today() time.Time {
	n := uc.now().In(domain.ServiceLocation)
	return time.Date(n.Year(), n.Month(), n.Day(), 0, 0, 0, 0, time.UTC)
}
