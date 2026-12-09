package usecase

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/ruky-app/matching-service/internal/config"
	"github.com/ruky-app/matching-service/internal/domain"
	"github.com/ruky-app/matching-service/internal/repository"
	"github.com/ruky-app/matching-service/internal/repository/postgres"
	reporedis "github.com/ruky-app/matching-service/internal/repository/redis"
	"go.uber.org/zap"
)

type MatchInput struct {
	BookingID      uuid.UUID `json:"bookingId"`
	RouteID        uuid.UUID `json:"routeId"`
	ScheduleID     uuid.UUID `json:"scheduleId"`
	Date           time.Time `json:"date"`
	Seats          int       `json:"seats"`
	UserID         uuid.UUID `json:"userId"`
	IdempotencyKey string    `json:"idempotencyKey"`
}

type MatchUseCase struct {
	cfg           *config.Config
	log           *zap.Logger
	assignRepo    repository.AssignmentRepository
	attemptRepo   repository.AssignmentAttemptRepository
	auditRepo     repository.AuditLogRepository
	tripRepo      repository.TripInstanceRepository
	outboxRepo    repository.OutboxRepository
	idempotency   repository.IdempotencyRepository
	lockMgr       repository.LockManager
	txMgr         repository.TxManager
	catalogClient VehicleCatalog
	busy          BusyAssigneeLister
}

func NewMatchUseCase(
	cfg *config.Config,
	log *zap.Logger,
	assignRepo repository.AssignmentRepository,
	attemptRepo repository.AssignmentAttemptRepository,
	auditRepo repository.AuditLogRepository,
	tripRepo repository.TripInstanceRepository,
	outboxRepo repository.OutboxRepository,
	idempotency repository.IdempotencyRepository,
	lockMgr repository.LockManager,
	txMgr repository.TxManager,
	catalogClient VehicleCatalog,
	busy BusyAssigneeLister,
) *MatchUseCase {
	return &MatchUseCase{
		cfg: cfg, log: log,
		assignRepo: assignRepo, attemptRepo: attemptRepo,
		auditRepo: auditRepo, tripRepo: tripRepo,
		outboxRepo: outboxRepo, idempotency: idempotency,
		lockMgr: lockMgr, txMgr: txMgr,
		catalogClient: catalogClient,
		busy:          busy,
	}
}

func (uc *MatchUseCase) Execute(ctx context.Context, in MatchInput) (*domain.MatchResult, error) {
	startTime := time.Now()
	requestBody, _ := json.Marshal(in)
	requestHash := reporedis.HashRequestBody(requestBody)

	// PASO 1: Check idempotency
	cached, err := uc.idempotency.Get(ctx, in.IdempotencyKey)
	if err == nil && cached != nil {
		if cached.RequestHash == requestHash {
			if cached.Status == repository.IdempotencyProcessing {
				return nil, domain.ErrIdempotencyKeyInProgress
			}
			if cached.Status == repository.IdempotencyCompleted {
				var result domain.MatchResult
				_ = json.Unmarshal(cached.ResponseBody, &result)
				return &result, nil
			}
		} else {
			return nil, domain.ErrIdempotencyKeyConflict
		}
	}

	// PASO 2: Check if already assigned
	existing, _ := uc.assignRepo.FindByBookingID(ctx, in.BookingID)
	if existing != nil {
		return nil, domain.ErrBookingAlreadyAssigned
	}

	// PASO 3: Acquire distributed lock
	lockKey := fmt.Sprintf("trip:%s:%s:%s", in.RouteID, in.ScheduleID, in.Date.Format("2006-01-02"))
	lockToken, err := uc.lockMgr.Acquire(ctx, lockKey,
		uc.cfg.LockTTL, uc.cfg.LockMaxRetries, uc.cfg.LockBaseDelay, uc.cfg.LockMaxDelay)
	if err != nil {
		uc.recordAttempt(ctx, nil, in.BookingID, nil, domain.OutcomeLockTimeout, "lock timeout", startTime)
		return nil, domain.ErrLockTimeout
	}
	defer func() {
		if releaseErr := uc.lockMgr.Release(ctx, lockKey, lockToken); releaseErr != nil {
			uc.log.Warn("failed to release lock", zap.Error(releaseErr), zap.String("key", lockKey))
		}
	}()

	// Register idempotency
	if cached == nil || cached.Status == repository.IdempotencyFailed {
		if err := uc.idempotency.Create(ctx, in.IdempotencyKey, in.UserID, requestHash); err != nil {
			uc.log.Warn("idempotency create failed", zap.Error(err))
		}
	}

	// PASO 4-6: Find/create trip + assign
	maxTripAttempts := 2
	var result *domain.MatchResult
	var usecaseErr error

	for attempt := 0; attempt < maxTripAttempts; attempt++ {
		tx, err := uc.txMgr.Begin(ctx)
		if err != nil {
			return nil, fmt.Errorf("begin tx: %w", err)
		}

		result, usecaseErr = uc.tryAssign(ctx, tx, in, attempt, startTime)
		if usecaseErr == nil {
			if commitErr := tx.Commit(ctx); commitErr != nil {
				return nil, fmt.Errorf("commit: %w", commitErr)
			}
			break
		}

		_ = tx.Rollback(ctx)

		if appErr, ok := domain.IsAppError(usecaseErr); ok && appErr.Type == "CAPACITY_FULL" && attempt+1 < maxTripAttempts {
			uc.log.Info("trip full, attempting overflow", zap.Int("attempt", attempt+1))
			continue
		}
		break
	}

	if usecaseErr != nil {
		_ = uc.saveIdempotencyError(ctx, in.IdempotencyKey, usecaseErr)
		return nil, usecaseErr
	}

	// PASO 7: Save idempotency response
	resultJSON, _ := json.Marshal(result)
	_ = uc.idempotency.SetCompleted(ctx, in.IdempotencyKey, http.StatusCreated, resultJSON)

	return result, nil
}

func (uc *MatchUseCase) tryAssign(
	ctx context.Context, tx pgx.Tx,
	in MatchInput, attempt int, startTime time.Time,
) (*domain.MatchResult, error) {
	// Find existing trip for this schedule+date
	trip, err := uc.tripRepo.FindForUpdate(ctx, tx, in.ScheduleID, in.Date)
	if err != nil {
		if postgres.IsLockNotAvailable(err) {
			return nil, domain.ErrLockTimeout
		}
		return nil, fmt.Errorf("find trip for update: %w", err)
	}

	isNewTrip := false
	if trip == nil {
		trip, err = uc.createNewTripInstance(ctx, tx, in)
		if err != nil {
			return nil, err
		}
		isNewTrip = true
	}

	// Check capacity
	available := trip.AvailableSeats()
	if available < in.Seats {
		uc.recordAttempt(ctx, tx, in.BookingID, &trip.ID, domain.OutcomeCapacityFull, "capacity full", startTime)
		if attempt == 0 {
			return nil, domain.ErrCapacityFull
		}
		return nil, domain.ErrCapacityFull
	}

	// Get sequence
	count, _ := uc.assignRepo.CountByTripInstance(ctx, trip.ID)

	// Create assignment
	assignmentID := uuid.New()
	assignment := &domain.Assignment{
		ID:             assignmentID,
		BookingID:      in.BookingID,
		TripInstanceID: trip.ID,
		VehicleID:      trip.VehicleID,
		DriverID:       trip.DriverID,
		SequenceInTrip: count + 1,
		AssignedAt:     time.Now(),
	}
	if err := uc.assignRepo.Create(ctx, tx, assignment); err != nil {
		return nil, fmt.Errorf("create assignment: %w", err)
	}

	// Increment passengers
	if err := uc.tripRepo.IncrementPassengers(ctx, tx, trip.ID, in.Seats); err != nil {
		return nil, fmt.Errorf("increment passengers: %w", err)
	}

	// Record attempt SUCCESS
	durationMs := int(time.Since(startTime).Milliseconds())
	_ = uc.attemptRepo.Insert(ctx, tx, &domain.AssignmentAttempt{
		ID:             uuid.New(),
		BookingID:      in.BookingID,
		TripInstanceID: &trip.ID,
		Outcome:        domain.OutcomeSuccess,
		DurationMs:     &durationMs,
	})

	// Audit log ASSIGNED
	_ = uc.auditRepo.Insert(ctx, tx, &domain.MatchingAuditLog{
		ID:        uuid.New(),
		BookingID: in.BookingID,
		Action:    domain.AuditAssigned,
		ToTrip:    &trip.ID,
		ActorID:   in.UserID,
	})

	// Outbox: match.assigned
	_ = uc.outboxRepo.Insert(ctx, tx, &domain.OutboxEvent{
		AggregateType: "assignment",
		AggregateID:   assignmentID,
		EventType:     "match.assigned",
		Payload: map[string]interface{}{
			"assignmentId":   assignmentID.String(),
			"bookingId":      in.BookingID.String(),
			"tripInstanceId": trip.ID.String(),
			"vehicleId":      uuidPtrStr(trip.VehicleID),
			"driverId":       uuidPtrStr(trip.DriverID),
			"seats":          in.Seats,
			"isNewTrip":      isNewTrip,
		},
		Status: domain.OutboxPending,
	})

	return &domain.MatchResult{
		AssignmentID:   assignmentID,
		BookingID:      in.BookingID,
		TripInstanceID: trip.ID,
		VehicleID:      trip.VehicleID,
		DriverID:       trip.DriverID,
		Capacity:       trip.Capacity,
		PassengerCount: trip.PassengersCount + in.Seats,
		IsNewTrip:      isNewTrip,
	}, nil
}

func (uc *MatchUseCase) createNewTripInstance(
	ctx context.Context, tx pgx.Tx, in MatchInput,
) (*domain.TripInstance, error) {
	catalogCtx, cancel := context.WithTimeout(ctx, 3*time.Second)
	defer cancel()

	sel, err := selectVehicle(catalogCtx, uc.log, uc.catalogClient, uc.busy, vehicleRequest{
		RouteID:    in.RouteID,
		ScheduleID: in.ScheduleID,
		Date:       in.Date,
		Seats:      in.Seats,
	})
	if err != nil {
		if appErr, ok := domain.IsAppError(err); ok && appErr.Type == domain.ErrScheduleNotFound.Type {
			return nil, err
		}
		uc.log.Warn("no vehicle available", zap.Error(err))
		// Outbox: match.no_capacity
		_ = uc.outboxRepo.Insert(ctx, tx, &domain.OutboxEvent{
			AggregateType: "assignment",
			AggregateID:   in.BookingID,
			EventType:     "match.no_capacity",
			Payload: map[string]interface{}{
				"bookingId":  in.BookingID.String(),
				"routeId":    in.RouteID.String(),
				"scheduleId": in.ScheduleID.String(),
				"date":       in.Date.Format("2006-01-02"),
			},
			Status: domain.OutboxPending,
		})
		return nil, domain.ErrNoVehiclesAvailable
	}
	vehicle := sel.Vehicle
	departureTime := sel.DepartureTime

	tripID := uuid.New()
	trip := &domain.TripInstance{
		ID:              tripID,
		RouteID:         in.RouteID,
		ScheduleID:      in.ScheduleID,
		VehicleID:       &vehicle.VehicleID,
		DriverID:        &vehicle.DriverID,
		DepartureDate:   in.Date,
		DepartureTime:   departureTime,
		Status:          domain.TripOpen,
		PassengersCount: 0,
		Capacity:        vehicle.Capacity,
	}

	if err := uc.tripRepo.Create(ctx, tx, trip); err != nil {
		return nil, fmt.Errorf("create trip instance: %w", err)
	}

	// Outbox: trip.new_instance_created
	_ = uc.outboxRepo.Insert(ctx, tx, &domain.OutboxEvent{
		AggregateType: "trip_instance",
		AggregateID:   tripID,
		EventType:     "trip.new_instance_created",
		Payload: map[string]interface{}{
			"tripInstanceId": tripID.String(),
			"routeId":        in.RouteID.String(),
			"scheduleId":     in.ScheduleID.String(),
			"date":           in.Date.Format("2006-01-02"),
			"vehicleId":      vehicle.VehicleID.String(),
			"driverId":       vehicle.DriverID.String(),
			"capacity":       vehicle.Capacity,
		},
		Status: domain.OutboxPending,
	})

	return trip, nil
}

func (uc *MatchUseCase) recordAttempt(ctx context.Context, tx pgx.Tx, bookingID uuid.UUID, tripID *uuid.UUID, outcome domain.AssignmentOutcome, detail string, startTime time.Time) {
	durationMs := int(time.Since(startTime).Milliseconds())
	attempt := &domain.AssignmentAttempt{
		ID:             uuid.New(),
		BookingID:      bookingID,
		TripInstanceID: tripID,
		Outcome:        outcome,
		ErrorDetail:    &detail,
		DurationMs:     &durationMs,
	}
	if tx != nil {
		_ = uc.attemptRepo.Insert(ctx, tx, attempt)
	}
}

func (uc *MatchUseCase) saveIdempotencyError(ctx context.Context, key string, err error) error {
	appErr, ok := domain.IsAppError(err)
	if !ok {
		appErr = domain.ErrInternal
	}
	body, _ := json.Marshal(appErr)
	return uc.idempotency.SetFailed(ctx, key, appErr.Status, body)
}

func uuidPtrStr(u *uuid.UUID) string {
	if u == nil {
		return ""
	}
	return u.String()
}
