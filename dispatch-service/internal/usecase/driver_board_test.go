package usecase

import (
	"context"
	"sync"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/ruky-ec/dispatch-service/internal/client"
	"github.com/ruky-ec/dispatch-service/internal/domain"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"go.uber.org/zap"
)

// ── fakes ───────────────────────────────────────────────────────────

type fakeBoardRepo struct {
	mu       sync.Mutex
	requests *fakeRequestRepo
	reserved map[uuid.UUID]uuid.UUID // request → driver
}

func newFakeBoardRepo(requests *fakeRequestRepo) *fakeBoardRepo {
	return &fakeBoardRepo{requests: requests, reserved: map[uuid.UUID]uuid.UUID{}}
}

func (b *fakeBoardRepo) ListPendingOffersForDriver(context.Context, uuid.UUID, time.Time) ([]*domain.DriverOffer, error) {
	return nil, nil
}
func (b *fakeBoardRepo) ListAvailableScheduled(_ context.Context, after time.Time, _ int) ([]*domain.DispatchRequest, error) {
	b.mu.Lock()
	defer b.mu.Unlock()
	out := []*domain.DispatchRequest{}
	for id, r := range b.requests.reqs {
		if _, taken := b.reserved[id]; !taken && r.Status == domain.StatusScheduled && r.ScheduledAt.After(after) {
			out = append(out, r)
		}
	}
	return out, nil
}
func (b *fakeBoardRepo) ListReservedByDriver(_ context.Context, driverID uuid.UUID) ([]*domain.DispatchRequest, error) {
	b.mu.Lock()
	defer b.mu.Unlock()
	out := []*domain.DispatchRequest{}
	for id, d := range b.reserved {
		if d == driverID {
			out = append(out, b.requests.reqs[id])
		}
	}
	return out, nil
}
func (b *fakeBoardRepo) Reserve(_ context.Context, _ pgx.Tx, requestID, driverID uuid.UUID, _ time.Time) (bool, error) {
	b.mu.Lock()
	defer b.mu.Unlock()
	if _, taken := b.reserved[requestID]; taken {
		return false, nil
	}
	b.reserved[requestID] = driverID
	return true, nil
}
func (b *fakeBoardRepo) ReleaseReservation(_ context.Context, _ pgx.Tx, requestID, driverID uuid.UUID) (bool, error) {
	b.mu.Lock()
	defer b.mu.Unlock()
	if b.reserved[requestID] != driverID {
		return false, nil
	}
	delete(b.reserved, requestID)
	return true, nil
}
func (b *fakeBoardRepo) GetReservation(_ context.Context, requestID uuid.UUID) (*uuid.UUID, error) {
	b.mu.Lock()
	defer b.mu.Unlock()
	if d, ok := b.reserved[requestID]; ok {
		return &d, nil
	}
	return nil, nil
}
func (b *fakeBoardRepo) HasReservationNear(_ context.Context, driverID, requestID uuid.UUID, at time.Time, window time.Duration) (bool, error) {
	b.mu.Lock()
	defer b.mu.Unlock()
	for id, d := range b.reserved {
		if d != driverID || id == requestID {
			continue
		}
		other := b.requests.reqs[id].ScheduledAt
		if other != nil && other.Sub(at).Abs() <= window {
			return true, nil
		}
	}
	return false, nil
}

type fakeUsers struct{ blocked string }

func (u fakeUsers) DriverAccess(context.Context, uuid.UUID) (*client.DriverAccess, error) {
	if u.blocked != "" {
		return &client.DriverAccess{Allowed: false, Message: u.blocked}, nil
	}
	return &client.DriverAccess{Allowed: true}, nil
}

func newBoardUC(requests *fakeRequestRepo, board *fakeBoardRepo, outbox *fakeOutboxRepo, users client.UserClient) *driverBoardUseCase {
	uc := NewDriverBoardUseCase(scheduledConfig(), zap.NewNop(), requests, board, outbox, fakeTxMgr{}, users).(*driverBoardUseCase)
	uc.now = func() time.Time { return schedNow }
	return uc
}

// ── reserve / release ───────────────────────────────────────────────

func TestReserve_TakesScheduledRideAndNotifiesPassenger(t *testing.T) {
	ride := scheduledReq(schedNow.Add(3 * time.Hour))
	requests := newFakeRequestRepo(ride)
	board := newFakeBoardRepo(requests)
	outbox := &fakeOutboxRepo{}
	uc := newBoardUC(requests, board, outbox, fakeUsers{})
	driver := uuid.New()

	avail, err := uc.AvailableScheduled(context.Background(), driver)
	require.NoError(t, err)
	require.Len(t, avail, 1)

	_, err = uc.Reserve(context.Background(), driver, ride.ID)
	require.NoError(t, err)
	assert.Equal(t, driver, board.reserved[ride.ID])
	require.Len(t, outbox.events, 1)
	assert.Equal(t, domain.EventScheduledReserved, outbox.events[0].EventType)

	avail, _ = uc.AvailableScheduled(context.Background(), driver)
	assert.Empty(t, avail, "a taken ride is no longer offered")

	_, err = uc.Reserve(context.Background(), uuid.New(), ride.ID)
	assert.ErrorIs(t, err, domain.ErrScheduledNotAvailable, "another driver cannot take it")

	_, err = uc.Reserve(context.Background(), driver, ride.ID)
	assert.NoError(t, err, "idempotent for the same driver")
}

func TestReserve_Rules(t *testing.T) {
	soon := scheduledReq(schedNow.Add(10 * time.Minute)) // inside the 15 min lead
	a := scheduledReq(schedNow.Add(3 * time.Hour))
	b := scheduledReq(schedNow.Add(3*time.Hour + 30*time.Minute))
	requests := newFakeRequestRepo(soon, a, b)
	board := newFakeBoardRepo(requests)
	driver := uuid.New()

	uc := newBoardUC(requests, board, &fakeOutboxRepo{}, fakeUsers{})
	_, err := uc.Reserve(context.Background(), driver, soon.ID)
	assert.ErrorIs(t, err, domain.ErrScheduledTooLate)

	_, err = uc.Reserve(context.Background(), driver, a.ID)
	require.NoError(t, err)
	_, err = uc.Reserve(context.Background(), driver, b.ID)
	assert.ErrorIs(t, err, domain.ErrScheduledConflict, "two rides 30 min apart")

	blocked := newBoardUC(requests, board, &fakeOutboxRepo{}, fakeUsers{blocked: "Falta de pago"})
	_, err = blocked.Reserve(context.Background(), uuid.New(), b.ID)
	var appErr *domain.AppError
	require.ErrorAs(t, err, &appErr)
	assert.Equal(t, "DRIVER_ACCESS_BLOCKED", appErr.Type)
	assert.Equal(t, "Falta de pago", appErr.Detail)
}

type fakePicoPlaca struct {
	message string
	from    *time.Time
	to      *time.Time
	err     error
}

func (f fakePicoPlaca) Check(_ context.Context, _ uuid.UUID, from, to time.Time) (*client.PicoPlacaResult, error) {
	if f.from != nil {
		*f.from, *f.to = from, to
	}
	if f.err != nil {
		return nil, f.err
	}
	if f.message == "" {
		return &client.PicoPlacaResult{}, nil
	}
	m := f.message
	return &client.PicoPlacaResult{Restricted: true, Message: &m}, nil
}

func TestReserve_PicoYPlacaAtTheRideTime(t *testing.T) {
	ride := scheduledReq(schedNow.Add(3 * time.Hour))
	ride.DurationSeconds = 1800
	requests := newFakeRequestRepo(ride)
	board := newFakeBoardRepo(requests)

	var from, to time.Time
	msg := "Pico y placa: tu vehículo PBA-1231 (termina en 1) no puede circular hoy de 16:00 a 20:00."
	uc := WithPicoPlaca(newBoardUC(requests, board, &fakeOutboxRepo{}, fakeUsers{}),
		fakePicoPlaca{message: msg, from: &from, to: &to}).(*driverBoardUseCase)
	_, err := uc.Reserve(context.Background(), uuid.New(), ride.ID)
	var appErr *domain.AppError
	require.ErrorAs(t, err, &appErr)
	assert.Equal(t, "PICO_Y_PLACA", appErr.Type)
	assert.Equal(t, msg, appErr.Detail)
	assert.Equal(t, *ride.ScheduledAt, from)
	assert.Equal(t, ride.ScheduledAt.Add(30*time.Minute), to, "checked for the ride's duration")
	assert.Empty(t, board.reserved)

	// Catalog down: the driver is not blocked.
	ok := WithPicoPlaca(newBoardUC(requests, board, &fakeOutboxRepo{}, fakeUsers{}),
		fakePicoPlaca{err: context.DeadlineExceeded}).(*driverBoardUseCase)
	_, err = ok.Reserve(context.Background(), uuid.New(), ride.ID)
	assert.NoError(t, err)
}

func TestRelease_GivesTheRideBack(t *testing.T) {
	ride := scheduledReq(schedNow.Add(3 * time.Hour))
	requests := newFakeRequestRepo(ride)
	board := newFakeBoardRepo(requests)
	outbox := &fakeOutboxRepo{}
	uc := newBoardUC(requests, board, outbox, fakeUsers{})
	driver := uuid.New()
	_, err := uc.Reserve(context.Background(), driver, ride.ID)
	require.NoError(t, err)

	assert.ErrorIs(t, uc.Release(context.Background(), uuid.New(), ride.ID), domain.ErrNotReservedByDriver)
	require.NoError(t, uc.Release(context.Background(), driver, ride.ID))
	assert.Empty(t, board.reserved)
	assert.Equal(t, domain.EventScheduledReleased, outbox.events[len(outbox.events)-1].EventType)
}

// ── activation of a taken ride ──────────────────────────────────────

func TestActivation_AssignsTakenRideToItsDriver(t *testing.T) {
	ride := scheduledReq(schedNow.Add(10 * time.Minute))
	requests := newFakeRequestRepo(ride)
	board := newFakeBoardRepo(requests)
	driver := uuid.New()
	board.reserved[ride.ID] = driver
	outbox := &fakeOutboxRepo{}
	offers := newFakeOfferRepo()

	f := newActivationFixture(requests)
	f.uc.WithReservations(board, offers, outbox, fakeUsers{})

	n, err := f.uc.ActivateDue(context.Background())
	require.NoError(t, err)
	assert.Equal(t, 1, n)
	got := requests.get(ride.ID)
	assert.Equal(t, domain.StatusAssigned, got.Status)
	require.NotNil(t, got.DriverID)
	assert.Equal(t, driver, *got.DriverID)
	assert.Empty(t, f.dispatched, "no search: it went straight to its driver")
	require.Len(t, outbox.events, 1)
	assert.Equal(t, domain.EventDriverAssigned, outbox.events[0].EventType)
}

func TestActivation_SearchesWhenTheDriverIsBusy(t *testing.T) {
	ride := scheduledReq(schedNow.Add(10 * time.Minute))
	driver := uuid.New()
	busy := newRequest(domain.StatusOnTrip, nil)
	busy.DriverID = &driver
	requests := newFakeRequestRepo(ride, busy)
	board := newFakeBoardRepo(requests)
	board.reserved[ride.ID] = driver

	f := newActivationFixture(requests)
	f.uc.WithReservations(board, newFakeOfferRepo(), &fakeOutboxRepo{}, fakeUsers{})

	_, err := f.uc.ActivateDue(context.Background())
	require.NoError(t, err)
	assert.Equal(t, domain.StatusSearching, requests.get(ride.ID).Status)
	assert.Equal(t, []uuid.UUID{ride.ID}, f.dispatched)
}
