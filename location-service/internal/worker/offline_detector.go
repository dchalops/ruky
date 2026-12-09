package worker

import (
	"context"
	"fmt"
	"time"

	"github.com/google/uuid"
	"github.com/ruky-app/location-service/internal/domain"
	"github.com/ruky-app/location-service/internal/repository"
	"github.com/ruky-app/location-service/pkg/metrics"
	"go.uber.org/zap"
)

// Event types published by the detector (exchange location.events).
const (
	EventDriverWentOffline = "location.driver_went_offline" // user-service, notification-service
	EventDriverGPSTimeout  = "driver.gps_timeout"           // booking-service (Caso 5E)
)

// EventEmitter persists an event for asynchronous publication (outbox).
type EventEmitter interface {
	Emit(ctx context.Context, evt *domain.OutboxEvent) error
}

// OutboxEmitter writes events to outbox_events in their own transaction.
type OutboxEmitter struct {
	outboxRepo repository.OutboxRepository
	txMgr      repository.TxManager
}

func NewOutboxEmitter(outboxRepo repository.OutboxRepository, txMgr repository.TxManager) *OutboxEmitter {
	return &OutboxEmitter{outboxRepo: outboxRepo, txMgr: txMgr}
}

func (e *OutboxEmitter) Emit(ctx context.Context, evt *domain.OutboxEvent) error {
	tx, err := e.txMgr.Begin(ctx)
	if err != nil {
		return fmt.Errorf("tx begin: %w", err)
	}
	if err := e.outboxRepo.Insert(ctx, tx, evt); err != nil {
		_ = tx.Rollback(ctx)
		return fmt.Errorf("outbox insert: %w", err)
	}
	return tx.Commit(ctx)
}

// OfflineDetector watches the drivers:online geo-index.
//
//  1. A driver whose driver:status:{id} (ping TTL) expired is removed from the
//     index and location.driver_went_offline is emitted, enriched with the
//     trip / private-ride id from the last accepted ping.
//  2. If that driver was on a trip, they are watched; when no ping has been
//     seen for gpsTimeout, driver.gps_timeout is emitted (once). Any newer
//     ping (accepted even while unavailable, if it carries the trip) cancels
//     the watch.
//
// Redis ZREM / HDEL results are used as claims so several replicas never
// emit the same event twice.
type OfflineDetector struct {
	log           *zap.Logger
	driverLocRepo repository.DriverLocationRepository
	emitter       EventEmitter
	interval      time.Duration
	statusTTL     time.Duration
	gpsTimeout    time.Duration
	now           func() time.Time
}

func NewOfflineDetector(
	log *zap.Logger,
	driverLocRepo repository.DriverLocationRepository,
	emitter EventEmitter,
	interval time.Duration,
	statusTTL time.Duration,
	gpsTimeout time.Duration,
) *OfflineDetector {
	return &OfflineDetector{
		log:           log,
		driverLocRepo: driverLocRepo,
		emitter:       emitter,
		interval:      interval,
		statusTTL:     statusTTL,
		gpsTimeout:    gpsTimeout,
		now:           time.Now,
	}
}

// Run starts the offline detection loop. Blocks until ctx is cancelled.
func (d *OfflineDetector) Run(ctx context.Context) {
	d.log.Info("offline detector started",
		zap.Duration("interval", d.interval),
		zap.Duration("gpsTimeout", d.gpsTimeout),
	)
	ticker := time.NewTicker(d.interval)
	defer ticker.Stop()

	for {
		select {
		case <-ctx.Done():
			d.log.Info("offline detector stopping")
			return
		case <-ticker.C:
			d.Check(ctx)
		}
	}
}

// Check runs one detection pass.
func (d *OfflineDetector) Check(ctx context.Context) {
	driverIDs, err := d.driverLocRepo.GetOnlineDriverIDs(ctx)
	if err != nil {
		d.log.Error("get online drivers failed", zap.Error(err))
	} else {
		for _, driverID := range driverIDs {
			status, err := d.driverLocRepo.GetDriverStatus(ctx, driverID)
			if err != nil {
				d.log.Error("get driver status failed", zap.String("driverId", driverID.String()), zap.Error(err))
				continue
			}
			// If status is nil, the TTL expired → driver went offline
			if status == nil {
				d.handleDriverOffline(ctx, driverID)
			}
		}
	}

	d.checkGPSTimeouts(ctx)
}

func (d *OfflineDetector) handleDriverOffline(ctx context.Context, driverID uuid.UUID) {
	removed, err := d.driverLocRepo.GeoRemove(ctx, driverID)
	if err != nil {
		d.log.Error("GeoRemove failed", zap.String("driverId", driverID.String()), zap.Error(err))
		return
	}
	if !removed {
		return // another replica (or user-service) already handled it
	}

	last, err := d.driverLocRepo.GetLastSeen(ctx, driverID)
	if err != nil {
		d.log.Warn("get last seen failed", zap.String("driverId", driverID.String()), zap.Error(err))
	}

	now := d.now()
	payload := map[string]interface{}{
		"driverId":  driverID.String(),
		"reason":    "GPS_TTL_EXPIRED",
		"timestamp": now.UTC().Format(time.RFC3339),
	}
	addTripContext(payload, last)
	if last != nil {
		payload["lastSeenAt"] = last.LastPingAt.UTC().Format(time.RFC3339)
		payload["lat"] = last.Lat
		payload["lng"] = last.Lng
	}

	d.log.Warn("driver went offline (TTL expired)",
		zap.String("driverId", driverID.String()),
		zap.Any("tripInstanceId", payload["tripInstanceId"]),
		zap.Any("requestId", payload["requestId"]),
	)

	if err := d.emitter.Emit(ctx, &domain.OutboxEvent{
		AggregateType: "driver",
		AggregateID:   driverID,
		EventType:     EventDriverWentOffline,
		Payload:       payload,
		Status:        domain.OutboxPending,
	}); err != nil {
		d.log.Error("emit driver_went_offline failed", zap.String("driverId", driverID.String()), zap.Error(err))
	}
	metrics.DriverWentOffline.Inc()

	if hasTripContext(last) {
		if err := d.driverLocRepo.WatchGPSTimeout(ctx, driverID, last.LastPingAt); err != nil {
			d.log.Error("watch gps timeout failed", zap.String("driverId", driverID.String()), zap.Error(err))
		}
	}
}

func (d *OfflineDetector) checkGPSTimeouts(ctx context.Context) {
	watched, err := d.driverLocRepo.GPSTimeoutWatchlist(ctx)
	if err != nil {
		d.log.Error("get gps watchlist failed", zap.Error(err))
		return
	}

	for driverID, offlineLastPing := range watched {
		last, err := d.driverLocRepo.GetLastSeen(ctx, driverID)
		if err != nil {
			d.log.Error("get last seen failed", zap.String("driverId", driverID.String()), zap.Error(err))
			continue
		}
		if !hasTripContext(last) {
			// Snapshot expired or the trip is over: nothing left to time out.
			_, _ = d.driverLocRepo.UnwatchGPSTimeout(ctx, driverID)
			continue
		}

		silent := d.now().Sub(last.LastPingAt)
		switch {
		case last.LastPingAt.After(offlineLastPing):
			// Pings resumed before the timeout.
			if removed, _ := d.driverLocRepo.UnwatchGPSTimeout(ctx, driverID); removed {
				d.log.Info("driver GPS recovered", zap.String("driverId", driverID.String()))
			}
		case silent >= d.gpsTimeout:
			claimed, err := d.driverLocRepo.UnwatchGPSTimeout(ctx, driverID)
			if err != nil || !claimed {
				continue
			}
			d.emitGPSTimeout(ctx, driverID, last, silent)
		}
	}
}

func (d *OfflineDetector) emitGPSTimeout(ctx context.Context, driverID uuid.UUID, last *domain.DriverStatus, silent time.Duration) {
	payload := map[string]interface{}{
		"driverId":          driverID.String(),
		"secondsWithoutGps": int(silent.Seconds()),
		"lastSeenAt":        last.LastPingAt.UTC().Format(time.RFC3339),
		"lastKnownLocation": map[string]interface{}{"lat": last.Lat, "lng": last.Lng},
		"timestamp":         d.now().UTC().Format(time.RFC3339),
	}
	addTripContext(payload, last)

	d.log.Error("driver GPS timeout during trip",
		zap.String("driverId", driverID.String()),
		zap.Any("tripInstanceId", payload["tripInstanceId"]),
		zap.Any("requestId", payload["requestId"]),
		zap.Duration("silent", silent),
	)

	if err := d.emitter.Emit(ctx, &domain.OutboxEvent{
		AggregateType: "driver",
		AggregateID:   driverID,
		EventType:     EventDriverGPSTimeout,
		Payload:       payload,
		Status:        domain.OutboxPending,
	}); err != nil {
		d.log.Error("emit gps_timeout failed", zap.String("driverId", driverID.String()), zap.Error(err))
		// Re-arm so the next pass retries.
		_ = d.driverLocRepo.WatchGPSTimeout(ctx, driverID, last.LastPingAt)
	}
}

func hasTripContext(s *domain.DriverStatus) bool {
	return s != nil && (s.TripInstanceID != nil || s.DispatchRequestID != "")
}

// addTripContext adds tripInstanceId (shared route trip) and requestId
// (private ride, dispatch-service) when the last ping carried them.
func addTripContext(payload map[string]interface{}, last *domain.DriverStatus) {
	if last == nil {
		return
	}
	if last.TripInstanceID != nil {
		payload["tripInstanceId"] = last.TripInstanceID.String()
	}
	if last.DispatchRequestID != "" {
		payload["requestId"] = last.DispatchRequestID
	}
}
