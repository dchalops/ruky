package usecase

import (
	"context"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/ruky-ec/dispatch-service/internal/domain"
	"github.com/ruky-ec/dispatch-service/internal/repository"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"go.uber.org/zap"
)

type fakeAdminRepo struct {
	lastFilter repository.RequestListFilter
	lastSince  time.Time
}

func (r *fakeAdminRepo) ListRequests(_ context.Context, f repository.RequestListFilter) ([]*domain.DispatchRequest, int, error) {
	r.lastFilter = f
	return []*domain.DispatchRequest{newRequest(domain.StatusAssigned, nil)}, 41, nil
}

func (r *fakeAdminRepo) Metrics(_ context.Context, since time.Time) (*domain.DispatchMetrics, error) {
	r.lastSince = since
	return &domain.DispatchMetrics{ActiveTrips: 3, Since: since}, nil
}

func TestParseStatusFilter(t *testing.T) {
	got, err := ParseStatusFilter(" assigned,ON_TRIP,,ASSIGNED ")
	require.NoError(t, err)
	assert.Equal(t, []domain.DispatchRequestStatus{domain.StatusAssigned, domain.StatusOnTrip}, got)

	got, err = ParseStatusFilter("")
	require.NoError(t, err)
	assert.Empty(t, got)

	_, err = ParseStatusFilter("ASSIGNED,BOGUS")
	appErr, ok := domain.IsAppError(err)
	require.True(t, ok)
	assert.Equal(t, 400, appErr.Status)
	assert.Equal(t, "INVALID_STATUS_FILTER", appErr.Type)
}

func TestAdminListRequests_PaginationClamp(t *testing.T) {
	repo := &fakeAdminRepo{}
	uc := NewAdminUseCase(zap.NewNop(), repo, newFakeRequestRepo())

	page, err := uc.ListRequests(context.Background(), 3, 500, "CANCELLED,COMPLETED")
	require.NoError(t, err)
	assert.Equal(t, 3, page.Page)
	assert.Equal(t, 100, page.Limit, "limit capped at 100")
	assert.Equal(t, 41, page.Total)
	assert.Equal(t, 200, repo.lastFilter.Offset)
	assert.Equal(t, []domain.DispatchRequestStatus{domain.StatusCancelled, domain.StatusCompleted}, repo.lastFilter.Statuses)

	page, err = uc.ListRequests(context.Background(), 0, 0, "")
	require.NoError(t, err)
	assert.Equal(t, 1, page.Page)
	assert.Equal(t, 20, page.Limit)
	assert.Equal(t, 0, repo.lastFilter.Offset)
}

func TestAdminMetrics_Uses24hWindow(t *testing.T) {
	repo := &fakeAdminRepo{}
	uc := NewAdminUseCase(zap.NewNop(), repo, newFakeRequestRepo()).(*adminUseCase)
	now := time.Date(2026, 11, 17, 12, 0, 0, 0, time.UTC)
	uc.now = func() time.Time { return now }

	m, err := uc.Metrics(context.Background())
	require.NoError(t, err)
	assert.Equal(t, 3, m.ActiveTrips)
	assert.Equal(t, now.Add(-24*time.Hour), repo.lastSince)
}

func TestAdminGetRequest(t *testing.T) {
	req := newRequest(domain.StatusCompleted, nil)
	uc := NewAdminUseCase(zap.NewNop(), &fakeAdminRepo{}, newFakeRequestRepo(req))

	got, err := uc.GetRequest(context.Background(), req.ID)
	require.NoError(t, err)
	assert.Equal(t, req.ID, got.ID)

	_, err = uc.GetRequest(context.Background(), uuid.New())
	assertAppError(t, err, domain.ErrRequestNotFound)
}

func TestGetRequest_ServiceRoleCanRead(t *testing.T) {
	req := newRequest(domain.StatusAssigned, nil)
	uc := NewGetRequestUseCase(zap.NewNop(), newFakeRequestRepo(req), newFakeOfferRepo())
	_, err := uc.Execute(context.Background(), req.ID, uuid.Nil, "SERVICE")
	require.NoError(t, err)
}
