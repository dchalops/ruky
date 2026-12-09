package usecase

import (
	"context"
	"fmt"

	"github.com/google/uuid"
	"github.com/ruky-app/matching-service/internal/domain"
	"github.com/ruky-app/matching-service/internal/repository"
	"go.uber.org/zap"
)

type ReassignInput struct {
	AssignmentID uuid.UUID `json:"assignmentId"`
	NewTripID    uuid.UUID `json:"newTripId"`
	AdminID      uuid.UUID `json:"adminId"`
	Reason       string    `json:"reason"`
	Seats        int       `json:"seats"`
}

type ReassignUseCase struct {
	log        *zap.Logger
	assignRepo repository.AssignmentRepository
	auditRepo  repository.AuditLogRepository
	tripRepo   repository.TripInstanceRepository
	outboxRepo repository.OutboxRepository
	txMgr      repository.TxManager
}

func NewReassignUseCase(
	log *zap.Logger,
	assignRepo repository.AssignmentRepository,
	auditRepo repository.AuditLogRepository,
	tripRepo repository.TripInstanceRepository,
	outboxRepo repository.OutboxRepository,
	txMgr repository.TxManager,
) *ReassignUseCase {
	return &ReassignUseCase{
		log: log, assignRepo: assignRepo, auditRepo: auditRepo,
		tripRepo: tripRepo, outboxRepo: outboxRepo, txMgr: txMgr,
	}
}

func (uc *ReassignUseCase) Execute(ctx context.Context, in ReassignInput) error {
	assignment, err := uc.assignRepo.FindByBookingID(ctx, in.AssignmentID)
	if assignment == nil {
		return domain.ErrAssignmentNotFound
	}

	newTrip, err := uc.tripRepo.FindByID(ctx, in.NewTripID)
	if err != nil || newTrip == nil {
		return domain.ErrTripNotFound
	}

	if newTrip.AvailableSeats() < in.Seats {
		return domain.ErrCapacityFull
	}

	oldTripID := assignment.TripInstanceID

	tx, err := uc.txMgr.Begin(ctx)
	if err != nil {
		return fmt.Errorf("begin tx: %w", err)
	}
	defer tx.Rollback(ctx)

	// Decrement old trip
	if err := uc.tripRepo.DecrementPassengers(ctx, tx, oldTripID, in.Seats); err != nil {
		return fmt.Errorf("decrement old trip: %w", err)
	}

	// Increment new trip
	if err := uc.tripRepo.IncrementPassengers(ctx, tx, in.NewTripID, in.Seats); err != nil {
		return fmt.Errorf("increment new trip: %w", err)
	}

	// Update assignment
	if err := uc.assignRepo.UpdateForReassign(ctx, tx, assignment.ID, in.NewTripID, in.AdminID); err != nil {
		return fmt.Errorf("update assignment: %w", err)
	}

	// Audit log
	reason := in.Reason
	_ = uc.auditRepo.Insert(ctx, tx, &domain.MatchingAuditLog{
		ID:        uuid.New(),
		BookingID: assignment.BookingID,
		Action:    domain.AuditReassigned,
		FromTrip:  &oldTripID,
		ToTrip:    &in.NewTripID,
		ActorID:   in.AdminID,
		Reason:    &reason,
	})

	// Outbox: match.reassigned
	_ = uc.outboxRepo.Insert(ctx, tx, &domain.OutboxEvent{
		AggregateType: "assignment",
		AggregateID:   assignment.ID,
		EventType:     "match.reassigned",
		Payload: map[string]interface{}{
			"assignmentId": assignment.ID.String(),
			"bookingId":    assignment.BookingID.String(),
			"fromTripId":   oldTripID.String(),
			"toTripId":     in.NewTripID.String(),
			"adminId":      in.AdminID.String(),
			"reason":       in.Reason,
		},
		Status: domain.OutboxPending,
	})

	return tx.Commit(ctx)
}
