package usecase

import (
	"context"
	"time"

	"github.com/google/uuid"
	"github.com/ruky-app/location-service/internal/domain"
	"github.com/ruky-app/location-service/internal/geo"
	"github.com/ruky-app/location-service/internal/repository"
	locws "github.com/ruky-app/location-service/internal/websocket"
	"github.com/ruky-app/location-service/pkg/metrics"
	"go.uber.org/zap"
)

// PingReasonDriverNotAvailable is reported when a ping is accepted but the
// driver is not indexed because user-service has no availability marker.
const PingReasonDriverNotAvailable = "DRIVER_NOT_AVAILABLE"

type PingUseCase struct {
	log            *zap.Logger
	driverLocRepo  repository.DriverLocationRepository
	hub            *locws.Hub
	geofenceUC     *GeofenceCheckUseCase
	pingChan       chan<- *domain.LocationPing
	maxAccuracy    float64
	teleportSpeedH float64
	statusTTL      time.Duration
	// requireAvailability gates the geo-index on the user-service marker
	// driver:availability:{id}. Pings from drivers that are not online are
	// never indexed (they would otherwise become dispatchable again).
	requireAvailability bool
}

func NewPingUseCase(
	log *zap.Logger,
	driverLocRepo repository.DriverLocationRepository,
	hub *locws.Hub,
	geofenceUC *GeofenceCheckUseCase,
	pingChan chan<- *domain.LocationPing,
	maxAccuracy float64,
	teleportSpeedH float64,
	statusTTL time.Duration,
	requireAvailability bool,
) *PingUseCase {
	return &PingUseCase{
		log:                 log,
		driverLocRepo:       driverLocRepo,
		hub:                 hub,
		geofenceUC:          geofenceUC,
		pingChan:            pingChan,
		maxAccuracy:         maxAccuracy,
		teleportSpeedH:      teleportSpeedH,
		statusTTL:           statusTTL,
		requireAvailability: requireAvailability,
	}
}

type PingInput struct {
	DriverID          uuid.UUID
	TripInstanceID    *uuid.UUID
	Lat               float64
	Lng               float64
	Heading           float64
	Speed             float64
	Accuracy          float64
	CategoryID        *uuid.UUID
	VehiclePlate      string
	DispatchRequestID string
}

func (in PingInput) hasTripContext() bool {
	return in.TripInstanceID != nil || in.DispatchRequestID != ""
}

// PingResult tells the caller whether the ping made the driver dispatchable.
type PingResult struct {
	// Indexed is true when the driver was written to drivers:online / driver:status.
	Indexed bool
	// Reason explains why the ping was not indexed (empty when Indexed).
	Reason string
}

// Execute validates and processes a driver ping.
//
//   - Available driver: geo-index + status (TTL) + history + trip broadcast.
//   - Driver without driver:availability:{id} (offline in user-service): never
//     indexed. If the ping carries a trip / private-ride id it is still
//     recorded and broadcast so passengers keep seeing the vehicle (and the
//     GPS-timeout watcher sees the driver is back); otherwise it is dropped.
func (uc *PingUseCase) Execute(ctx context.Context, input PingInput) (PingResult, error) {
	// 1. Validate coordinates
	if input.Lat < -90 || input.Lat > 90 || input.Lng < -180 || input.Lng > 180 {
		metrics.PingValidationErrors.WithLabelValues("invalid_coordinates").Inc()
		return PingResult{}, domain.ErrInvalidCoordinates
	}

	// 2. Check accuracy
	if input.Accuracy > uc.maxAccuracy {
		metrics.PingValidationErrors.WithLabelValues("accuracy_too_low").Inc()
		return PingResult{}, domain.ErrAccuracyTooLow
	}

	// 3. Availability gate (user-service owns driver:availability:{id})
	if uc.requireAvailability {
		available, err := uc.driverLocRepo.IsAvailable(ctx, input.DriverID)
		if err != nil {
			uc.log.Error("availability check failed", zap.Error(err))
			return PingResult{}, domain.ErrInternal
		}
		if !available {
			return uc.handleUnavailable(input), nil
		}
	}

	// 4. Teleportation detection via previous status
	prevStatus, _ := uc.driverLocRepo.GetDriverStatus(ctx, input.DriverID)
	if prevStatus != nil {
		elapsed := time.Since(prevStatus.LastPingAt)
		if elapsed > 0 {
			distKm := geo.HaversineDistance(prevStatus.Lat, prevStatus.Lng, input.Lat, input.Lng)
			impliedSpeed := geo.SpeedKmH(distKm, elapsed)
			if impliedSpeed > uc.teleportSpeedH {
				metrics.TeleportationDetected.Inc()
				uc.log.Warn("teleportation detected",
					zap.String("driverId", input.DriverID.String()),
					zap.Float64("impliedSpeedKmH", impliedSpeed),
					zap.Float64("distKm", distKm),
				)
				return PingResult{}, domain.ErrTeleportationDetected
			}
		}
	}

	now := time.Now()

	// 5. GEOADD — update driver position in geo-index
	if err := uc.driverLocRepo.GeoAdd(ctx, input.DriverID, input.Lng, input.Lat); err != nil {
		uc.log.Error("GeoAdd failed", zap.Error(err))
		return PingResult{}, domain.ErrInternal
	}

	// 6. SET driver status with TTL (its categoryId feeds the nearby filter)
	status := statusFrom(input, now)
	if err := uc.driverLocRepo.SetDriverStatus(ctx, status); err != nil {
		uc.log.Error("SetDriverStatus failed", zap.Error(err))
		return PingResult{}, domain.ErrInternal
	}

	uc.record(ctx, input, status, now)
	return PingResult{Indexed: true}, nil
}

func (uc *PingUseCase) handleUnavailable(input PingInput) PingResult {
	metrics.PingValidationErrors.WithLabelValues("driver_not_available").Inc()
	result := PingResult{Indexed: false, Reason: PingReasonDriverNotAvailable}
	if !input.hasTripContext() {
		return result
	}
	// The driver is serving a trip although user-service marked them offline
	// (e.g. after a GPS gap): keep tracking it, but never make them dispatchable.
	now := time.Now()
	uc.record(context.Background(), input, statusFrom(input, now), now)
	return result
}

func statusFrom(input PingInput, now time.Time) *domain.DriverStatus {
	return &domain.DriverStatus{
		DriverID:          input.DriverID,
		Lat:               input.Lat,
		Lng:               input.Lng,
		Heading:           input.Heading,
		Speed:             input.Speed,
		TripInstanceID:    input.TripInstanceID,
		DispatchRequestID: input.DispatchRequestID,
		CategoryID:        input.CategoryID,
		VehiclePlate:      input.VehiclePlate,
		LastPingAt:        now,
	}
}

// record stores the last-seen snapshot, queues the ping for TimescaleDB and
// broadcasts it to the trip / dispatch WebSocket rooms.
func (uc *PingUseCase) record(ctx context.Context, input PingInput, status *domain.DriverStatus, now time.Time) {
	if err := uc.driverLocRepo.SetLastSeen(ctx, status); err != nil {
		uc.log.Warn("SetLastSeen failed", zap.String("driverId", input.DriverID.String()), zap.Error(err))
	}

	// Non-blocking send to ping channel for batch persistence
	ping := &domain.LocationPing{
		DriverID:       input.DriverID,
		TripInstanceID: input.TripInstanceID,
		Lat:            input.Lat,
		Lng:            input.Lng,
		Heading:        input.Heading,
		Speed:          input.Speed,
		Accuracy:       input.Accuracy,
		RecordedAt:     now,
	}
	select {
	case uc.pingChan <- ping:
	default:
		metrics.PingDropped.Inc()
		uc.log.Warn("ping channel full, dropping ping",
			zap.String("driverId", input.DriverID.String()),
		)
	}

	metrics.PingReceived.Inc()

	update := map[string]interface{}{
		"type": "location_update",
		"payload": map[string]interface{}{
			"driverId":  input.DriverID.String(),
			"lat":       input.Lat,
			"lng":       input.Lng,
			"heading":   input.Heading,
			"speed":     input.Speed,
			"timestamp": now.Format(time.RFC3339),
		},
	}

	// Trip active: broadcast to the trip room + geofence check
	if input.TripInstanceID != nil {
		if uc.hub != nil {
			uc.hub.Broadcast(input.TripInstanceID.String(), update)
		}
		if uc.geofenceUC != nil {
			// Detached context: the request context is recycled once the handler returns.
			driverID, tripID, lat, lng := input.DriverID, *input.TripInstanceID, input.Lat, input.Lng
			go func() {
				gctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
				defer cancel()
				uc.geofenceUC.Check(gctx, driverID, tripID, lat, lng)
			}()
		}
	}

	// Private ride: broadcast to the dispatch room
	if input.DispatchRequestID != "" && uc.hub != nil {
		uc.hub.Broadcast("dispatch:"+input.DispatchRequestID, update)
	}
}
