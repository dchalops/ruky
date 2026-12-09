package usecase

import (
	"context"
	"testing"
	"time"

	"github.com/google/uuid"
	"go.uber.org/zap"

	"github.com/ruky-app/matching-service/internal/client"
	"github.com/ruky-app/matching-service/internal/config"
	"github.com/ruky-app/matching-service/internal/domain"
	"github.com/ruky-app/matching-service/internal/repository"
)

type fakeCatalog struct {
	schedule *client.ScheduleResponse
	vehicles []repository.VehicleResult
}

func (f *fakeCatalog) GetSchedule(ctx context.Context, id uuid.UUID) (*client.ScheduleResponse, error) {
	return f.schedule, nil
}

func (f *fakeCatalog) GetAvailableVehicle(ctx context.Context, q client.VehicleQuery) (*repository.VehicleResult, error) {
	ex := map[uuid.UUID]bool{}
	for _, id := range append(append([]uuid.UUID{}, q.ExcludeVehicleIDs...), q.ExcludeDriverIDs...) {
		ex[id] = true
	}
	for i := range f.vehicles {
		v := f.vehicles[i]
		if !ex[v.VehicleID] && !ex[v.DriverID] {
			return &v, nil
		}
	}
	return nil, nil
}

type fakeReservations struct{ rows []repository.VehicleReservation }

func (f *fakeReservations) FindReservations(ctx context.Context, scheduleID uuid.UUID, date time.Time) ([]repository.VehicleReservation, error) {
	var out []repository.VehicleReservation
	for _, r := range f.rows {
		if r.ScheduleID == scheduleID && r.DepartureDate.Equal(date) {
			out = append(out, r)
		}
	}
	return out, nil
}

func (f *fakeReservations) CreateReservation(ctx context.Context, r *repository.VehicleReservation) error {
	f.rows = append(f.rows, *r)
	return nil
}

// Busy = any reservation on the date departing within the window.
func (f *fakeReservations) ListBusyAssignees(ctx context.Context, date time.Time, departure string, window time.Duration) ([]uuid.UUID, []uuid.UUID, error) {
	dep, _ := time.Parse("15:04:05", departure)
	var vs, ds []uuid.UUID
	for _, r := range f.rows {
		t, _ := time.Parse("15:04:05", r.DepartureTime)
		diff := t.Sub(dep)
		if diff < 0 {
			diff = -diff
		}
		if r.DepartureDate.Equal(date) && diff < window {
			vs, ds = append(vs, r.VehicleID), append(ds, r.DriverID)
		}
	}
	return vs, ds, nil
}

type noopLock struct{}

func (noopLock) Acquire(ctx context.Context, key string, ttl time.Duration, n int, a, b time.Duration) (string, error) {
	return "t", nil
}
func (noopLock) Release(ctx context.Context, key, token string) error { return nil }

func TestFindVehicle_ReusesAndAvoidsDoubleAssignment(t *testing.T) {
	route := uuid.New()
	sched8, sched9, sched12 := uuid.New(), uuid.New(), uuid.New()
	v1 := repository.VehicleResult{VehicleID: uuid.New(), DriverID: uuid.New(), Capacity: 4}
	v2 := repository.VehicleResult{VehicleID: uuid.New(), DriverID: uuid.New(), Capacity: 4}
	date := time.Date(2026, 11, 18, 0, 0, 0, 0, time.UTC)
	cat := &fakeCatalog{vehicles: []repository.VehicleResult{v1, v2}}
	uc := NewFindVehicleUseCase(&config.Config{}, zap.NewNop(), cat, &fakeReservations{}, noopLock{})
	ctx := context.Background()

	// 08:00 -> v1
	cat.schedule = &client.ScheduleResponse{ID: sched8, RouteID: route, DepartureTime: "08:00"}
	r1, err := uc.Execute(ctx, FindVehicleInput{RouteID: route, ScheduleID: sched8, Date: date})
	if err != nil || r1.VehicleID != v1.VehicleID || r1.Reused || r1.DepartureTime != "08:00" {
		t.Fatalf("first: %+v %v", r1, err)
	}

	// Same schedule again (e.g. booking tx rolled back) -> same vehicle, reused
	r1b, err := uc.Execute(ctx, FindVehicleInput{RouteID: route, ScheduleID: sched8, Date: date})
	if err != nil || r1b.VehicleID != v1.VehicleID || !r1b.Reused {
		t.Fatalf("reuse: %+v %v", r1b, err)
	}

	// Overflow on the same schedule: caller excludes v1's driver -> v2
	r1c, err := uc.Execute(ctx, FindVehicleInput{RouteID: route, ScheduleID: sched8, Date: date, ExcludeDriverIDs: []uuid.UUID{v1.DriverID}})
	if err != nil || r1c.VehicleID != v2.VehicleID {
		t.Fatalf("overflow: %+v %v", r1c, err)
	}

	// 09:00 overlaps (within 2h) with both -> none available
	cat.schedule = &client.ScheduleResponse{ID: sched9, RouteID: route, DepartureTime: "09:00"}
	if _, err := uc.Execute(ctx, FindVehicleInput{RouteID: route, ScheduleID: sched9, Date: date}); err != domain.ErrNoVehiclesAvailable {
		t.Fatalf("overlap: want ErrNoVehiclesAvailable, got %v", err)
	}

	// 12:00 is outside the window -> v1 again
	cat.schedule = &client.ScheduleResponse{ID: sched12, RouteID: route, DepartureTime: "12:00"}
	r3, err := uc.Execute(ctx, FindVehicleInput{RouteID: route, ScheduleID: sched12, Date: date})
	if err != nil || r3.VehicleID != v1.VehicleID {
		t.Fatalf("later: %+v %v", r3, err)
	}
}

func TestFindVehicle_ScheduleOfAnotherRoute(t *testing.T) {
	cat := &fakeCatalog{schedule: &client.ScheduleResponse{ID: uuid.New(), RouteID: uuid.New(), DepartureTime: "08:00"}}
	uc := NewFindVehicleUseCase(&config.Config{}, zap.NewNop(), cat, &fakeReservations{}, noopLock{})
	_, err := uc.Execute(context.Background(), FindVehicleInput{RouteID: uuid.New(), ScheduleID: cat.schedule.ID, Date: time.Now()})
	if err != domain.ErrScheduleNotFound {
		t.Fatalf("want ErrScheduleNotFound, got %v", err)
	}
}

// A dry run previews the vehicle without reserving it: a real call afterwards
// still gets the same vehicle as a fresh (not reused) assignment.
func TestFindVehicle_DryRunDoesNotReserve(t *testing.T) {
	route, sched := uuid.New(), uuid.New()
	v1 := repository.VehicleResult{VehicleID: uuid.New(), DriverID: uuid.New(), Capacity: 4}
	date := time.Date(2026, 11, 18, 0, 0, 0, 0, time.UTC)
	cat := &fakeCatalog{vehicles: []repository.VehicleResult{v1},
		schedule: &client.ScheduleResponse{ID: sched, RouteID: route, DepartureTime: "08:00"}}
	res := &fakeReservations{}
	uc := NewFindVehicleUseCase(&config.Config{}, zap.NewNop(), cat, res, noopLock{})
	ctx := context.Background()

	p, err := uc.Execute(ctx, FindVehicleInput{RouteID: route, ScheduleID: sched, Date: date, DryRun: true})
	if err != nil || p.VehicleID != v1.VehicleID || !p.Tentative {
		t.Fatalf("dry run: %+v %v", p, err)
	}
	if len(res.rows) != 0 {
		t.Fatalf("dry run recorded %d reservations", len(res.rows))
	}
	r, err := uc.Execute(ctx, FindVehicleInput{RouteID: route, ScheduleID: sched, Date: date})
	if err != nil || r.VehicleID != v1.VehicleID || r.Reused || r.Tentative {
		t.Fatalf("real: %+v %v", r, err)
	}
}
