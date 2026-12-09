package usecase

import (
	"context"
	"sync"
	"time"

	"github.com/google/uuid"
	"github.com/ruky-app/location-service/internal/domain"
	"github.com/ruky-app/location-service/internal/geo"
	"github.com/ruky-app/location-service/internal/repository"
	locws "github.com/ruky-app/location-service/internal/websocket"
	"github.com/ruky-app/location-service/pkg/metrics"
	"go.uber.org/zap"
)

// geofenceKey uniquely identifies a trip+stop pair for state tracking.
type geofenceKey struct {
	TripID string
	StopID string
}

type GeofenceCheckUseCase struct {
	log           *zap.Logger
	geofenceRepo  repository.GeofenceEventRepository
	outboxRepo    repository.OutboxRepository
	txMgr         repository.TxManager
	hub           *locws.Hub
	bookingClient BookingClient
	prevState     sync.Map // map[geofenceKey]bool (true=inside)
	stopCache     sync.Map // map[string]stopCacheEntry (tripID → stops)
	cacheTTL      time.Duration
}

type stopCacheEntry struct {
	stops    []GeofenceStop
	cachedAt time.Time
}

func NewGeofenceCheckUseCase(
	log *zap.Logger,
	geofenceRepo repository.GeofenceEventRepository,
	outboxRepo repository.OutboxRepository,
	txMgr repository.TxManager,
	hub *locws.Hub,
	bookingClient BookingClient,
	cacheTTL time.Duration,
) *GeofenceCheckUseCase {
	return &GeofenceCheckUseCase{
		log:           log,
		geofenceRepo:  geofenceRepo,
		outboxRepo:    outboxRepo,
		txMgr:         txMgr,
		hub:           hub,
		bookingClient: bookingClient,
		cacheTTL:      cacheTTL,
	}
}

func (uc *GeofenceCheckUseCase) Check(ctx context.Context, driverID, tripID uuid.UUID, lat, lng float64) {
	tripKey := tripID.String()

	// Load stops (with cache)
	stops, err := uc.loadStops(ctx, tripID)
	if err != nil || len(stops) == 0 {
		return
	}

	for _, stop := range stops {
		inside := geo.PointInCircle(lat, lng, stop.Lat, stop.Lng, stop.RadiusKm)

		key := geofenceKey{TripID: tripKey, StopID: stop.StopID.String()}
		prevVal, loaded := uc.prevState.Load(key)
		wasInside := loaded && prevVal.(bool)

		if inside == wasInside {
			continue // no state change
		}

		uc.prevState.Store(key, inside)

		var eventType domain.GeofenceEventType
		if inside {
			eventType = domain.GeofenceEnter
		} else {
			eventType = domain.GeofenceExit
		}

		now := time.Now()

		// Insert geofence event + outbox within tx
		tx, err := uc.txMgr.Begin(ctx)
		if err != nil {
			uc.log.Error("geofence tx begin failed", zap.Error(err))
			continue
		}

		evt := &domain.GeofenceEvent{
			DriverID:       driverID,
			TripInstanceID: tripID,
			StopID:         stop.StopID,
			EventType:      eventType,
			Lat:            lat,
			Lng:            lng,
			RecordedAt:     now,
		}
		if err := uc.geofenceRepo.Insert(ctx, tx, evt); err != nil {
			tx.Rollback(ctx)
			uc.log.Error("geofence insert failed", zap.Error(err))
			continue
		}

		outboxEvtType := "location.geofence_enter"
		if eventType == domain.GeofenceExit {
			outboxEvtType = "location.geofence_exit"
		}

		if err := uc.outboxRepo.Insert(ctx, tx, &domain.OutboxEvent{
			AggregateType: "trip",
			AggregateID:   tripID,
			EventType:     outboxEvtType,
			Payload: map[string]interface{}{
				"tripInstanceId": tripID.String(),
				"driverId":       driverID.String(),
				"stopId":         stop.StopID.String(),
				"eventType":      string(eventType),
				"lat":            lat,
				"lng":            lng,
				"timestamp":      now.Format(time.RFC3339),
			},
			Status: domain.OutboxPending,
		}); err != nil {
			tx.Rollback(ctx)
			uc.log.Error("geofence outbox insert failed", zap.Error(err))
			continue
		}

		if err := tx.Commit(ctx); err != nil {
			uc.log.Error("geofence tx commit failed", zap.Error(err))
			continue
		}

		metrics.GeofenceEvents.WithLabelValues(string(eventType), "stop").Inc()

		// Broadcast to WS
		uc.hub.Broadcast(tripKey, map[string]interface{}{
			"type": "geofence_event",
			"payload": map[string]interface{}{
				"stopId":    stop.StopID.String(),
				"eventType": string(eventType),
				"lat":       lat,
				"lng":       lng,
				"timestamp": now.Format(time.RFC3339),
			},
		})

		uc.log.Info("geofence event",
			zap.String("tripId", tripKey),
			zap.String("stopId", stop.StopID.String()),
			zap.String("eventType", string(eventType)),
		)
	}
}

func (uc *GeofenceCheckUseCase) loadStops(ctx context.Context, tripID uuid.UUID) ([]GeofenceStop, error) {
	key := tripID.String()

	if cached, ok := uc.stopCache.Load(key); ok {
		entry := cached.(stopCacheEntry)
		if time.Since(entry.cachedAt) < uc.cacheTTL {
			return entry.stops, nil
		}
	}

	stops, err := uc.bookingClient.GetTripStops(ctx, tripID)
	if err != nil {
		return nil, err
	}

	uc.stopCache.Store(key, stopCacheEntry{stops: stops, cachedAt: time.Now()})
	return stops, nil
}

// CleanupTrip removes cached state for a completed trip.
func (uc *GeofenceCheckUseCase) CleanupTrip(tripID string) {
	uc.stopCache.Delete(tripID)
	// Clean up prevState entries for this trip
	uc.prevState.Range(func(key, _ interface{}) bool {
		if k, ok := key.(geofenceKey); ok && k.TripID == tripID {
			uc.prevState.Delete(key)
		}
		return true
	})
}
