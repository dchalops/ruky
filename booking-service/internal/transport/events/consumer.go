package events

import (
	"context"
	"encoding/json"
	"fmt"

	"github.com/google/uuid"
	amqp "github.com/rabbitmq/amqp091-go"
	"github.com/ruky-app/booking-service/internal/domain"
	"github.com/ruky-app/booking-service/internal/repository"
	"github.com/ruky-app/booking-service/internal/usecase"
	"go.uber.org/zap"
)

// ═════════════════════════════════════════════════════════════════════
// Consumer — Listens for payment events (Saga §8D) and driver events (§5E)
// ═════════════════════════════════════════════════════════════════════

type EventConsumer struct {
	log         *zap.Logger
	conn        *amqp.Connection
	bookingRepo repository.BookingRepository
	tripRepo    repository.TripRepository
	outboxRepo  repository.OutboxRepository
	txMgr       repository.TxManager
	gpsTimeout  *usecase.DriverGPSTimeoutUseCase
}

// WithGPSTimeout enables Caso 5E handling of driver.gps_timeout.
func (c *EventConsumer) WithGPSTimeout(uc *usecase.DriverGPSTimeoutUseCase) *EventConsumer {
	c.gpsTimeout = uc
	return c
}

func NewEventConsumer(
	log *zap.Logger,
	conn *amqp.Connection,
	bookingRepo repository.BookingRepository,
	tripRepo repository.TripRepository,
	outboxRepo repository.OutboxRepository,
	txMgr repository.TxManager,
) *EventConsumer {
	return &EventConsumer{
		log: log, conn: conn,
		bookingRepo: bookingRepo, tripRepo: tripRepo,
		outboxRepo: outboxRepo, txMgr: txMgr,
	}
}

func (c *EventConsumer) Start(ctx context.Context) error {
	ch, err := c.conn.Channel()
	if err != nil {
		return fmt.Errorf("open channel: %w", err)
	}

	// Declare queues and bind to exchanges
	queues := []struct {
		queue    string
		exchange string
		key      string
	}{
		{"booking.payment.succeeded", "payment.events", "payment.succeeded"},
		{"booking.payment.failed", "payment.events", "payment.failed"},
		{"booking.payment.transfer_rejected", "payment.events", "payment.transfer_rejected"},
		{"booking.driver.offline", "location.events", "driver.gps_timeout"},
	}

	for _, q := range queues {
		if _, err := ch.QueueDeclare(q.queue, true, false, false, false, nil); err != nil {
			return fmt.Errorf("declare queue %s: %w", q.queue, err)
		}
		// Ensure exchange exists
		_ = ch.ExchangeDeclare(q.exchange, "topic", true, false, false, false, nil)
		if err := ch.QueueBind(q.queue, q.key, q.exchange, false, nil); err != nil {
			return fmt.Errorf("bind queue %s: %w", q.queue, err)
		}
	}

	// payment.succeeded consumer
	go c.consume(ctx, ch, "booking.payment.succeeded", c.handlePaymentSucceeded)

	// payment.failed consumer
	go c.consume(ctx, ch, "booking.payment.failed", c.handlePaymentFailed)

	// bank transfer rejected by staff → cancel the confirmed booking
	go c.consume(ctx, ch, "booking.payment.transfer_rejected", c.handleTransferRejected)

	// driver.gps_timeout consumer (Caso 5E)
	go c.consume(ctx, ch, "booking.driver.offline", c.handleDriverOffline)

	c.log.Info("event consumers started")
	return nil
}

func (c *EventConsumer) consume(ctx context.Context, ch *amqp.Channel, queue string, handler func(context.Context, []byte) error) {
	msgs, err := ch.Consume(queue, "", false, false, false, false, nil)
	if err != nil {
		c.log.Error("consume failed", zap.String("queue", queue), zap.Error(err))
		return
	}

	for {
		select {
		case <-ctx.Done():
			return
		case msg, ok := <-msgs:
			if !ok {
				return
			}
			if err := handler(ctx, msg.Body); err != nil {
				c.log.Error("handle event failed", zap.String("queue", queue), zap.Error(err))
				_ = msg.Nack(false, true) // requeue
			} else {
				_ = msg.Ack(false)
			}
		}
	}
}

// ─── Payment Saga: payment.succeeded ────────────────────────────────
// Transitions PENDING_PAYMENT → PAID → ASSIGNED
func (c *EventConsumer) handlePaymentSucceeded(ctx context.Context, body []byte) error {
	var evt struct {
		Payload struct {
			BookingID     string `json:"bookingId"`
			TransactionID string `json:"transactionId"`
			PaymentMethod string `json:"paymentMethod"` // CARD | CASH
		} `json:"payload"`
	}
	if err := json.Unmarshal(body, &evt); err != nil {
		c.log.Warn("payment succeeded: malformed event dropped", zap.Error(err))
		return nil // poison message: never requeue
	}

	// payment-service also publishes payment.succeeded for private rides and
	// no-show fees (no bookingId): not part of this saga.
	bookingID, err := uuid.Parse(evt.Payload.BookingID)
	if err != nil || bookingID == uuid.Nil {
		return nil
	}
	paymentID, err := uuid.Parse(evt.Payload.TransactionID)
	if err != nil {
		paymentID = uuid.Nil
	}

	tx, err := c.txMgr.Begin(ctx)
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx)

	// PENDING_PAYMENT → PAID
	booking, err := c.bookingRepo.UpdateStatus(ctx, tx, bookingID, domain.BookingPendingPayment, domain.BookingPaid)
	if err != nil || booking == nil {
		c.log.Warn("payment succeeded: CAS failed (may be idempotent)", zap.String("bookingId", bookingID.String()))
		return nil // idempotent — already transitioned
	}

	if paymentID != uuid.Nil {
		if err := c.bookingRepo.SetPaymentID(ctx, tx, bookingID, paymentID); err != nil {
			return err
		}
	}

	// PAID → ASSIGNED (if trip has a driver)
	trip, _ := c.tripRepo.FindByID(ctx, booking.TripInstanceID)
	if trip != nil && trip.DriverID != nil {
		_, _ = c.bookingRepo.UpdateStatus(ctx, tx, bookingID, domain.BookingPaid, domain.BookingAssigned)

		fromStatus := string(domain.BookingPaid)
		_ = c.bookingRepo.InsertStateLog(ctx, tx, &domain.BookingStateLog{
			ID:          uuid.New(),
			BookingID:   bookingID,
			FromStatus:  &fromStatus,
			ToStatus:    string(domain.BookingAssigned),
			TriggeredBy: domain.TriggeredBySystem,
			Metadata:    map[string]interface{}{"paymentId": paymentID.String(), "paymentMethod": evt.Payload.PaymentMethod},
		})
	}

	// Outbox: booking.confirmed
	_ = c.outboxRepo.Insert(ctx, tx, &domain.OutboxEvent{
		AggregateType: "booking",
		AggregateID:   bookingID,
		EventType:     "booking.confirmed",
		Payload: map[string]interface{}{
			"bookingId":      bookingID.String(),
			"userId":         booking.UserID.String(),
			"tripInstanceId": booking.TripInstanceID.String(),
			"paymentId":      paymentID.String(),
			"paymentMethod":  evt.Payload.PaymentMethod,
		},
		Status: domain.OutboxPending,
	})

	return tx.Commit(ctx)
}

// ─── Payment Saga: payment.failed ───────────────────────────────────
// COMPENSATION: PENDING_PAYMENT → CANCELLED_SYSTEM + release seats
func (c *EventConsumer) handlePaymentFailed(ctx context.Context, body []byte) error {
	var evt struct {
		Payload struct {
			BookingID string `json:"bookingId"`
			Reason    string `json:"reason"`
		} `json:"payload"`
	}
	if err := json.Unmarshal(body, &evt); err != nil {
		c.log.Warn("payment failed: malformed event dropped", zap.Error(err))
		return nil // poison message: never requeue
	}

	bookingID, err := uuid.Parse(evt.Payload.BookingID)
	if err != nil || bookingID == uuid.Nil {
		return nil // not a shared-route booking payment
	}

	tx, err := c.txMgr.Begin(ctx)
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx)

	booking, err := c.bookingRepo.UpdateStatus(ctx, tx, bookingID, domain.BookingPendingPayment, domain.BookingCancelledSystem)
	if err != nil || booking == nil {
		c.log.Warn("payment failed: CAS failed (idempotent)", zap.String("bookingId", bookingID.String()))
		return nil
	}

	// Release capacity
	if err := c.tripRepo.ReleaseBookingSeats(ctx, tx, booking.ID); err != nil {
		return fmt.Errorf("release seats: %w", err)
	}
	if err := c.tripRepo.DecrementPassengers(ctx, tx, booking.TripInstanceID, booking.Seats); err != nil {
		return err
	}

	fromStatus := string(domain.BookingPendingPayment)
	_ = c.bookingRepo.InsertStateLog(ctx, tx, &domain.BookingStateLog{
		ID:          uuid.New(),
		BookingID:   bookingID,
		FromStatus:  &fromStatus,
		ToStatus:    string(domain.BookingCancelledSystem),
		TriggeredBy: domain.TriggeredBySystem,
		Metadata:    map[string]interface{}{"reason": "payment_failed", "detail": evt.Payload.Reason},
	})

	_ = c.outboxRepo.Insert(ctx, tx, &domain.OutboxEvent{
		AggregateType: "booking",
		AggregateID:   bookingID,
		EventType:     "booking.payment_failed",
		Payload: map[string]interface{}{
			"bookingId": bookingID.String(),
			"userId":    booking.UserID.String(),
			"reason":    evt.Payload.Reason,
		},
		Status: domain.OutboxPending,
	})

	return tx.Commit(ctx)
}

// ─── Bank transfer rejected ─────────────────────────────────────────
// payment.transfer_rejected {transactionId, bookingId, userId, reason}:
// PAID/ASSIGNED → CANCELLED_SYSTEM, seats released, booking.cancelled
// (reason PAYMENT_REJECTED) so the passenger is notified. Nothing to refund:
// the money never arrived.
func (c *EventConsumer) handleTransferRejected(ctx context.Context, body []byte) error {
	var evt struct {
		Payload struct {
			BookingID     string `json:"bookingId"`
			TransactionID string `json:"transactionId"`
			Reason        string `json:"reason"`
		} `json:"payload"`
	}
	if err := json.Unmarshal(body, &evt); err != nil {
		c.log.Warn("transfer rejected: malformed event dropped", zap.Error(err))
		return nil
	}
	bookingID, err := uuid.Parse(evt.Payload.BookingID)
	if err != nil || bookingID == uuid.Nil {
		return nil
	}

	tx, err := c.txMgr.Begin(ctx)
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx)

	var booking *domain.Booking
	var from domain.BookingStatus
	for _, s := range []domain.BookingStatus{domain.BookingPaid, domain.BookingAssigned, domain.BookingPendingPayment} {
		b, uErr := c.bookingRepo.UpdateStatus(ctx, tx, bookingID, s, domain.BookingCancelledSystem)
		if uErr == nil && b != nil {
			booking, from = b, s
			break
		}
	}
	if booking == nil {
		// Already cancelled, boarded or completed: nothing to undo.
		c.log.Warn("transfer rejected: booking not cancellable", zap.String("bookingId", bookingID.String()))
		return nil
	}

	if err := c.tripRepo.ReleaseBookingSeats(ctx, tx, booking.ID); err != nil {
		return fmt.Errorf("release seats: %w", err)
	}
	if err := c.tripRepo.DecrementPassengers(ctx, tx, booking.TripInstanceID, booking.Seats); err != nil {
		return err
	}
	fromStatus := string(from)
	_ = c.bookingRepo.InsertStateLog(ctx, tx, &domain.BookingStateLog{
		ID:          uuid.New(),
		BookingID:   bookingID,
		FromStatus:  &fromStatus,
		ToStatus:    string(domain.BookingCancelledSystem),
		TriggeredBy: domain.TriggeredBySystem,
		Metadata:    map[string]interface{}{"reason": domain.ReasonPaymentRejected, "detail": evt.Payload.Reason},
	})
	if err := c.outboxRepo.Insert(ctx, tx, &domain.OutboxEvent{
		AggregateType: "booking",
		AggregateID:   bookingID,
		EventType:     "booking.cancelled",
		Payload: map[string]interface{}{
			"bookingId":      bookingID.String(),
			"userId":         booking.UserID.String(),
			"tripInstanceId": booking.TripInstanceID.String(),
			"transactionId":  evt.Payload.TransactionID,
			"refundAmount":   "0",
			"feeCharged":     "0",
			"policy":         domain.ReasonPaymentRejected,
			"reason":         domain.ReasonPaymentRejected,
			"reasonDetail":   evt.Payload.Reason,
			"cancelledBy":    "SYSTEM",
		},
		Status: domain.OutboxPending,
	}); err != nil {
		return err
	}
	return tx.Commit(ctx)
}

// ─── Driver GPS timeout (Caso 5E) ───────────────────────────────────
// location-service envelope payload {driverId, tripInstanceId?, requestId?,
// secondsWithoutGps, lastKnownLocation{lat,lng}, lastSeenAt, timestamp}.
// Private rides (requestId, no tripInstanceId) belong to dispatch-service.
func (c *EventConsumer) handleDriverOffline(ctx context.Context, body []byte) error {
	var evt struct {
		Payload struct {
			DriverID          string                 `json:"driverId"`
			TripInstanceID    string                 `json:"tripInstanceId"`
			SecondsWithoutGPS float64                `json:"secondsWithoutGps"`
			LastKnownLocation map[string]interface{} `json:"lastKnownLocation"`
			LastSeenAt        string                 `json:"lastSeenAt"`
		} `json:"payload"`
	}
	if err := json.Unmarshal(body, &evt); err != nil {
		c.log.Warn("driver.gps_timeout: malformed event dropped", zap.Error(err))
		return nil
	}
	driverID, err1 := uuid.Parse(evt.Payload.DriverID)
	tripID, err2 := uuid.Parse(evt.Payload.TripInstanceID)
	if err1 != nil || err2 != nil || tripID == uuid.Nil {
		return nil // private ride or incomplete event: not a shared trip
	}
	if c.gpsTimeout == nil {
		return nil
	}
	outcome, err := c.gpsTimeout.Execute(ctx, usecase.DriverGPSTimeoutInput{
		DriverID:          driverID,
		TripInstanceID:    tripID,
		SecondsWithoutGPS: evt.Payload.SecondsWithoutGPS,
		LastKnownLocation: evt.Payload.LastKnownLocation,
		LastSeenAt:        evt.Payload.LastSeenAt,
	})
	if err != nil {
		return err
	}
	c.log.Info("driver.gps_timeout handled",
		zap.String("tripId", tripID.String()), zap.String("driverId", driverID.String()),
		zap.String("outcome", string(outcome)))
	return nil
}
