package usecase

import (
	"context"
	"fmt"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/ruky-ec/dispatch-service/internal/client"
	"github.com/ruky-ec/dispatch-service/internal/config"
	"github.com/ruky-ec/dispatch-service/internal/domain"
	"github.com/ruky-ec/dispatch-service/internal/repository"
	"github.com/shopspring/decimal"
	"go.uber.org/zap"
)

type driverTripUseCase struct {
	cfg          *config.Config
	log          *zap.Logger
	requestRepo  repository.RequestRepository
	offerRepo    repository.OfferRepository
	stateLogRepo repository.StateLogRepository
	outboxRepo   repository.OutboxRepository
	txMgr        repository.TxManager
	hub          Broadcaster
	redispatch   func(requestID uuid.UUID)
	now          func() time.Time
	vouchers     client.VoucherClient
	settings     client.SettingsClient // admin-editable pickup wait
}

func (uc *driverTripUseCase) setSettings(s client.SettingsClient) { uc.settings = s }

// pickupWait: admin parameter PRIVATE_RIDE_WAIT_MINUTES, else the env default.
func (uc *driverTripUseCase) pickupWait(ctx context.Context) time.Duration {
	if uc.settings != nil {
		if w := uc.settings.PickupWait(ctx); w > 0 {
			return w
		}
	}
	return time.Duration(uc.cfg.NoShowWaitSeconds) * time.Second
}

// WithTripVouchers enables promotion vouchers on completed rides.
func WithTripVouchers(uc DriverTripUseCase, v client.VoucherClient) DriverTripUseCase {
	if impl, ok := uc.(*driverTripUseCase); ok {
		impl.vouchers = v
	}
	return uc
}

// NewDriverTripUseCase wires the driver-side trip lifecycle. asyncDispatch is
// re-launched when an assigned driver backs out (ASSIGNED -> SEARCHING).
func NewDriverTripUseCase(
	cfg *config.Config,
	log *zap.Logger,
	requestRepo repository.RequestRepository,
	offerRepo repository.OfferRepository,
	stateLogRepo repository.StateLogRepository,
	outboxRepo repository.OutboxRepository,
	txMgr repository.TxManager,
	hub Broadcaster,
	asyncDispatch AsyncDispatchUseCase,
) DriverTripUseCase {
	return &driverTripUseCase{
		cfg:          cfg,
		log:          log,
		requestRepo:  requestRepo,
		offerRepo:    offerRepo,
		stateLogRepo: stateLogRepo,
		outboxRepo:   outboxRepo,
		txMgr:        txMgr,
		hub:          hub,
		redispatch: func(requestID uuid.UUID) {
			if asyncDispatch != nil {
				go asyncDispatch.Run(context.Background(), requestID)
			}
		},
		now: time.Now,
	}
}

// Get returns the trip for the assigned driver (or a driver holding a live offer).
func (uc *driverTripUseCase) Get(ctx context.Context, requestID, driverID uuid.UUID) (*domain.DispatchRequest, error) {
	request, err := uc.requestRepo.GetByID(ctx, requestID)
	if err != nil {
		uc.log.Error("failed to get request", zap.Error(err))
		return nil, domain.ErrInternal
	}
	if request == nil {
		return nil, domain.ErrRequestNotFound
	}
	if !canViewRequest(ctx, uc.offerRepo, request, driverID, "") {
		return nil, domain.ErrForbidden
	}
	return request, nil
}

// transition is the result of a lifecycle step computed under the row lock.
type transition struct {
	to       domain.DispatchRequestStatus
	fields   map[string]interface{}
	logMeta  map[string]interface{}
	event    string
	payload  map[string]interface{}
	wsType   string
	wsExtra  map[string]interface{}
	onCommit func()
}

// run locks the request, verifies the caller is the assigned driver, lets step
// compute the transition (or return done=true for an idempotent no-op), and
// persists status + state log + outbox event atomically before broadcasting.
func (uc *driverTripUseCase) run(
	ctx context.Context,
	requestID, driverID uuid.UUID,
	step func(tx pgx.Tx, req *domain.DispatchRequest, now time.Time) (t *transition, done bool, err error),
) (*domain.DispatchRequest, error) {
	tx, err := uc.txMgr.Begin(ctx)
	if err != nil {
		return nil, domain.ErrInternal
	}
	defer tx.Rollback(ctx)

	request, err := uc.requestRepo.GetByIDForUpdate(ctx, tx, requestID)
	if err != nil {
		uc.log.Error("failed to lock request", zap.Error(err))
		return nil, domain.ErrInternal
	}
	if request == nil {
		return nil, domain.ErrRequestNotFound
	}
	if !request.IsAssignedTo(driverID) {
		return nil, domain.ErrNotAssignedDriver
	}

	now := uc.now()
	t, done, err := step(tx, request, now)
	if err != nil {
		return nil, err
	}
	if done {
		return request, nil
	}

	if err := uc.requestRepo.UpdateStatus(ctx, tx, requestID, t.to, t.fields); err != nil {
		uc.log.Error("failed to update request status", zap.Error(err), zap.String("to", string(t.to)))
		return nil, domain.ErrInternal
	}

	fromStatus := string(request.Status)
	if err := uc.stateLogRepo.Insert(ctx, tx, &domain.DispatchStateLog{
		RequestID:   requestID,
		FromStatus:  &fromStatus,
		ToStatus:    string(t.to),
		TriggeredBy: domain.ActorDriver,
		ActorID:     &driverID,
		Metadata:    t.logMeta,
	}); err != nil {
		uc.log.Error("failed to insert state log", zap.Error(err))
		return nil, domain.ErrInternal
	}

	if err := uc.outboxRepo.Insert(ctx, tx, &domain.OutboxEvent{
		AggregateType: domain.AggregateDispatchRequest,
		AggregateID:   requestID,
		EventType:     t.event,
		Payload:       t.payload,
	}); err != nil {
		uc.log.Error("failed to insert outbox event", zap.Error(err), zap.String("event", t.event))
		return nil, domain.ErrInternal
	}

	if err := tx.Commit(ctx); err != nil {
		return nil, domain.ErrInternal
	}

	uc.hub.Broadcast(requestID.String(), wsMessage(t.wsType, requestID, t.to, t.wsExtra))
	if t.onCommit != nil {
		t.onCommit()
	}

	uc.log.Info("private trip transition",
		zap.String("requestId", requestID.String()),
		zap.String("driverId", driverID.String()),
		zap.String("from", fromStatus),
		zap.String("to", string(t.to)),
	)

	updated, err := uc.requestRepo.GetByID(ctx, requestID)
	if err != nil || updated == nil {
		// Committed already; fall back to the in-memory view.
		request.Status = t.to
		return request, nil
	}
	return updated, nil
}

func basePayload(req *domain.DispatchRequest, driverID uuid.UUID) map[string]interface{} {
	return map[string]interface{}{
		"request_id":   req.ID.String(),
		"passenger_id": req.PassengerID.String(),
		"driver_id":    driverID.String(),
	}
}

// Arrive: ASSIGNED -> DRIVER_ARRIVED. Emits dispatch.driver_arrived.
func (uc *driverTripUseCase) Arrive(ctx context.Context, requestID, driverID uuid.UUID) (*domain.DispatchRequest, error) {
	wait := uc.pickupWait(ctx)
	waitSeconds := int(wait.Seconds())
	waitMinutes := int((wait + time.Minute - 1) / time.Minute)
	return uc.run(ctx, requestID, driverID, func(_ pgx.Tx, req *domain.DispatchRequest, now time.Time) (*transition, bool, error) {
		switch req.Status {
		case domain.StatusDriverArrived:
			return nil, true, nil // idempotent retry
		case domain.StatusAssigned:
		default:
			return nil, false, domain.ErrInvalidStatus
		}

		payload := basePayload(req, driverID)
		payload["arrived_at"] = rfc3339(now)
		payload["pickup_address"] = req.OriginAddress
		payload["wait_seconds"] = waitSeconds
		payload["wait_minutes"] = waitMinutes // passenger push: "te espera N min"

		return &transition{
			to:      domain.StatusDriverArrived,
			fields:  map[string]interface{}{"arrived_at": now},
			event:   domain.EventDriverArrived,
			payload: payload,
			wsType:  domain.WSDriverArrived,
			wsExtra: map[string]interface{}{
				"driver_id":    driverID.String(),
				"arrived_at":   rfc3339(now),
				"wait_seconds": waitSeconds,
				"wait_minutes": waitMinutes,
			},
		}, false, nil
	})
}

// Start: DRIVER_ARRIVED -> ON_TRIP. Emits dispatch.trip_started.
func (uc *driverTripUseCase) Start(ctx context.Context, requestID, driverID uuid.UUID) (*domain.DispatchRequest, error) {
	return uc.run(ctx, requestID, driverID, func(_ pgx.Tx, req *domain.DispatchRequest, now time.Time) (*transition, bool, error) {
		switch req.Status {
		case domain.StatusOnTrip:
			return nil, true, nil
		case domain.StatusDriverArrived:
		default:
			return nil, false, domain.ErrInvalidStatus
		}

		payload := basePayload(req, driverID)
		payload["started_at"] = rfc3339(now)
		payload["dest_address"] = req.DestAddress
		payload["dest_lat"] = req.DestLat
		payload["dest_lng"] = req.DestLng

		return &transition{
			to:      domain.StatusOnTrip,
			fields:  map[string]interface{}{"started_at": now},
			event:   domain.EventTripStarted,
			payload: payload,
			wsType:  domain.WSOnTrip,
			wsExtra: map[string]interface{}{
				"driver_id":  driverID.String(),
				"started_at": rfc3339(now),
			},
		}, false, nil
	})
}

// Complete: ON_TRIP -> COMPLETED. The fare is finalized per ADR-008 (upfront):
// the passenger pays the quoted fare, or the re-quoted total of a confirmed
// destination change; actual distance/time never change it.
// Emits dispatch.completed (consumed for charging, receipts and rating prompts).
func (uc *driverTripUseCase) Complete(ctx context.Context, requestID, driverID uuid.UUID) (*domain.DispatchRequest, error) {
	return uc.run(ctx, requestID, driverID, func(_ pgx.Tx, req *domain.DispatchRequest, now time.Time) (*transition, bool, error) {
		switch req.Status {
		case domain.StatusCompleted:
			return nil, true, nil
		case domain.StatusOnTrip:
		default:
			return nil, false, domain.ErrInvalidStatus
		}

		finalFare := req.PayableFare().Round(2)
		// Promotion voucher (idempotent per request in payment-service). A
		// failure never blocks completing the ride: no discount.
		discount := decimal.Zero
		if uc.vouchers != nil {
			if d, err := uc.vouchers.Redeem(context.Background(), req.PassengerID, req.ID, finalFare); err != nil {
				uc.log.Warn("redeem promotion voucher failed", zap.String("requestId", req.ID.String()), zap.Error(err))
			} else if d.GreaterThan(decimal.Zero) {
				discount = decimal.Min(d, finalFare)
			}
		}
		toCollect := finalFare.Sub(discount)
		durationSeconds := req.DurationSeconds
		if req.StartedAt != nil {
			durationSeconds = int(now.Sub(*req.StartedAt).Seconds())
		}
		destinationChanged := req.FinalFare != nil && !req.FinalFare.Equal(req.Fare)

		payload := basePayload(req, driverID)
		payload["quote_id"] = req.QuoteID.String()
		payload["fare"] = money(finalFare)
		payload["final_fare"] = money(finalFare)
		payload["quoted_fare"] = money(req.Fare)
		payload["currency"] = req.Currency
		payload["pricing_mode"] = "UPFRONT"
		payload["destination_changed"] = destinationChanged
		payload["payment_method_id"] = uuidPtrString(req.PaymentMethodID)
		payload["distance_km"] = req.DistanceKm
		payload["trip_duration_seconds"] = durationSeconds
		payload["origin_address"] = req.OriginAddress
		payload["dest_address"] = req.DestAddress
		if req.StartedAt != nil {
			payload["started_at"] = rfc3339(*req.StartedAt)
		}
		payload["completed_at"] = rfc3339(now)
		payload["promo_discount"] = money(discount)
		payload["amount_to_collect"] = money(toCollect)

		return &transition{
			to: domain.StatusCompleted,
			fields: map[string]interface{}{
				"completed_at":   now,
				"final_fare":     finalFare,
				"promo_discount": discount,
			},
			logMeta: map[string]interface{}{
				"final_fare":  money(finalFare),
				"quoted_fare": money(req.Fare),
			},
			event:   domain.EventCompleted,
			payload: payload,
			wsType:  domain.WSCompleted,
			wsExtra: map[string]interface{}{
				"driver_id":             driverID.String(),
				"final_fare":            moneyFloat(finalFare),
				"currency":              req.Currency,
				"distance_km":           req.DistanceKm,
				"trip_duration_seconds": durationSeconds,
				"completed_at":          rfc3339(now),
				"promo_discount":        moneyFloat(discount),
				"amount_to_collect":     moneyFloat(toCollect),
			},
		}, false, nil
	})
}

// Cancel handles a driver-side cancellation:
//   - ASSIGNED: the driver backs out; the request returns to SEARCHING (no fee to
//     the passenger), the driver's offer is marked REJECTED/DRIVER_CANCELLED so it
//     is not re-offered, and dispatch restarts. Emits dispatch.driver_cancelled.
//   - DRIVER_ARRIVED: passenger no-show, allowed after NoShowWaitSeconds; the
//     request is CANCELLED with a NoShowFeePercent fee. Emits dispatch.cancelled.
//   - ON_TRIP: not allowed (emergency cancellation is admin-only).
func (uc *driverTripUseCase) Cancel(ctx context.Context, requestID, driverID uuid.UUID, reason string) (*domain.DispatchRequest, error) {
	reason = strings.TrimSpace(reason)
	if reason == "" {
		reason = domain.OfferReasonDriverCancelled
	}

	return uc.run(ctx, requestID, driverID, func(tx pgx.Tx, req *domain.DispatchRequest, now time.Time) (*transition, bool, error) {
		switch req.Status {
		case domain.StatusAssigned:
			if err := uc.offerRepo.SetStatusForDriver(ctx, tx, req.ID, driverID, domain.OfferStatusRejected, domain.OfferReasonDriverCancelled); err != nil {
				uc.log.Error("failed to mark driver offer cancelled", zap.Error(err))
				return nil, false, domain.ErrInternal
			}

			payload := basePayload(req, driverID)
			payload["reason"] = reason
			payload["cancelled_by"] = domain.ActorDriver
			payload["previous_status"] = string(req.Status)
			payload["reassigning"] = true
			payload["cancelled_at"] = rfc3339(now)

			return &transition{
				to: domain.StatusSearching,
				fields: map[string]interface{}{
					"assigned_driver_id": nil,
					"assigned_at":        nil,
				},
				logMeta: map[string]interface{}{"reason": reason, "reassigning": true},
				event:   domain.EventDriverCancelled,
				payload: payload,
				wsType:  domain.WSDriverCancelled,
				wsExtra: map[string]interface{}{
					"driver_id":    driverID.String(),
					"reason":       reason,
					"cancelled_by": domain.ActorDriver,
					"reassigning":  true,
				},
				onCommit: func() { uc.redispatch(req.ID) },
			}, false, nil

		case domain.StatusDriverArrived:
			wait := uc.pickupWait(ctx)
			if req.ArrivedAt == nil || now.Sub(*req.ArrivedAt) < wait {
				remaining := wait
				if req.ArrivedAt != nil {
					remaining = wait - now.Sub(*req.ArrivedAt)
				}
				return nil, false, domain.NewAppError(
					domain.ErrNoShowWaitNotMet.Type, domain.ErrNoShowWaitNotMet.Title, domain.ErrNoShowWaitNotMet.Status,
					fmt.Sprintf("Debes esperar %d segundos mas antes de cancelar por no presentarse", int(remaining.Seconds()+0.999)),
				)
			}

			fee := req.Fare.Mul(decimal.NewFromFloat(uc.cfg.NoShowFeePercent)).Round(2)
			payload := basePayload(req, driverID)
			payload["reason"] = reason
			payload["cancelled_by"] = domain.ActorDriver
			payload["previous_status"] = string(req.Status)
			payload["cancellation_fee"] = money(fee)
			payload["currency"] = req.Currency
			payload["no_show"] = true
			payload["cancelled_at"] = rfc3339(now)

			return &transition{
				to: domain.StatusCancelled,
				fields: map[string]interface{}{
					"cancel_reason":    reason,
					"cancelled_by":     domain.ActorDriver,
					"cancellation_fee": fee,
					"cancelled_at":     now,
				},
				logMeta: map[string]interface{}{"reason": reason, "no_show": true, "cancellation_fee": money(fee)},
				event:   domain.EventCancelled,
				payload: payload,
				wsType:  domain.WSCancelled,
				wsExtra: map[string]interface{}{
					"driver_id":        driverID.String(),
					"reason":           reason,
					"cancelled_by":     domain.ActorDriver,
					"cancellation_fee": moneyFloat(fee),
					"currency":         req.Currency,
					"no_show":          true,
				},
			}, false, nil

		case domain.StatusOnTrip:
			return nil, false, domain.ErrCancellationNotAllowed

		default:
			return nil, false, domain.ErrInvalidStatus
		}
	})
}
