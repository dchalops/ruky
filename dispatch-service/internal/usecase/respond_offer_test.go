package usecase

import (
	"context"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/ruky-ec/dispatch-service/internal/domain"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"go.uber.org/zap"
)

type offerFixture struct {
	uc       RespondOfferUseCase
	requests *fakeRequestRepo
	offers   *fakeOfferRepo
	outbox   *fakeOutboxRepo
	hub      *fakeHub
	logs     *fakeStateLogRepo
}

func newOfferFixture(reqs ...*domain.DispatchRequest) *offerFixture {
	f := &offerFixture{
		requests: newFakeRequestRepo(reqs...),
		offers:   newFakeOfferRepo(),
		outbox:   &fakeOutboxRepo{},
		hub:      &fakeHub{},
		logs:     &fakeStateLogRepo{},
	}
	f.uc = NewRespondOfferUseCase(zap.NewNop(), f.requests, f.offers, f.logs, f.outbox, fakeTxMgr{}, f.hub)
	return f
}

func (f *offerFixture) addOffer(requestID, driverID uuid.UUID) *domain.DispatchOffer {
	o := &domain.DispatchOffer{
		ID:               uuid.New(),
		RequestID:        requestID,
		DriverID:         driverID,
		Status:           domain.OfferStatusPending,
		PickupETASeconds: 240,
		ExpiresAt:        time.Now().Add(20 * time.Second),
	}
	f.offers.offers[o.ID] = o
	return o
}

func TestRespondOffer_AcceptAssignsDriverAtomically(t *testing.T) {
	req := newRequest(domain.StatusSearching, nil)
	f := newOfferFixture(req)
	driverID := uuid.New()
	offer := f.addOffer(req.ID, driverID)

	require.NoError(t, f.uc.Execute(context.Background(), offer.ID, driverID, true))

	got := f.requests.get(req.ID)
	assert.Equal(t, domain.StatusAssigned, got.Status)
	require.NotNil(t, got.DriverID)
	assert.Equal(t, driverID, *got.DriverID)
	assert.NotNil(t, got.AssignedAt)
	assert.Equal(t, domain.OfferStatusAccepted, f.offers.offers[offer.ID].Status)

	assert.Equal(t, []string{domain.EventDriverAssigned}, f.outbox.types())
	payload := f.outbox.events[0].Payload
	assert.Equal(t, req.PassengerID.String(), payload["passenger_id"])
	assert.Equal(t, driverID.String(), payload["driver_id"])
	assert.Equal(t, 240, payload["pickup_eta_seconds"])
	assert.Equal(t, 4, payload["eta_minutes"])

	assert.Equal(t, []string{domain.WSDriverAccepted}, f.hub.types())
	assert.Equal(t, "ASSIGNED", f.hub.last()["status"])

	// Retrying the same accept is a no-op
	require.NoError(t, f.uc.Execute(context.Background(), offer.ID, driverID, true))
	assert.Len(t, f.outbox.events, 1)
}

func TestRespondOffer_AcceptAfterPassengerCancelled(t *testing.T) {
	req := newRequest(domain.StatusCancelled, nil)
	f := newOfferFixture(req)
	driverID := uuid.New()
	offer := f.addOffer(req.ID, driverID)

	err := f.uc.Execute(context.Background(), offer.ID, driverID, true)
	assertAppError(t, err, domain.ErrRequestNotAvailable)
	assert.Equal(t, domain.OfferStatusExpired, f.offers.offers[offer.ID].Status)
	assert.Empty(t, f.outbox.events)
	assert.Equal(t, domain.StatusCancelled, f.requests.get(req.ID).Status)
}

func TestRespondOffer_Reject(t *testing.T) {
	req := newRequest(domain.StatusSearching, nil)
	f := newOfferFixture(req)
	driverID := uuid.New()
	offer := f.addOffer(req.ID, driverID)

	require.NoError(t, f.uc.Execute(context.Background(), offer.ID, driverID, false))
	assert.Equal(t, domain.OfferStatusRejected, f.offers.offers[offer.ID].Status)
	assert.Equal(t, domain.StatusSearching, f.requests.get(req.ID).Status)
	assert.Empty(t, f.outbox.events)
}

func TestRespondOffer_WrongDriverAndExpired(t *testing.T) {
	req := newRequest(domain.StatusSearching, nil)
	f := newOfferFixture(req)
	driverID := uuid.New()
	offer := f.addOffer(req.ID, driverID)

	err := f.uc.Execute(context.Background(), offer.ID, uuid.New(), true)
	assertAppError(t, err, domain.ErrForbidden)

	f.offers.offers[offer.ID].ExpiresAt = time.Now().Add(-time.Second)
	err = f.uc.Execute(context.Background(), offer.ID, driverID, true)
	assertAppError(t, err, domain.ErrOfferExpired)
	assert.Equal(t, domain.StatusSearching, f.requests.get(req.ID).Status)
}

func TestRespondOffer_DriverBusy(t *testing.T) {
	driverID := uuid.New()
	busy := newRequest(domain.StatusOnTrip, &driverID)
	req := newRequest(domain.StatusSearching, nil)
	f := newOfferFixture(busy, req)
	offer := f.addOffer(req.ID, driverID)

	err := f.uc.Execute(context.Background(), offer.ID, driverID, true)
	assertAppError(t, err, domain.ErrDriverBusy)
	assert.Equal(t, domain.StatusSearching, f.requests.get(req.ID).Status)
}

func TestGetRequest_Access(t *testing.T) {
	driverID := uuid.New()
	req := newRequest(domain.StatusAssigned, &driverID)
	requests := newFakeRequestRepo(req)
	offers := newFakeOfferRepo()
	uc := NewGetRequestUseCase(zap.NewNop(), requests, offers)
	ctx := context.Background()

	_, err := uc.Execute(ctx, req.ID, req.PassengerID, "CLIENT")
	require.NoError(t, err)
	_, err = uc.Execute(ctx, req.ID, driverID, "DRIVER")
	require.NoError(t, err)
	_, err = uc.Execute(ctx, req.ID, uuid.New(), "SUPPORT")
	require.NoError(t, err)

	_, err = uc.Execute(ctx, req.ID, uuid.New(), "CLIENT")
	assertAppError(t, err, domain.ErrForbidden)

	expiredDriver := uuid.New()
	offers.offers[uuid.New()] = &domain.DispatchOffer{RequestID: req.ID, DriverID: expiredDriver, Status: domain.OfferStatusExpired}
	_, err = uc.Execute(ctx, req.ID, expiredDriver, "DRIVER")
	assertAppError(t, err, domain.ErrForbidden)
}

func TestCancelRequest_PassengerCancelsAssigned(t *testing.T) {
	driverID := uuid.New()
	req := newRequest(domain.StatusAssigned, &driverID)
	requests := newFakeRequestRepo(req)
	outbox := &fakeOutboxRepo{}
	hub := &fakeHub{}
	uc := NewCancelRequestUseCase(testConfig(), zap.NewNop(), requests, newFakeOfferRepo(), &fakeStateLogRepo{}, outbox, fakeTxMgr{}, hub)

	_, err := uc.Execute(context.Background(), req.ID, uuid.New(), "")
	assertAppError(t, err, domain.ErrForbidden)

	res, err := uc.Execute(context.Background(), req.ID, req.PassengerID, "")
	require.NoError(t, err)
	assert.Equal(t, "CANCELLED", res.Status)
	assert.Equal(t, 2.22, res.CancellationFee) // 30% of 7.40
	assert.Equal(t, "user_requested", res.Reason)

	got := requests.get(req.ID)
	assert.Equal(t, domain.ActorClient, *got.CancelledBy)
	assert.Equal(t, "2.22", got.CancellationFee.StringFixed(2))

	payload := outbox.events[0].Payload
	assert.Equal(t, domain.EventCancelled, outbox.events[0].EventType)
	assert.Equal(t, driverID.String(), payload["driver_id"], "driver must be notified")
	assert.Equal(t, domain.ActorClient, payload["cancelled_by"])
	assert.Equal(t, "2.22", payload["cancellation_fee"])
	assert.Equal(t, []string{domain.WSCancelled}, hub.types())

	// Cannot cancel twice
	_, err = uc.Execute(context.Background(), req.ID, req.PassengerID, "")
	assertAppError(t, err, domain.ErrInvalidStatus)
}
