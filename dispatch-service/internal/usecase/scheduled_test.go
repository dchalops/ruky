package usecase

import (
	"context"
	"sync"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/ruky-ec/dispatch-service/internal/client"
	"github.com/ruky-ec/dispatch-service/internal/config"
	"github.com/ruky-ec/dispatch-service/internal/domain"
	"github.com/ruky-ec/dispatch-service/internal/repository"
	"github.com/ruky-ec/dispatch-service/internal/transport/http/dto"
	"github.com/shopspring/decimal"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"go.uber.org/zap"
)

var schedNow = time.Date(2026, 11, 18, 15, 0, 0, 0, time.UTC)

func scheduledConfig() *config.Config {
	cfg := testConfig()
	cfg.ScheduledLeadMinutes = 15
	cfg.ScheduledMinAdvance = 30 * time.Minute
	cfg.ScheduledMaxAdvance = 7 * 24 * time.Hour
	cfg.SearchWindowDefault = 5 * time.Minute
	return cfg
}

func strPtr(s string) *string { return &s }

// ── Quote repo fake ─────────────────────────────────────────────────

type fakeQuoteRepo struct {
	quotes map[uuid.UUID]*domain.DispatchQuote
}

func (r *fakeQuoteRepo) Create(_ context.Context, _ pgx.Tx, q *domain.DispatchQuote) error {
	r.quotes[q.ID] = q
	return nil
}
func (r *fakeQuoteRepo) GetByID(_ context.Context, id uuid.UUID) (*domain.DispatchQuote, error) {
	return r.quotes[id], nil
}
func (r *fakeQuoteRepo) GetByIDForUpdate(ctx context.Context, _ pgx.Tx, id uuid.UUID) (*domain.DispatchQuote, error) {
	return r.GetByID(ctx, id)
}

// ── Create request fixture ──────────────────────────────────────────

type createFixture struct {
	uc         *createRequestUseCase
	quote      *domain.DispatchQuote
	requests   *fakeRequestRepo
	stateLogs  *fakeStateLogRepo
	outbox     *fakeOutboxRepo
	dispatched []uuid.UUID
}

func newCreateFixture(t *testing.T) *createFixture {
	t.Helper()
	passenger := uuid.New()
	quote := &domain.DispatchQuote{
		ID:          uuid.New(),
		PassengerID: passenger,
		OriginLat:   -0.1807, OriginLng: -78.4678,
		DestLat: -0.2000, DestLng: -78.5000,
		DistanceKm:       8.5,
		DurationSeconds:  1020,
		PickupETASeconds: 180,
		Fare:             decimal.RequireFromString("7.40"),
		Currency:         "USD",
		ExpiresAt:        schedNow.Add(90 * time.Second),
	}
	f := &createFixture{
		quote:     quote,
		requests:  newFakeRequestRepo(),
		stateLogs: &fakeStateLogRepo{},
		outbox:    &fakeOutboxRepo{},
	}
	quotes := &fakeQuoteRepo{quotes: map[uuid.UUID]*domain.DispatchQuote{quote.ID: quote}}
	uc := NewCreateRequestUseCase(scheduledConfig(), zap.NewNop(), quotes, f.requests, f.stateLogs, f.outbox, fakeTxMgr{}, nil).(*createRequestUseCase)
	uc.now = func() time.Time { return schedNow }
	uc.dispatch = func(id uuid.UUID) { f.dispatched = append(f.dispatched, id) }
	f.uc = uc
	return f
}

func (f *createFixture) body(scheduledAt *string) *dto.CreateRequestDTO {
	return &dto.CreateRequestDTO{
		QuoteID:       f.quote.ID.String(),
		OriginAddress: "Av. Amazonas y Naciones Unidas",
		DestAddress:   "Quicentro Sur",
		ScheduledAt:   scheduledAt,
	}
}

// ── Schedule validation ─────────────────────────────────────────────

func TestParseSchedule(t *testing.T) {
	minA, maxA := 30*time.Minute, 7*24*time.Hour
	at := func(d time.Duration) *string { return strPtr(schedNow.Add(d).Format(time.RFC3339)) }

	t.Run("absent or blank means on-demand", func(t *testing.T) {
		for _, raw := range []*string{nil, strPtr(""), strPtr("   ")} {
			got, err := parseSchedule(raw, schedNow, minA, maxA)
			require.NoError(t, err)
			assert.Nil(t, got)
		}
	})

	t.Run("valid window, any offset, normalized to UTC", func(t *testing.T) {
		got, err := parseSchedule(at(30*time.Minute), schedNow, minA, maxA)
		require.NoError(t, err)
		assert.True(t, got.Equal(schedNow.Add(30*time.Minute)), "exactly 30 min is allowed")

		got, err = parseSchedule(at(7*24*time.Hour), schedNow, minA, maxA)
		require.NoError(t, err)
		assert.True(t, got.Equal(schedNow.Add(7*24*time.Hour)), "exactly 7 days is allowed")

		// 2026-11-18T12:00:00-05:00 (Quito) == 17:00Z
		got, err = parseSchedule(strPtr("2026-11-18T12:00:00-05:00"), schedNow, minA, maxA)
		require.NoError(t, err)
		assert.Equal(t, time.Date(2026, 11, 18, 17, 0, 0, 0, time.UTC), *got)
		assert.Equal(t, time.UTC, got.Location())
	})

	cases := []struct {
		name   string
		raw    *string
		detail string
	}{
		{"too soon", at(29 * time.Minute), "al menos 30 minutos"},
		{"in the past", at(-time.Hour), "al menos 30 minutos"},
		{"too far", at(7*24*time.Hour + time.Minute), "máximo de 7 días"},
		{"bad format", strPtr("mañana a las 8"), "RFC3339"},
		{"no timezone", strPtr("2026-11-18T18:00:00"), "RFC3339"},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			_, err := parseSchedule(tc.raw, schedNow, minA, maxA)
			appErr, ok := domain.IsAppError(err)
			require.True(t, ok, "expected AppError, got %v", err)
			assert.Equal(t, "INVALID_SCHEDULE", appErr.Type)
			assert.Equal(t, 400, appErr.Status)
			assert.Contains(t, appErr.Detail, tc.detail)
		})
	}
}

// ── Create request ──────────────────────────────────────────────────

func TestCreateRequest_ScheduledDoesNotDispatch(t *testing.T) {
	f := newCreateFixture(t)
	want := schedNow.Add(2 * time.Hour)

	req, err := f.uc.Execute(context.Background(), f.quote.PassengerID, f.body(strPtr(want.Format(time.RFC3339))), "idem-1")
	require.NoError(t, err)

	assert.Equal(t, domain.StatusScheduled, req.Status)
	require.NotNil(t, req.ScheduledAt)
	assert.True(t, req.ScheduledAt.Equal(want))
	assert.True(t, req.Fare.Equal(decimal.RequireFromString("7.40")), "fare locked from the quote")
	assert.Empty(t, f.dispatched, "no dispatch for a scheduled ride")

	stored := f.requests.get(req.ID)
	assert.Equal(t, domain.StatusScheduled, stored.Status)

	require.Len(t, f.stateLogs.logs, 1)
	assert.Equal(t, "SCHEDULED", f.stateLogs.logs[0].ToStatus)
	assert.Nil(t, f.stateLogs.logs[0].FromStatus)

	require.Equal(t, []string{domain.EventRequestCreated}, f.outbox.types())
	p := f.outbox.events[0].Payload
	assert.Equal(t, "SCHEDULED", p["status"])
	assert.Equal(t, "2026-11-18T17:00:00Z", p["scheduled_at"])
	assert.Equal(t, "7.40", p["fare"])

	detail := dto.NewRequestDetail(req)
	require.NotNil(t, detail.ScheduledAt)
	assert.Equal(t, "2026-11-18T17:00:00Z", *detail.ScheduledAt)
}

func TestCreateRequest_OnDemandUnchanged(t *testing.T) {
	f := newCreateFixture(t)

	req, err := f.uc.Execute(context.Background(), f.quote.PassengerID, f.body(nil), "idem-2")
	require.NoError(t, err)

	assert.Equal(t, domain.StatusSearching, req.Status)
	assert.Nil(t, req.ScheduledAt)
	assert.Equal(t, []uuid.UUID{req.ID}, f.dispatched, "dispatch starts immediately")
	assert.Equal(t, "SEARCHING", f.stateLogs.logs[0].ToStatus)
	assert.Equal(t, "SEARCHING", f.outbox.events[0].Payload["status"])
	assert.Nil(t, f.outbox.events[0].Payload["scheduled_at"])
	assert.Nil(t, dto.NewRequestDetail(req).ScheduledAt)
}

func TestCreateRequest_InvalidScheduleCreatesNothing(t *testing.T) {
	for name, d := range map[string]time.Duration{"too soon": 10 * time.Minute, "too far": 8 * 24 * time.Hour} {
		t.Run(name, func(t *testing.T) {
			f := newCreateFixture(t)
			_, err := f.uc.Execute(context.Background(), f.quote.PassengerID,
				f.body(strPtr(schedNow.Add(d).Format(time.RFC3339))), "idem-3")
			appErr, ok := domain.IsAppError(err)
			require.True(t, ok)
			assert.Equal(t, "INVALID_SCHEDULE", appErr.Type)
			assert.Empty(t, f.requests.reqs)
			assert.Empty(t, f.outbox.events)
			assert.Empty(t, f.dispatched)
		})
	}
}

// ── Activation job ──────────────────────────────────────────────────

type activationFixture struct {
	uc         *scheduledActivationUseCase
	requests   *fakeRequestRepo
	stateLogs  *fakeStateLogRepo
	hub        *fakeHub
	mu         sync.Mutex
	dispatched []uuid.UUID
}

func scheduledReq(at time.Time) *domain.DispatchRequest {
	r := newRequest(domain.StatusScheduled, nil)
	r.ScheduledAt = &at
	return r
}

func newActivationFixture(repo *fakeRequestRepo) *activationFixture {
	f := &activationFixture{requests: repo, stateLogs: &fakeStateLogRepo{}, hub: &fakeHub{}}
	f.uc = f.newUC(repo)
	return f
}

// newUC builds another "instance" of the job sharing the same repository.
func (f *activationFixture) newUC(repo repository.RequestRepository) *scheduledActivationUseCase {
	uc := NewScheduledActivationUseCase(scheduledConfig(), zap.NewNop(), repo, f.stateLogs, fakeTxMgr{}, f.hub, nil).(*scheduledActivationUseCase)
	uc.now = func() time.Time { return schedNow }
	uc.dispatch = func(id uuid.UUID) {
		f.mu.Lock()
		defer f.mu.Unlock()
		f.dispatched = append(f.dispatched, id)
	}
	return uc
}

func TestScheduledActivation_OnlyDueRequests(t *testing.T) {
	overdue := scheduledReq(schedNow.Add(-5 * time.Minute))  // missed tick: still activated
	due := scheduledReq(schedNow.Add(10 * time.Minute))      // inside the 15 min lead
	boundary := scheduledReq(schedNow.Add(15 * time.Minute)) // exactly now + lead
	notYet := scheduledReq(schedNow.Add(15*time.Minute + time.Second))
	later := scheduledReq(schedNow.Add(2 * time.Hour))
	cancelled := scheduledReq(schedNow.Add(5 * time.Minute))
	cancelled.Status = domain.StatusCancelled
	onDemand := newRequest(domain.StatusSearching, nil)

	f := newActivationFixture(newFakeRequestRepo(overdue, due, boundary, notYet, later, cancelled, onDemand))

	n, err := f.uc.ActivateDue(context.Background())
	require.NoError(t, err)
	assert.Equal(t, 3, n)
	assert.ElementsMatch(t, []uuid.UUID{overdue.ID, due.ID, boundary.ID}, f.dispatched)

	for _, r := range []*domain.DispatchRequest{overdue, due, boundary} {
		got := f.requests.get(r.ID)
		assert.Equal(t, domain.StatusSearching, got.Status)
		assert.NotNil(t, got.ScheduledAt, "scheduled_at kept for history")
	}
	for _, r := range []*domain.DispatchRequest{notYet, later} {
		assert.Equal(t, domain.StatusScheduled, f.requests.get(r.ID).Status)
	}
	assert.Equal(t, domain.StatusCancelled, f.requests.get(cancelled.ID).Status)

	require.Len(t, f.stateLogs.logs, 3)
	for _, l := range f.stateLogs.logs {
		require.NotNil(t, l.FromStatus)
		assert.Equal(t, "SCHEDULED", *l.FromStatus)
		assert.Equal(t, "SEARCHING", l.ToStatus)
		assert.Equal(t, domain.ActorSystem, l.TriggeredBy)
	}
	assert.Equal(t, []string{domain.WSSearchStarted, domain.WSSearchStarted, domain.WSSearchStarted}, f.hub.types())
	assert.Equal(t, "SEARCHING", f.hub.last()["status"])

	// Second tick: nothing left to do.
	n, err = f.uc.ActivateDue(context.Background())
	require.NoError(t, err)
	assert.Zero(t, n)
	assert.Len(t, f.dispatched, 3)
}

// staleListRepo returns IDs from a stale snapshot, as another instance or a
// passenger cancel may change the status between the list and the CAS.
type staleListRepo struct {
	*fakeRequestRepo
	ids []uuid.UUID
}

func (r *staleListRepo) ListDueScheduled(context.Context, time.Time, int) ([]uuid.UUID, error) {
	return r.ids, nil
}

func TestScheduledActivation_CASSkipsChangedRequests(t *testing.T) {
	cancelledMeanwhile := scheduledReq(schedNow.Add(5 * time.Minute))
	cancelledMeanwhile.Status = domain.StatusCancelled
	activatedElsewhere := scheduledReq(schedNow.Add(5 * time.Minute))
	activatedElsewhere.Status = domain.StatusSearching
	stillScheduled := scheduledReq(schedNow.Add(5 * time.Minute))

	base := newFakeRequestRepo(cancelledMeanwhile, activatedElsewhere, stillScheduled)
	f := newActivationFixture(base)
	f.uc = f.newUC(&staleListRepo{fakeRequestRepo: base, ids: []uuid.UUID{cancelledMeanwhile.ID, activatedElsewhere.ID, stillScheduled.ID}})

	n, err := f.uc.ActivateDue(context.Background())
	require.NoError(t, err)
	assert.Equal(t, 1, n)
	assert.Equal(t, []uuid.UUID{stillScheduled.ID}, f.dispatched)
	assert.Equal(t, domain.StatusCancelled, base.get(cancelledMeanwhile.ID).Status, "a cancelled ride is never revived")
	assert.Len(t, f.stateLogs.logs, 1)
}

func TestScheduledActivation_ConcurrentInstancesActivateOnce(t *testing.T) {
	var reqs []*domain.DispatchRequest
	for i := 0; i < 20; i++ {
		reqs = append(reqs, scheduledReq(schedNow.Add(time.Duration(i)*time.Second)))
	}
	repo := newFakeRequestRepo(reqs...)
	f := newActivationFixture(repo)
	instances := []*scheduledActivationUseCase{f.uc, f.newUC(repo), f.newUC(repo), f.newUC(repo)}

	var wg sync.WaitGroup
	var mu sync.Mutex
	total := 0
	for _, inst := range instances {
		wg.Add(1)
		go func(uc *scheduledActivationUseCase) {
			defer wg.Done()
			n, err := uc.ActivateDue(context.Background())
			assert.NoError(t, err)
			mu.Lock()
			total += n
			mu.Unlock()
		}(inst)
	}
	wg.Wait()

	assert.Equal(t, 20, total)
	assert.Len(t, f.dispatched, 20, "each request dispatched exactly once")
	seen := map[uuid.UUID]bool{}
	for _, id := range f.dispatched {
		assert.False(t, seen[id], "duplicate dispatch for %s", id)
		seen[id] = true
	}
}

// ── Cancellation ────────────────────────────────────────────────────

func TestCancel_ScheduledIsFree(t *testing.T) {
	req := scheduledReq(schedNow.Add(30 * time.Minute)) // even right before activation
	requests := newFakeRequestRepo(req)
	stateLogs, outbox, hub := &fakeStateLogRepo{}, &fakeOutboxRepo{}, &fakeHub{}
	uc := NewCancelRequestUseCase(scheduledConfig(), zap.NewNop(), requests, newFakeOfferRepo(), stateLogs, outbox, fakeTxMgr{}, hub)

	res, err := uc.Execute(context.Background(), req.ID, req.PassengerID, "Cambié de planes")
	require.NoError(t, err)
	assert.Equal(t, "CANCELLED", res.Status)
	assert.Zero(t, res.CancellationFee)

	got := requests.get(req.ID)
	assert.Equal(t, domain.StatusCancelled, got.Status)
	require.NotNil(t, got.CancellationFee)
	assert.True(t, got.CancellationFee.IsZero())
	assert.Equal(t, domain.ActorClient, *got.CancelledBy)

	require.Len(t, stateLogs.logs, 1)
	assert.Equal(t, "SCHEDULED", *stateLogs.logs[0].FromStatus)
	assert.Equal(t, "CANCELLED", stateLogs.logs[0].ToStatus)

	require.Equal(t, []string{domain.EventCancelled}, outbox.types())
	assert.Equal(t, "SCHEDULED", outbox.events[0].Payload["previous_status"])
	assert.Equal(t, "0.00", outbox.events[0].Payload["cancellation_fee"])
	assert.Nil(t, outbox.events[0].Payload["driver_id"])

	// Cancelling twice is rejected.
	_, err = uc.Execute(context.Background(), req.ID, req.PassengerID, "")
	assertAppError(t, err, domain.ErrInvalidStatus)
}

func TestCancel_ScheduledOnlyByOwner(t *testing.T) {
	req := scheduledReq(schedNow.Add(time.Hour))
	uc := NewCancelRequestUseCase(scheduledConfig(), zap.NewNop(), newFakeRequestRepo(req), newFakeOfferRepo(), &fakeStateLogRepo{}, &fakeOutboxRepo{}, fakeTxMgr{}, &fakeHub{})
	_, err := uc.Execute(context.Background(), req.ID, uuid.New(), "")
	assertAppError(t, err, domain.ErrForbidden)
}

// ── State machine / listing ─────────────────────────────────────────

func TestStatusTransitions_Scheduled(t *testing.T) {
	assert.True(t, domain.StatusScheduled.CanTransitionTo(domain.StatusSearching))
	assert.True(t, domain.StatusScheduled.CanTransitionTo(domain.StatusCancelled))
	assert.False(t, domain.StatusScheduled.CanTransitionTo(domain.StatusAssigned))
	assert.False(t, domain.StatusScheduled.CanTransitionTo(domain.StatusCompleted))
	assert.False(t, domain.StatusSearching.CanTransitionTo(domain.StatusScheduled))
	assert.False(t, domain.StatusCancelled.CanTransitionTo(domain.StatusSearching))
	assert.False(t, domain.StatusScheduled.IsTerminal())
	assert.False(t, domain.StatusScheduled.IsDriverActive())
}

func TestParseStatusFilter_AcceptsScheduled(t *testing.T) {
	got, err := ParseStatusFilter("scheduled,SEARCHING")
	require.NoError(t, err)
	assert.Equal(t, []domain.DispatchRequestStatus{domain.StatusScheduled, domain.StatusSearching}, got)
}

func TestListMine_FiltersByPassengerAndStatus(t *testing.T) {
	mine := scheduledReq(schedNow.Add(time.Hour))
	mineDone := newRequest(domain.StatusCompleted, nil)
	mineDone.PassengerID = mine.PassengerID
	other := scheduledReq(schedNow.Add(time.Hour))

	repo := newFakeRequestRepo(mine, mineDone, other)
	uc := NewGetRequestUseCase(zap.NewNop(), repo, newFakeOfferRepo())

	page, err := uc.ListMine(context.Background(), mine.PassengerID, 0, 500, "SCHEDULED")
	require.NoError(t, err)
	require.Len(t, page.Items, 1)
	assert.Equal(t, mine.ID, page.Items[0].ID)
	assert.Equal(t, 1, page.Page)
	assert.Equal(t, 100, page.Limit)
	require.NotNil(t, repo.lastFilter.PassengerID)
	assert.Equal(t, mine.PassengerID, *repo.lastFilter.PassengerID)

	page, err = uc.ListMine(context.Background(), mine.PassengerID, 1, 20, "")
	require.NoError(t, err)
	assert.Len(t, page.Items, 2)

	_, err = uc.ListMine(context.Background(), mine.PassengerID, 1, 20, "LATER")
	appErr, ok := domain.IsAppError(err)
	require.True(t, ok)
	assert.Equal(t, "INVALID_STATUS_FILTER", appErr.Type)
}

// ── Quote for a scheduled ride ──────────────────────────────────────

type fakePricing struct{ last *client.QuoteRequest }

func (p *fakePricing) GetPrivateQuote(_ context.Context, req *client.QuoteRequest) (*client.QuoteResponse, error) {
	p.last = req
	return &client.QuoteResponse{DistanceKm: 8.5, DurationSeconds: 1020, Fare: decimal.RequireFromString("7.40"), Currency: "USD"}, nil
}

type fakeLocation struct{ drivers []client.NearbyDriver }

func (l *fakeLocation) GetNearbyDrivers(context.Context, float64, float64, float64, int, *uuid.UUID) ([]client.NearbyDriver, error) {
	return l.drivers, nil
}

func TestCreateQuote_ScheduledNeedsNoDriversAndPricesPickupTime(t *testing.T) {
	cfg := scheduledConfig()
	cfg.QuoteExpirySeconds = 90
	pricing := &fakePricing{}
	quotes := &fakeQuoteRepo{quotes: map[uuid.UUID]*domain.DispatchQuote{}}
	uc := NewCreateQuoteUseCase(cfg, zap.NewNop(), quotes, fakeTxMgr{}, pricing, &fakeLocation{})
	body := &dto.QuoteRequest{OriginLat: -0.1807, OriginLng: -78.4678, DestLat: -0.2, DestLng: -78.5}

	// On-demand without drivers nearby: quoted anyway (the request will keep
	// searching for the configured window).
	q0, err := uc.Execute(context.Background(), uuid.New(), body)
	require.NoError(t, err)
	assert.Zero(t, q0.DriversNearby)
	assert.Equal(t, 5, q0.SearchWindowMinutes)

	// Scheduled: no drivers online is fine; priced for the pickup time.
	at := time.Now().Add(2 * time.Hour).UTC().Truncate(time.Second)
	body.ScheduledAt = strPtr(at.Format(time.RFC3339))
	q, err := uc.Execute(context.Background(), uuid.New(), body)
	require.NoError(t, err)
	require.NotNil(t, q.ScheduledAt)
	assert.True(t, q.ScheduledAt.Equal(at))
	assert.Equal(t, at.Format(time.RFC3339), pricing.last.DateTime)
	assert.Zero(t, q.PickupETASeconds)

	// Same validation window as the request.
	body.ScheduledAt = strPtr(time.Now().Add(5 * time.Minute).Format(time.RFC3339))
	_, err = uc.Execute(context.Background(), uuid.New(), body)
	assertAppError(t, err, domain.ErrInvalidSchedule)
}

func TestCreateRequest_ScheduledQuoteMustMatchRequestTime(t *testing.T) {
	quotedFor := schedNow.Add(2 * time.Hour)

	t.Run("different time is rejected", func(t *testing.T) {
		f := newCreateFixture(t)
		f.quote.ScheduledAt = &quotedFor
		_, err := f.uc.Execute(context.Background(), f.quote.PassengerID,
			f.body(strPtr(quotedFor.Add(time.Hour).Format(time.RFC3339))), "idem-4")
		assertAppError(t, err, domain.ErrInvalidSchedule)
		assert.Empty(t, f.requests.reqs)
	})

	t.Run("on-demand with a scheduled quote is rejected", func(t *testing.T) {
		f := newCreateFixture(t)
		f.quote.ScheduledAt = &quotedFor
		_, err := f.uc.Execute(context.Background(), f.quote.PassengerID, f.body(nil), "idem-5")
		assertAppError(t, err, domain.ErrInvalidSchedule)
	})

	t.Run("same instant in another offset is accepted", func(t *testing.T) {
		f := newCreateFixture(t)
		f.quote.ScheduledAt = &quotedFor
		quito := time.FixedZone("ECT", -5*3600)
		req, err := f.uc.Execute(context.Background(), f.quote.PassengerID,
			f.body(strPtr(quotedFor.In(quito).Format(time.RFC3339))), "idem-6")
		require.NoError(t, err)
		assert.Equal(t, domain.StatusScheduled, req.Status)
	})
}
