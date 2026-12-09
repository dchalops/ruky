package usecase

import (
	"context"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/ruky-ec/dispatch-service/internal/domain"
	"github.com/ruky-ec/dispatch-service/internal/repository"
	"go.uber.org/zap"
)

const (
	adminDefaultLimit = 20
	adminMaxLimit     = 100
	metricsWindow     = 24 * time.Hour
)

// AdminRequestPage is one page of a request list (back-office or passenger).
type AdminRequestPage struct {
	Items []*domain.DispatchRequest
	Total int
	Page  int
	Limit int
}

// AdminUseCase serves back-office reads (roles ADMIN, SUPER_ADMIN, SUPPORT,
// SERVICE; enforced at the transport layer).
type AdminUseCase interface {
	Metrics(ctx context.Context) (*domain.DispatchMetrics, error)
	ListRequests(ctx context.Context, page, limit int, statusCSV string) (*AdminRequestPage, error)
	GetRequest(ctx context.Context, requestID uuid.UUID) (*domain.DispatchRequest, error)
}

type adminUseCase struct {
	log         *zap.Logger
	adminRepo   repository.AdminRepository
	requestRepo repository.RequestRepository
	now         func() time.Time
}

func NewAdminUseCase(log *zap.Logger, adminRepo repository.AdminRepository, requestRepo repository.RequestRepository) AdminUseCase {
	return &adminUseCase{log: log, adminRepo: adminRepo, requestRepo: requestRepo, now: time.Now}
}

var validStatuses = map[string]domain.DispatchRequestStatus{
	string(domain.StatusScheduled):     domain.StatusScheduled,
	string(domain.StatusSearching):     domain.StatusSearching,
	string(domain.StatusAssigned):      domain.StatusAssigned,
	string(domain.StatusDriverArrived): domain.StatusDriverArrived,
	string(domain.StatusOnTrip):        domain.StatusOnTrip,
	string(domain.StatusCompleted):     domain.StatusCompleted,
	string(domain.StatusCancelled):     domain.StatusCancelled,
}

// ParseStatusFilter parses a comma-separated status list ("ASSIGNED,ON_TRIP").
// Empty input means no filter.
func ParseStatusFilter(csv string) ([]domain.DispatchRequestStatus, error) {
	var out []domain.DispatchRequestStatus
	seen := map[domain.DispatchRequestStatus]bool{}
	for _, part := range strings.Split(csv, ",") {
		p := strings.ToUpper(strings.TrimSpace(part))
		if p == "" {
			continue
		}
		st, ok := validStatuses[p]
		if !ok {
			return nil, domain.NewAppError("INVALID_STATUS_FILTER", "Filtro de estado invalido", 400,
				"Estado desconocido: "+p+". Validos: SCHEDULED, SEARCHING, ASSIGNED, DRIVER_ARRIVED, ON_TRIP, COMPLETED, CANCELLED")
		}
		if !seen[st] {
			seen[st] = true
			out = append(out, st)
		}
	}
	return out, nil
}

func (uc *adminUseCase) Metrics(ctx context.Context) (*domain.DispatchMetrics, error) {
	m, err := uc.adminRepo.Metrics(ctx, uc.now().Add(-metricsWindow))
	if err != nil {
		uc.log.Error("failed to compute dispatch metrics", zap.Error(err))
		return nil, domain.ErrInternal
	}
	return m, nil
}

// clampPage normalizes page (>= 1) and limit (1..adminMaxLimit, default 20).
func clampPage(page, limit int) (int, int) {
	if page < 1 {
		page = 1
	}
	if limit < 1 {
		limit = adminDefaultLimit
	}
	if limit > adminMaxLimit {
		limit = adminMaxLimit
	}
	return page, limit
}

func (uc *adminUseCase) ListRequests(ctx context.Context, page, limit int, statusCSV string) (*AdminRequestPage, error) {
	page, limit = clampPage(page, limit)
	statuses, err := ParseStatusFilter(statusCSV)
	if err != nil {
		return nil, err
	}

	items, total, err := uc.adminRepo.ListRequests(ctx, repository.RequestListFilter{
		Statuses: statuses,
		Limit:    limit,
		Offset:   (page - 1) * limit,
	})
	if err != nil {
		uc.log.Error("failed to list dispatch requests", zap.Error(err))
		return nil, domain.ErrInternal
	}
	return &AdminRequestPage{Items: items, Total: total, Page: page, Limit: limit}, nil
}

func (uc *adminUseCase) GetRequest(ctx context.Context, requestID uuid.UUID) (*domain.DispatchRequest, error) {
	req, err := uc.requestRepo.GetByID(ctx, requestID)
	if err != nil {
		uc.log.Error("failed to get request", zap.Error(err))
		return nil, domain.ErrInternal
	}
	if req == nil {
		return nil, domain.ErrRequestNotFound
	}
	return req, nil
}
