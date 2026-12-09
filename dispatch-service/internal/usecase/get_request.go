package usecase

import (
	"context"

	"github.com/google/uuid"
	"github.com/ruky-ec/dispatch-service/internal/domain"
	"github.com/ruky-ec/dispatch-service/internal/repository"
	"go.uber.org/zap"
)

type getRequestUseCase struct {
	log         *zap.Logger
	requestRepo repository.RequestRepository
	offerRepo   repository.OfferRepository
}

func NewGetRequestUseCase(
	log *zap.Logger,
	requestRepo repository.RequestRepository,
	offerRepo repository.OfferRepository,
) GetRequestUseCase {
	return &getRequestUseCase{
		log:         log,
		requestRepo: requestRepo,
		offerRepo:   offerRepo,
	}
}

func (uc *getRequestUseCase) Execute(ctx context.Context, requestID, userID uuid.UUID, role string) (*domain.DispatchRequest, error) {
	request, err := uc.requestRepo.GetByID(ctx, requestID)
	if err != nil {
		uc.log.Error("failed to get request", zap.Error(err))
		return nil, domain.ErrInternal
	}
	if request == nil {
		return nil, domain.ErrRequestNotFound
	}

	if !canViewRequest(ctx, uc.offerRepo, request, userID, role) {
		return nil, domain.ErrForbidden
	}

	return request, nil
}

// ListMine returns the caller's own requests as passenger (newest first),
// optionally filtered by a comma-separated status list (e.g. "SCHEDULED").
func (uc *getRequestUseCase) ListMine(ctx context.Context, userID uuid.UUID, page, limit int, statusCSV string) (*AdminRequestPage, error) {
	page, limit = clampPage(page, limit)
	statuses, err := ParseStatusFilter(statusCSV)
	if err != nil {
		return nil, err
	}
	items, total, err := uc.requestRepo.List(ctx, repository.RequestListFilter{
		PassengerID: &userID,
		Statuses:    statuses,
		Limit:       limit,
		Offset:      (page - 1) * limit,
	})
	if err != nil {
		uc.log.Error("failed to list passenger requests", zap.Error(err))
		return nil, domain.ErrInternal
	}
	return &AdminRequestPage{Items: items, Total: total, Page: page, Limit: limit}, nil
}
