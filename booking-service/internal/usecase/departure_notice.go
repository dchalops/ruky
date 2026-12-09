package usecase

import (
	"context"
	"fmt"
	"time"

	"github.com/ruky-app/booking-service/internal/domain"
	"go.uber.org/zap"
)

// departureNoticeWindow: a departure missed while the service was down is
// still announced within this window (later it is pointless).
const departureNoticeWindow = 10 * time.Minute

// defaultRouteWaitMinutes when catalog's ROUTE_WAIT_MINUTES is unavailable.
const defaultRouteWaitMinutes = 5

// WithDepartureWait sets how the minutes the driver waits at departure are
// read (catalog ROUTE_WAIT_MINUTES, editable in the panel).
func (uc *CheckMinPassengersUseCase) WithDepartureWait(read func(ctx context.Context) int) *CheckMinPassengersUseCase {
	uc.departureWait = read
	return uc
}

func (uc *CheckMinPassengersUseCase) routeWaitMinutes(ctx context.Context) int {
	if uc.departureWait != nil {
		if m := uc.departureWait(ctx); m > 0 {
			return m
		}
	}
	return defaultRouteWaitMinutes
}

// NotifyDepartures: at a unit's departure time every confirmed passenger gets
// trip.departure_wait ("tu unidad sale ahora; el conductor te espera N min").
// Once per trip; returns how many passengers were notified.
func (uc *CheckMinPassengersUseCase) NotifyDepartures(ctx context.Context) (int, error) {
	now := uc.now()
	due, err := uc.tripRepo.FindDueDepartureNotice(ctx, now, departureNoticeWindow, 100)
	if err != nil {
		return 0, fmt.Errorf("find departures: %w", err)
	}
	if len(due) == 0 {
		return 0, nil
	}
	wait := uc.routeWaitMinutes(ctx)
	notified := 0
	for _, t := range due {
		_, routeName, err := uc.routeInfo(ctx, t.RouteID)
		if err != nil {
			routeName = "" // decorates the push only
		}
		n, err := uc.notifyDeparture(ctx, t, routeName, wait, now)
		if err != nil {
			uc.log.Warn("departure notice failed", zap.String("tripId", t.ID.String()), zap.Error(err))
			continue
		}
		notified += n
	}
	return notified, nil
}

func (uc *CheckMinPassengersUseCase) notifyDeparture(
	ctx context.Context, trip *domain.TripInstance, routeName string, wait int, now time.Time,
) (int, error) {
	tx, err := uc.txMgr.Begin(ctx)
	if err != nil {
		return 0, err
	}
	defer tx.Rollback(ctx) //nolint:errcheck

	first, err := uc.tripRepo.MarkDepartureNotified(ctx, tx, trip.ID, now)
	if err != nil || !first {
		return 0, err
	}
	bookings, err := uc.bookingRepo.FindActiveByTripInstance(ctx, tx, trip.ID)
	if err != nil {
		return 0, err
	}
	n := 0
	for _, b := range bookings {
		if b.Status == domain.BookingPendingPayment {
			continue // not confirmed: nothing to wait for
		}
		if err := uc.outboxRepo.Insert(ctx, tx, &domain.OutboxEvent{
			AggregateType: "booking",
			AggregateID:   b.ID,
			EventType:     "trip.departure_wait",
			Payload: map[string]interface{}{
				"bookingId":      b.ID.String(),
				"userId":         b.UserID.String(),
				"tripInstanceId": trip.ID.String(),
				"routeName":      routeName,
				"departureDate":  trip.DepartureDate.Format("2006-01-02"),
				"departureTime":  trip.DepartureTime.Format("15:04"),
				"waitMinutes":    wait,
			},
			Status: domain.OutboxPending,
		}); err != nil {
			return 0, fmt.Errorf("insert outbox: %w", err)
		}
		n++
	}
	if err := tx.Commit(ctx); err != nil {
		return 0, err
	}
	return n, nil
}
