package usecase

import (
	"context"

	"github.com/google/uuid"
	"github.com/ruky-app/matching-service/internal/domain"
	"github.com/ruky-app/matching-service/internal/repository"
)

type GetAuditUseCase struct {
	auditRepo repository.AuditLogRepository
}

func NewGetAuditUseCase(auditRepo repository.AuditLogRepository) *GetAuditUseCase {
	return &GetAuditUseCase{auditRepo: auditRepo}
}

func (uc *GetAuditUseCase) Execute(ctx context.Context, bookingID uuid.UUID) ([]*domain.MatchingAuditLog, error) {
	return uc.auditRepo.FindByBookingID(ctx, bookingID)
}
