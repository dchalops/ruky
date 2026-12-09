package usecase

import (
	"context"
	"testing"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"go.uber.org/zap"

	"github.com/ruky-app/booking-service/internal/domain"
	"github.com/ruky-app/booking-service/internal/repository"
)

// fakeBookingRepo implements only the read methods used by these use cases;
// any other call panics through the nil embedded interface.
type fakeBookingRepo struct {
	repository.BookingRepository
	view       *domain.BookingView
	lastFilter repository.BookingFilter
	lastOffset int
	lastLimit  int
}

func (f *fakeBookingRepo) FindViewByID(_ context.Context, _ uuid.UUID) (*domain.BookingView, error) {
	return f.view, nil
}

func (f *fakeBookingRepo) List(_ context.Context, filter repository.BookingFilter, offset, limit int) ([]*domain.BookingView, int, error) {
	f.lastFilter, f.lastOffset, f.lastLimit = filter, offset, limit
	return []*domain.BookingView{}, 45, nil
}

type fakeOutboxRepo struct {
	repository.OutboxRepository
	events []*domain.OutboxEvent
}

func (f *fakeOutboxRepo) Insert(_ context.Context, _ pgx.Tx, evt *domain.OutboxEvent) error {
	f.events = append(f.events, evt)
	return nil
}

type fakeTx struct{ pgx.Tx }

func (fakeTx) Commit(context.Context) error   { return nil }
func (fakeTx) Rollback(context.Context) error { return nil }

type fakeTxManager struct{}

func (fakeTxManager) Begin(context.Context) (pgx.Tx, error) { return fakeTx{}, nil }

func newView(passenger uuid.UUID, driver *uuid.UUID) *domain.BookingView {
	return &domain.BookingView{
		Booking:  domain.Booking{ID: uuid.New(), UserID: passenger, TripInstanceID: uuid.New(), Status: domain.BookingAssigned},
		RouteID:  uuid.New(),
		DriverID: driver,
	}
}

func TestQueryBookings_Get_Authorization(t *testing.T) {
	passenger, driver, stranger := uuid.New(), uuid.New(), uuid.New()
	repo := &fakeBookingRepo{view: newView(passenger, &driver)}
	uc := NewQueryBookingsUseCase(zap.NewNop(), repo)
	ctx := context.Background()

	cases := []struct {
		name    string
		actor   uuid.UUID
		role    string
		wantErr error
	}{
		{"passenger owner", passenger, "CLIENT", nil},
		{"assigned driver", driver, "DRIVER", nil},
		{"support staff", stranger, "SUPPORT", nil},
		{"admin staff", stranger, "ADMIN", nil},
		{"other client gets not found", stranger, "CLIENT", domain.ErrBookingNotFound},
		{"other driver gets not found", stranger, "DRIVER", domain.ErrBookingNotFound},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			v, err := uc.Get(ctx, repo.view.ID, tc.actor, tc.role)
			if tc.wantErr != nil {
				assert.ErrorIs(t, err, tc.wantErr)
				assert.Nil(t, v)
				return
			}
			require.NoError(t, err)
			assert.Equal(t, repo.view.ID, v.ID)
		})
	}
}

func TestQueryBookings_Get_NotFound(t *testing.T) {
	uc := NewQueryBookingsUseCase(zap.NewNop(), &fakeBookingRepo{})
	_, err := uc.Get(context.Background(), uuid.New(), uuid.New(), "ADMIN")
	assert.ErrorIs(t, err, domain.ErrBookingNotFound)
}

func TestQueryBookings_List_ScopesNonStaffToOwnBookings(t *testing.T) {
	repo := &fakeBookingRepo{}
	uc := NewQueryBookingsUseCase(zap.NewNop(), repo)
	actor, other := uuid.New(), uuid.New()

	// A client trying to filter by another user's ID only sees their own.
	_, err := uc.List(context.Background(), ListBookingsInput{
		ActorID: actor, Role: "CLIENT",
		Filter: repository.BookingFilter{UserID: &other},
	})
	require.NoError(t, err)
	require.NotNil(t, repo.lastFilter.UserID)
	assert.Equal(t, actor, *repo.lastFilter.UserID)
}

func TestQueryBookings_List_StaffSeesAllOrFiltered(t *testing.T) {
	repo := &fakeBookingRepo{}
	uc := NewQueryBookingsUseCase(zap.NewNop(), repo)
	admin, client := uuid.New(), uuid.New()

	_, err := uc.List(context.Background(), ListBookingsInput{ActorID: admin, Role: "ADMIN"})
	require.NoError(t, err)
	assert.Nil(t, repo.lastFilter.UserID, "staff without filter lists every booking")

	_, err = uc.List(context.Background(), ListBookingsInput{
		ActorID: admin, Role: "SUPER_ADMIN",
		Filter: repository.BookingFilter{UserID: &client},
	})
	require.NoError(t, err)
	assert.Equal(t, client, *repo.lastFilter.UserID)

	_, err = uc.List(context.Background(), ListBookingsInput{ActorID: admin, Role: "ADMIN", OnlyMine: true})
	require.NoError(t, err)
	assert.Equal(t, admin, *repo.lastFilter.UserID, "/bookings/me always scopes to the caller")
}

func TestQueryBookings_List_Pagination(t *testing.T) {
	repo := &fakeBookingRepo{}
	uc := NewQueryBookingsUseCase(zap.NewNop(), repo)

	res, err := uc.List(context.Background(), ListBookingsInput{ActorID: uuid.New(), Role: "ADMIN", Page: 3, Limit: 20})
	require.NoError(t, err)
	assert.Equal(t, 40, repo.lastOffset)
	assert.Equal(t, 20, repo.lastLimit)
	assert.Equal(t, 45, res.Total)
	assert.Equal(t, 3, res.TotalPages)

	_, err = uc.List(context.Background(), ListBookingsInput{ActorID: uuid.New(), Role: "ADMIN", Page: 0, Limit: 1000})
	require.NoError(t, err)
	assert.Equal(t, 0, repo.lastOffset, "page < 1 defaults to 1")
	assert.Equal(t, 100, repo.lastLimit, "limit is capped at 100")
}

func TestTriggerSOS(t *testing.T) {
	passenger, driver, stranger := uuid.New(), uuid.New(), uuid.New()
	lat, lng := -0.180653, -78.467834

	t.Run("passenger publishes event with location", func(t *testing.T) {
		repo := &fakeBookingRepo{view: newView(passenger, &driver)}
		outbox := &fakeOutboxRepo{}
		uc := NewTriggerSOSUseCase(zap.NewNop(), repo, outbox, fakeTxManager{})

		res, err := uc.Execute(context.Background(), TriggerSOSInput{
			BookingID: repo.view.ID, ActorID: passenger, ActorRole: "CLIENT", Lat: &lat, Lng: &lng,
		})
		require.NoError(t, err)
		assert.Equal(t, repo.view.ID, res.BookingID)
		require.Len(t, outbox.events, 1)
		evt := outbox.events[0]
		assert.Equal(t, "booking.sos_triggered", evt.EventType)
		assert.Equal(t, "PASSENGER", evt.Payload["triggered_by"])
		assert.Equal(t, "-0.180653", evt.Payload["lat"])
		assert.Equal(t, driver.String(), evt.Payload["driver_id"])
		assert.Equal(t, res.SosID.String(), evt.Payload["sos_id"])
	})

	t.Run("assigned driver can trigger", func(t *testing.T) {
		repo := &fakeBookingRepo{view: newView(passenger, &driver)}
		outbox := &fakeOutboxRepo{}
		uc := NewTriggerSOSUseCase(zap.NewNop(), repo, outbox, fakeTxManager{})

		_, err := uc.Execute(context.Background(), TriggerSOSInput{BookingID: repo.view.ID, ActorID: driver, ActorRole: "DRIVER"})
		require.NoError(t, err)
		require.Len(t, outbox.events, 1)
		assert.Equal(t, "DRIVER", outbox.events[0].Payload["triggered_by"])
		assert.Equal(t, "", outbox.events[0].Payload["lat"])
	})

	t.Run("unrelated user gets not found and nothing is published", func(t *testing.T) {
		repo := &fakeBookingRepo{view: newView(passenger, &driver)}
		outbox := &fakeOutboxRepo{}
		uc := NewTriggerSOSUseCase(zap.NewNop(), repo, outbox, fakeTxManager{})

		_, err := uc.Execute(context.Background(), TriggerSOSInput{BookingID: repo.view.ID, ActorID: stranger, ActorRole: "ADMIN"})
		assert.ErrorIs(t, err, domain.ErrBookingNotFound)
		assert.Empty(t, outbox.events)
	})
}

func TestQueryBookings_List_DriverFilterIsStaffOnly(t *testing.T) {
	repo := &fakeBookingRepo{}
	uc := NewQueryBookingsUseCase(zap.NewNop(), repo)
	driver := uuid.New()

	for _, role := range []string{"ADMIN", "SUPER_ADMIN", "SUPPORT"} {
		_, err := uc.List(context.Background(), ListBookingsInput{
			ActorID: uuid.New(), Role: role,
			Filter: repository.BookingFilter{DriverID: &driver},
		})
		require.NoError(t, err)
		require.NotNil(t, repo.lastFilter.DriverID, role)
		assert.Equal(t, driver, *repo.lastFilter.DriverID, role)
		assert.Nil(t, repo.lastFilter.UserID, "staff driver filter does not scope to the caller")
	}

	for _, role := range []string{"CLIENT", "DRIVER"} {
		actor := uuid.New()
		_, err := uc.List(context.Background(), ListBookingsInput{
			ActorID: actor, Role: role,
			Filter: repository.BookingFilter{DriverID: &driver},
		})
		require.NoError(t, err)
		assert.Nil(t, repo.lastFilter.DriverID, "%s: driverId ignored", role)
		assert.Equal(t, actor, *repo.lastFilter.UserID, "%s: still scoped to own bookings", role)
	}
}

func TestQueryBookings_List_VehicleFilterIsStaffOnly(t *testing.T) {
	repo := &fakeBookingRepo{}
	uc := NewQueryBookingsUseCase(zap.NewNop(), repo)
	vehicle := uuid.New()

	for _, role := range []string{"ADMIN", "SUPER_ADMIN", "SUPPORT"} {
		_, err := uc.List(context.Background(), ListBookingsInput{
			ActorID: uuid.New(), Role: role,
			Filter: repository.BookingFilter{VehicleID: &vehicle},
		})
		require.NoError(t, err)
		require.NotNil(t, repo.lastFilter.VehicleID, role)
		assert.Equal(t, vehicle, *repo.lastFilter.VehicleID, role)
		assert.Nil(t, repo.lastFilter.UserID, "staff vehicle filter does not scope to the caller")
	}

	for _, role := range []string{"CLIENT", "DRIVER"} {
		actor := uuid.New()
		_, err := uc.List(context.Background(), ListBookingsInput{
			ActorID: actor, Role: role,
			Filter: repository.BookingFilter{VehicleID: &vehicle},
		})
		require.NoError(t, err)
		assert.Nil(t, repo.lastFilter.VehicleID, "%s: vehicleId ignored", role)
		assert.Equal(t, actor, *repo.lastFilter.UserID, "%s: still scoped to own bookings", role)
	}
}
