package usecase

import (
	"github.com/ruky-ec/dispatch-service/internal/client"
	"context"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/ruky-ec/dispatch-service/internal/config"
	"github.com/ruky-ec/dispatch-service/internal/domain"
	"github.com/shopspring/decimal"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"go.uber.org/zap"
)

type tripFixture struct {
	uc         *driverTripUseCase
	requests   *fakeRequestRepo
	offers     *fakeOfferRepo
	stateLogs  *fakeStateLogRepo
	outbox     *fakeOutboxRepo
	hub        *fakeHub
	now        time.Time
	redispatch []uuid.UUID
}

func testConfig() *config.Config {
	return &config.Config{
		CancelFeePercent:  0.30,
		NoShowWaitSeconds: 300,
		NoShowFeePercent:  0.50,
	}
}

func newRequest(status domain.DispatchRequestStatus, driverID *uuid.UUID) *domain.DispatchRequest {
	return &domain.DispatchRequest{
		ID:              uuid.New(),
		QuoteID:         uuid.New(),
		PassengerID:     uuid.New(),
		DriverID:        driverID,
		Status:          status,
		OriginLat:       -0.1807,
		OriginLng:       -78.4678,
		DestLat:         -0.2000,
		DestLng:         -78.5000,
		OriginAddress:   "Av. Amazonas y Naciones Unidas",
		DestAddress:     "Quicentro Sur",
		Fare:            decimal.RequireFromString("7.40"),
		Currency:        "USD",
		DistanceKm:      8.5,
		DurationSeconds: 1020,
		PickupETASecs:   180,
		CreatedAt:       time.Now(),
		UpdatedAt:       time.Now(),
	}
}

func newTripFixture(reqs ...*domain.DispatchRequest) *tripFixture {
	f := &tripFixture{
		requests:  newFakeRequestRepo(reqs...),
		offers:    newFakeOfferRepo(),
		stateLogs: &fakeStateLogRepo{},
		outbox:    &fakeOutboxRepo{},
		hub:       &fakeHub{},
		now:       time.Date(2026, 11, 17, 15, 0, 0, 0, time.UTC),
	}
	uc := NewDriverTripUseCase(testConfig(), zap.NewNop(), f.requests, f.offers, f.stateLogs, f.outbox, fakeTxMgr{}, f.hub, nil).(*driverTripUseCase)
	uc.now = func() time.Time { return f.now }
	uc.redispatch = func(id uuid.UUID) { f.redispatch = append(f.redispatch, id) }
	f.uc = uc
	return f
}

func assertAppError(t *testing.T, err error, want *domain.AppError) {
	t.Helper()
	appErr, ok := domain.IsAppError(err)
	require.True(t, ok, "expected AppError, got %v", err)
	assert.Equal(t, want.Type, appErr.Type)
	assert.Equal(t, want.Status, appErr.Status)
}

func TestDriverTrip_HappyPath_ArriveStartComplete(t *testing.T) {
	driverID := uuid.New()
	req := newRequest(domain.StatusAssigned, &driverID)
	f := newTripFixture(req)
	ctx := context.Background()

	got, err := f.uc.Arrive(ctx, req.ID, driverID)
	require.NoError(t, err)
	assert.Equal(t, domain.StatusDriverArrived, got.Status)
	require.NotNil(t, got.ArrivedAt)

	f.now = f.now.Add(2 * time.Minute)
	got, err = f.uc.Start(ctx, req.ID, driverID)
	require.NoError(t, err)
	assert.Equal(t, domain.StatusOnTrip, got.Status)
	require.NotNil(t, got.StartedAt)

	f.now = f.now.Add(20 * time.Minute)
	got, err = f.uc.Complete(ctx, req.ID, driverID)
	require.NoError(t, err)
	assert.Equal(t, domain.StatusCompleted, got.Status)
	require.NotNil(t, got.FinalFare)
	assert.Equal(t, "7.40", got.FinalFare.StringFixed(2))
	require.NotNil(t, got.CompletedAt)

	assert.Equal(t, []string{domain.EventDriverArrived, domain.EventTripStarted, domain.EventCompleted}, f.outbox.types())
	assert.Equal(t, []string{domain.WSDriverArrived, domain.WSOnTrip, domain.WSCompleted}, f.hub.types())

	completed := f.outbox.events[2].Payload
	assert.Equal(t, req.ID.String(), completed["request_id"])
	assert.Equal(t, req.PassengerID.String(), completed["passenger_id"])
	assert.Equal(t, driverID.String(), completed["driver_id"])
	assert.Equal(t, "7.40", completed["fare"])
	assert.Equal(t, "7.40", completed["quoted_fare"])
	assert.Equal(t, "USD", completed["currency"])
	assert.Equal(t, "UPFRONT", completed["pricing_mode"])
	assert.Equal(t, false, completed["destination_changed"])
	assert.Equal(t, 1200, completed["trip_duration_seconds"])

	ws := f.hub.last()
	assert.Equal(t, "COMPLETED", ws["status"])
	assert.Equal(t, 7.40, ws["final_fare"])

	// State log: one entry per transition, triggered by the driver
	require.Len(t, f.stateLogs.logs, 3)
	for _, l := range f.stateLogs.logs {
		assert.Equal(t, domain.ActorDriver, l.TriggeredBy)
		assert.Equal(t, driverID, *l.ActorID)
	}
}

func TestDriverTrip_Complete_UsesConfirmedDestinationChangeFare(t *testing.T) {
	driverID := uuid.New()
	req := newRequest(domain.StatusOnTrip, &driverID)
	changed := decimal.RequireFromString("9.10")
	req.FinalFare = &changed
	started := time.Date(2026, 11, 17, 14, 50, 0, 0, time.UTC)
	req.StartedAt = &started
	f := newTripFixture(req)

	got, err := f.uc.Complete(context.Background(), req.ID, driverID)
	require.NoError(t, err)
	assert.Equal(t, "9.10", got.FinalFare.StringFixed(2))

	payload := f.outbox.events[0].Payload
	assert.Equal(t, "9.10", payload["fare"])
	assert.Equal(t, "9.10", payload["final_fare"])
	assert.Equal(t, "7.40", payload["quoted_fare"])
	assert.Equal(t, true, payload["destination_changed"])
	assert.Equal(t, 600, payload["trip_duration_seconds"])
}

func TestDriverTrip_OnlyAssignedDriverMayAct(t *testing.T) {
	driverID := uuid.New()
	req := newRequest(domain.StatusAssigned, &driverID)
	f := newTripFixture(req)
	other := uuid.New()
	ctx := context.Background()

	_, err := f.uc.Arrive(ctx, req.ID, other)
	assertAppError(t, err, domain.ErrNotAssignedDriver)
	_, err = f.uc.Cancel(ctx, req.ID, other, "")
	assertAppError(t, err, domain.ErrNotAssignedDriver)

	// Unassigned (still searching) request
	searching := newRequest(domain.StatusSearching, nil)
	f2 := newTripFixture(searching)
	_, err = f2.uc.Start(ctx, searching.ID, driverID)
	assertAppError(t, err, domain.ErrNotAssignedDriver)

	_, err = f.uc.Arrive(ctx, uuid.New(), driverID)
	assertAppError(t, err, domain.ErrRequestNotFound)

	assert.Empty(t, f.outbox.events)
	assert.Empty(t, f.hub.msgs)
}

func TestDriverTrip_InvalidTransitions(t *testing.T) {
	driverID := uuid.New()
	ctx := context.Background()

	assigned := newRequest(domain.StatusAssigned, &driverID)
	f := newTripFixture(assigned)
	_, err := f.uc.Start(ctx, assigned.ID, driverID)
	assertAppError(t, err, domain.ErrInvalidStatus)
	_, err = f.uc.Complete(ctx, assigned.ID, driverID)
	assertAppError(t, err, domain.ErrInvalidStatus)

	arrived := newRequest(domain.StatusDriverArrived, &driverID)
	f = newTripFixture(arrived)
	_, err = f.uc.Complete(ctx, arrived.ID, driverID)
	assertAppError(t, err, domain.ErrInvalidStatus)

	cancelled := newRequest(domain.StatusCancelled, &driverID)
	f = newTripFixture(cancelled)
	_, err = f.uc.Arrive(ctx, cancelled.ID, driverID)
	assertAppError(t, err, domain.ErrInvalidStatus)
	assert.Empty(t, f.outbox.events)
}

func TestDriverTrip_RepeatedActionIsIdempotent(t *testing.T) {
	driverID := uuid.New()
	req := newRequest(domain.StatusAssigned, &driverID)
	f := newTripFixture(req)
	ctx := context.Background()

	_, err := f.uc.Arrive(ctx, req.ID, driverID)
	require.NoError(t, err)
	got, err := f.uc.Arrive(ctx, req.ID, driverID)
	require.NoError(t, err)
	assert.Equal(t, domain.StatusDriverArrived, got.Status)
	assert.Len(t, f.outbox.events, 1, "retry must not emit a second event")
	assert.Len(t, f.hub.msgs, 1)
}

func TestDriverTrip_CancelWhileAssigned_ReturnsToSearching(t *testing.T) {
	driverID := uuid.New()
	req := newRequest(domain.StatusAssigned, &driverID)
	f := newTripFixture(req)
	offer := &domain.DispatchOffer{ID: uuid.New(), RequestID: req.ID, DriverID: driverID, Status: domain.OfferStatusAccepted}
	f.offers.offers[offer.ID] = offer

	got, err := f.uc.Cancel(context.Background(), req.ID, driverID, "")
	require.NoError(t, err)
	assert.Equal(t, domain.StatusSearching, got.Status)
	assert.Nil(t, got.DriverID)

	// Driver's offer is closed so the dispatch loop won't offer it to him again
	assert.Equal(t, domain.OfferStatusRejected, f.offers.offers[offer.ID].Status)
	assert.Equal(t, domain.OfferReasonDriverCancelled, *f.offers.offers[offer.ID].RejectionReason)

	assert.Equal(t, []string{domain.EventDriverCancelled}, f.outbox.types())
	payload := f.outbox.events[0].Payload
	assert.Equal(t, domain.ActorDriver, payload["cancelled_by"])
	assert.Equal(t, true, payload["reassigning"])
	assert.Equal(t, req.PassengerID.String(), payload["passenger_id"])

	assert.Equal(t, []string{domain.WSDriverCancelled}, f.hub.types())
	assert.Equal(t, "SEARCHING", f.hub.last()["status"])
	assert.Equal(t, []uuid.UUID{req.ID}, f.redispatch, "dispatch must restart")
}

func TestDriverTrip_NoShowCancel(t *testing.T) {
	driverID := uuid.New()
	req := newRequest(domain.StatusDriverArrived, &driverID)
	f := newTripFixture(req)
	arrived := f.now.Add(-2 * time.Minute)
	f.requests.reqs[req.ID].ArrivedAt = &arrived
	ctx := context.Background()

	// Too early: 2 of 5 minutes waited
	_, err := f.uc.Cancel(ctx, req.ID, driverID, "PASSENGER_NO_SHOW")
	assertAppError(t, err, domain.ErrNoShowWaitNotMet)
	assert.Empty(t, f.outbox.events)

	// After the wait window
	f.now = f.now.Add(4 * time.Minute)
	got, err := f.uc.Cancel(ctx, req.ID, driverID, "PASSENGER_NO_SHOW")
	require.NoError(t, err)
	assert.Equal(t, domain.StatusCancelled, got.Status)
	assert.Equal(t, "3.70", got.CancellationFee.StringFixed(2))
	assert.Equal(t, domain.ActorDriver, *got.CancelledBy)
	assert.Equal(t, "PASSENGER_NO_SHOW", *got.CancelReason)

	assert.Equal(t, []string{domain.EventCancelled}, f.outbox.types())
	payload := f.outbox.events[0].Payload
	assert.Equal(t, true, payload["no_show"])
	assert.Equal(t, "3.70", payload["cancellation_fee"])
	assert.Equal(t, string(domain.StatusDriverArrived), payload["previous_status"])
	assert.Empty(t, f.redispatch)
}

func TestDriverTrip_CannotCancelOnTrip(t *testing.T) {
	driverID := uuid.New()
	req := newRequest(domain.StatusOnTrip, &driverID)
	f := newTripFixture(req)
	_, err := f.uc.Cancel(context.Background(), req.ID, driverID, "")
	assertAppError(t, err, domain.ErrCancellationNotAllowed)
}

func TestDriverTrip_Get_Access(t *testing.T) {
	driverID := uuid.New()
	req := newRequest(domain.StatusAssigned, &driverID)
	f := newTripFixture(req)
	ctx := context.Background()

	got, err := f.uc.Get(ctx, req.ID, driverID)
	require.NoError(t, err)
	assert.Equal(t, req.ID, got.ID)

	stranger := uuid.New()
	_, err = f.uc.Get(ctx, req.ID, stranger)
	assertAppError(t, err, domain.ErrForbidden)

	// A driver holding a pending offer may preview the trip
	f.offers.offers[uuid.New()] = &domain.DispatchOffer{RequestID: req.ID, DriverID: stranger, Status: domain.OfferStatusPending}
	_, err = f.uc.Get(ctx, req.ID, stranger)
	require.NoError(t, err)
}

type fakeVouchers struct{ discount decimal.Decimal }

func (f fakeVouchers) Redeem(_ context.Context, _, _ uuid.UUID, _ decimal.Decimal) (decimal.Decimal, error) {
	return f.discount, nil
}

func TestWithTripVouchersSetsClient(t *testing.T) {
	uc := WithTripVouchers(&driverTripUseCase{}, fakeVouchers{discount: decimal.NewFromInt(2)})
	impl := uc.(*driverTripUseCase)
	if impl.vouchers == nil {
		t.Fatal("voucher client not set")
	}
	d, _ := impl.vouchers.Redeem(context.Background(), uuid.New(), uuid.New(), decimal.NewFromInt(5))
	if !d.Equal(decimal.NewFromInt(2)) {
		t.Fatalf("discount = %s", d)
	}
}

func TestArrive_PickupWaitComesFromTheAdminParameter(t *testing.T) {
	driverID := uuid.New()
	req := newRequest(domain.StatusAssigned, &driverID)
	f := newTripFixture(req)
	f.uc.setSettings(client.FixedSettings{Wait: 7 * time.Minute})
	ctx := context.Background()

	_, err := f.uc.Arrive(ctx, req.ID, driverID)
	require.NoError(t, err)
	arrived := f.outbox.events[0].Payload
	assert.Equal(t, 7, arrived["wait_minutes"], "passenger push: the driver waits N min")
	assert.Equal(t, 420, arrived["wait_seconds"])

	// The no-show cancel follows the same wait.
	f.now = f.now.Add(6 * time.Minute)
	_, err = f.uc.Cancel(ctx, req.ID, driverID, "NO_SHOW")
	assertAppError(t, err, domain.ErrNoShowWaitNotMet)
	f.now = f.now.Add(2 * time.Minute)
	_, err = f.uc.Cancel(ctx, req.ID, driverID, "NO_SHOW")
	require.NoError(t, err)
}
