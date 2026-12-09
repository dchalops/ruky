package usecase

import (
	"context"
	"fmt"
	"time"

	"github.com/google/uuid"
	"go.uber.org/zap"

	"github.com/ruky-app/matching-service/internal/client"
	"github.com/ruky-app/matching-service/internal/config"
	"github.com/ruky-app/matching-service/internal/domain"
	"github.com/ruky-app/matching-service/internal/repository"
)

// driverConflictWindow: a driver/vehicle already on an active trip departing
// within ±2h of the requested schedule is not offered again
// (docs/06-algoritmos/02-matching-compartido.md, create_new_trip_instance).
const driverConflictWindow = 2 * time.Hour

// VehicleCatalog is the subset of catalog-service used for vehicle selection.
type VehicleCatalog interface {
	GetSchedule(ctx context.Context, scheduleID uuid.UUID) (*client.ScheduleResponse, error)
	GetAvailableVehicle(ctx context.Context, q client.VehicleQuery) (*repository.VehicleResult, error)
}

// BusyAssigneeLister reports vehicles/drivers already committed around a time.
type BusyAssigneeLister interface {
	ListBusyAssignees(ctx context.Context, date time.Time, departure string, window time.Duration) (vehicleIDs, driverIDs []uuid.UUID, err error)
}

// VehicleSelection is a vehicle+driver chosen for a schedule on a date.
type VehicleSelection struct {
	Vehicle       *repository.VehicleResult
	DepartureTime time.Time // date + schedule departure time
}

type vehicleRequest struct {
	RouteID           uuid.UUID
	ScheduleID        uuid.UUID
	Date              time.Time
	Seats             int
	ExcludeVehicleIDs []uuid.UUID
	ExcludeDriverIDs  []uuid.UUID
}

// selectVehicle resolves the schedule, excludes drivers/vehicles busy on
// overlapping trips known to matching, and asks catalog for an eligible
// vehicle. Returns ErrScheduleNotFound / ErrNoVehiclesAvailable.
func selectVehicle(
	ctx context.Context,
	log *zap.Logger,
	catalog VehicleCatalog,
	busy BusyAssigneeLister,
	req vehicleRequest,
) (*VehicleSelection, error) {
	schedule, err := catalog.GetSchedule(ctx, req.ScheduleID)
	if err != nil {
		return nil, fmt.Errorf("catalog schedule: %w", err)
	}
	if schedule == nil || (schedule.RouteID != uuid.Nil && schedule.RouteID != req.RouteID) {
		return nil, domain.ErrScheduleNotFound
	}
	h, m, s, err := schedule.ParseDepartureTime()
	if err != nil {
		return nil, fmt.Errorf("catalog schedule: %w", err)
	}
	departure := time.Date(req.Date.Year(), req.Date.Month(), req.Date.Day(), h, m, s, 0, req.Date.Location())

	excludeVehicles := append([]uuid.UUID{}, req.ExcludeVehicleIDs...)
	excludeDrivers := append([]uuid.UUID{}, req.ExcludeDriverIDs...)
	if busy != nil {
		vs, ds, err := busy.ListBusyAssignees(ctx, req.Date, departure.Format("15:04:05"), driverConflictWindow)
		if err != nil {
			// Non-fatal: catalog still filters by eligibility; log for visibility.
			log.Warn("busy assignees lookup failed", zap.Error(err))
		} else {
			excludeVehicles = append(excludeVehicles, vs...)
			excludeDrivers = append(excludeDrivers, ds...)
		}
	}

	vehicle, err := catalog.GetAvailableVehicle(ctx, client.VehicleQuery{
		RouteID:           req.RouteID,
		ScheduleID:        req.ScheduleID,
		Date:              req.Date,
		Seats:             req.Seats,
		ExcludeVehicleIDs: excludeVehicles,
		ExcludeDriverIDs:  excludeDrivers,
	})
	if err != nil {
		return nil, fmt.Errorf("catalog vehicle availability: %w", err)
	}
	if vehicle == nil {
		return nil, domain.ErrNoVehiclesAvailable
	}
	return &VehicleSelection{Vehicle: vehicle, DepartureTime: departure}, nil
}

// ── Find vehicle (booking-service) ─────────────────────────────────

// FindVehicleInput is booking-service's request for a vehicle+driver to
// open a trip instance for a schedule+date (booking-service owns its trips).
type FindVehicleInput struct {
	RouteID           uuid.UUID
	ScheduleID        uuid.UUID
	Date              time.Time
	Seats             int
	ExcludeVehicleIDs []uuid.UUID
	ExcludeDriverIDs  []uuid.UUID
	DryRun            bool // preview only: no reservation is recorded
}

// FindVehicleResult is the response contract parsed by booking-service
// (vehicleId, driverId, capacity) plus informational fields.
type FindVehicleResult struct {
	VehicleID     uuid.UUID `json:"vehicleId"`
	DriverID      uuid.UUID `json:"driverId"`
	Capacity      int       `json:"capacity"`
	ReservationID uuid.UUID `json:"reservationId"`
	DepartureTime string    `json:"departureTime"` // "HH:MM" service-local
	Reused        bool      `json:"reused"`
	Tentative     bool      `json:"tentative,omitempty"` // dry run: not reserved yet
}

// FindVehicleUseCase assigns a vehicle+driver to a schedule+date and records
// the assignment, so that:
//   - repeated calls for the same schedule+date return the same vehicle
//     (e.g. after booking-service rolled back its transaction) unless the
//     caller excludes it (overflow trip → a second vehicle);
//   - a vehicle/driver is never handed out for overlapping departures
//     (±2h) on the same date.
type FindVehicleUseCase struct {
	cfg          *config.Config
	log          *zap.Logger
	catalog      VehicleCatalog
	reservations repository.VehicleReservationRepository
	lockMgr      repository.LockManager
}

func NewFindVehicleUseCase(
	cfg *config.Config,
	log *zap.Logger,
	catalog VehicleCatalog,
	reservations repository.VehicleReservationRepository,
	lockMgr repository.LockManager,
) *FindVehicleUseCase {
	return &FindVehicleUseCase{cfg: cfg, log: log, catalog: catalog, reservations: reservations, lockMgr: lockMgr}
}

func (uc *FindVehicleUseCase) Execute(ctx context.Context, in FindVehicleInput) (*FindVehicleResult, error) {
	seats := in.Seats
	if seats <= 0 {
		seats = 1
	}

	// One lock per service date: assignments for different schedules of the
	// same day compete for the same drivers.
	lockKey := fmt.Sprintf("match:vehicles:%s", in.Date.Format("2006-01-02"))
	token, err := uc.lockMgr.Acquire(ctx, lockKey, uc.cfg.LockTTL, uc.cfg.LockMaxRetries, uc.cfg.LockBaseDelay, uc.cfg.LockMaxDelay)
	if err != nil {
		return nil, domain.ErrLockTimeout
	}
	defer func() {
		if rerr := uc.lockMgr.Release(ctx, lockKey, token); rerr != nil {
			uc.log.Warn("failed to release lock", zap.String("key", lockKey), zap.Error(rerr))
		}
	}()

	excludedV := toSet(in.ExcludeVehicleIDs)
	excludedD := toSet(in.ExcludeDriverIDs)

	existing, err := uc.reservations.FindReservations(ctx, in.ScheduleID, in.Date)
	if err != nil {
		return nil, fmt.Errorf("find reservations: %w", err)
	}
	for _, r := range existing {
		if _, x := excludedV[r.VehicleID]; x {
			continue
		}
		if _, x := excludedD[r.DriverID]; x {
			continue
		}
		if r.RouteID != in.RouteID || r.Capacity < seats {
			continue
		}
		return &FindVehicleResult{
			VehicleID: r.VehicleID, DriverID: r.DriverID, Capacity: r.Capacity,
			ReservationID: r.ID, DepartureTime: hhmm(r.DepartureTime), Reused: true,
		}, nil
	}

	sel, err := selectVehicle(ctx, uc.log, uc.catalog, uc.reservations, vehicleRequest{
		RouteID:           in.RouteID,
		ScheduleID:        in.ScheduleID,
		Date:              in.Date,
		Seats:             seats,
		ExcludeVehicleIDs: in.ExcludeVehicleIDs,
		ExcludeDriverIDs:  in.ExcludeDriverIDs,
	})
	if err != nil {
		return nil, err
	}

	if in.DryRun {
		return &FindVehicleResult{
			VehicleID: sel.Vehicle.VehicleID, DriverID: sel.Vehicle.DriverID,
			Capacity: sel.Vehicle.Capacity, DepartureTime: sel.DepartureTime.Format("15:04"),
			Tentative: true,
		}, nil
	}

	res := &repository.VehicleReservation{
		ID:            uuid.New(),
		RouteID:       in.RouteID,
		ScheduleID:    in.ScheduleID,
		VehicleID:     sel.Vehicle.VehicleID,
		DriverID:      sel.Vehicle.DriverID,
		DepartureDate: in.Date,
		DepartureTime: sel.DepartureTime.Format("15:04:05"),
		Capacity:      sel.Vehicle.Capacity,
	}
	if err := uc.reservations.CreateReservation(ctx, res); err != nil {
		return nil, fmt.Errorf("record vehicle reservation: %w", err)
	}

	uc.log.Info("vehicle assigned to schedule",
		zap.String("scheduleId", in.ScheduleID.String()),
		zap.String("date", in.Date.Format("2006-01-02")),
		zap.String("vehicleId", res.VehicleID.String()),
		zap.String("driverId", res.DriverID.String()),
	)

	return &FindVehicleResult{
		VehicleID: res.VehicleID, DriverID: res.DriverID, Capacity: res.Capacity,
		ReservationID: res.ID, DepartureTime: hhmm(res.DepartureTime),
	}, nil
}

func toSet(ids []uuid.UUID) map[uuid.UUID]struct{} {
	m := make(map[uuid.UUID]struct{}, len(ids))
	for _, id := range ids {
		m[id] = struct{}{}
	}
	return m
}

// hhmm trims "HH:MM:SS" to "HH:MM".
func hhmm(t string) string {
	if len(t) >= 5 {
		return t[:5]
	}
	return t
}
