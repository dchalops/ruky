package usecase

import (
	"context"
	"math"
	"sort"
	"time"

	"github.com/google/uuid"
	"github.com/ruky-ec/dispatch-service/internal/client"
	"github.com/ruky-ec/dispatch-service/internal/config"
	"github.com/ruky-ec/dispatch-service/internal/domain"
	"github.com/ruky-ec/dispatch-service/internal/repository"
	"github.com/shopspring/decimal"
	"go.uber.org/zap"
)

// ScoredDriver represents a candidate driver with a computed dispatch score.
type ScoredDriver struct {
	client.NearbyDriver
	Score            float64
	PickupETASeconds int
}

type asyncDispatchUseCase struct {
	cfg            *config.Config
	log            *zap.Logger
	requestRepo    repository.RequestRepository
	offerRepo      repository.OfferRepository
	stateLogRepo   repository.StateLogRepository
	outboxRepo     repository.OutboxRepository
	txMgr          repository.TxManager
	locationClient client.LocationClient
	hub            Broadcaster
	settings       client.SettingsClient // admin-editable search window
	now            func() time.Time
	sleep          func(time.Duration)
}

func (uc *asyncDispatchUseCase) setSettings(s client.SettingsClient) { uc.settings = s }

// searchWindow: how long a request keeps looking for a driver before it is
// cancelled (admin parameter DISPATCH_SEARCH_WINDOW_MINUTES, default 5 min).
func (uc *asyncDispatchUseCase) searchWindow(ctx context.Context) time.Duration {
	if uc.settings != nil {
		if w := uc.settings.SearchWindow(ctx); w > 0 {
			return w
		}
	}
	if uc.cfg.SearchWindowDefault > 0 {
		return uc.cfg.SearchWindowDefault
	}
	return 5 * time.Minute
}

// searchRadiusKm grows quickly while nobody accepts: base radius the first
// 20 s, x2 until the first minute, then x3 (5 → 10 → 15 km by default).
func searchRadiusKm(cfg *config.Config, elapsed time.Duration) float64 {
	base := cfg.MaxSearchRadiusKm
	if base <= 0 {
		base = 5
	}
	switch {
	case elapsed < 20*time.Second:
		return base
	case elapsed < time.Minute:
		return base * 2
	default:
		return base * 3
	}
}

// maxSearchRadiusKm is the widest radius the search reaches.
func maxSearchRadiusKm(cfg *config.Config) float64 {
	return searchRadiusKm(cfg, time.Hour)
}

// SearchStart is when the search of a SEARCHING request began: the scheduled
// activation (pickup - lead) or its creation.
func SearchStart(cfg *config.Config, r *domain.DispatchRequest) time.Time {
	if r.ScheduledAt != nil {
		return r.ScheduledAt.Add(-time.Duration(cfg.ScheduledLeadMinutes) * time.Minute)
	}
	return r.CreatedAt
}

// ResumeSearching restarts the search of requests left SEARCHING by a
// restart (the loop lives in memory): within their window they keep
// searching, past it they are cancelled (NO_DRIVERS_AVAILABLE, no fee).
func (uc *asyncDispatchUseCase) ResumeSearching(ctx context.Context) int {
	reqs, _, err := uc.requestRepo.List(ctx, repository.RequestListFilter{
		Statuses: []domain.DispatchRequestStatus{domain.StatusSearching},
		Limit:    200,
	})
	if err != nil {
		uc.log.Error("resume searching: list failed", zap.Error(err))
		return 0
	}
	for _, r := range reqs {
		go uc.runFrom(context.Background(), r.ID, SearchStart(uc.cfg, r))
	}
	if len(reqs) > 0 {
		uc.log.Info("resumed searching requests", zap.Int("count", len(reqs)))
	}
	return len(reqs)
}

func NewAsyncDispatchUseCase(
	cfg *config.Config,
	log *zap.Logger,
	requestRepo repository.RequestRepository,
	offerRepo repository.OfferRepository,
	stateLogRepo repository.StateLogRepository,
	outboxRepo repository.OutboxRepository,
	txMgr repository.TxManager,
	locationClient client.LocationClient,
	hub Broadcaster,
) AsyncDispatchUseCase {
	return &asyncDispatchUseCase{
		cfg:            cfg,
		log:            log,
		requestRepo:    requestRepo,
		offerRepo:      offerRepo,
		stateLogRepo:   stateLogRepo,
		outboxRepo:     outboxRepo,
		txMgr:          txMgr,
		locationClient: locationClient,
		hub:            hub,
	}
}

// Run executes the core dispatch algorithm. Called as a goroutine.
//
// Offers are sent sequentially to the best-scored candidates. Assignment itself
// happens synchronously in RespondOfferUseCase when the driver accepts; this loop
// only observes the offer outcome and stops once the request leaves SEARCHING.
func (uc *asyncDispatchUseCase) Run(ctx context.Context, requestID uuid.UUID) {
	uc.runFrom(ctx, requestID, uc.clock())
}

func (uc *asyncDispatchUseCase) clock() time.Time {
	if uc.now != nil {
		return uc.now()
	}
	return time.Now()
}

func (uc *asyncDispatchUseCase) pause(d time.Duration) {
	if uc.sleep != nil {
		uc.sleep(d)
		return
	}
	time.Sleep(d)
}

// runFrom searches until a driver accepts or the search window (counted from
// start) is over; then the request is cancelled with no fee.
func (uc *asyncDispatchUseCase) runFrom(ctx context.Context, requestID uuid.UUID, start time.Time) {
	deadline := start.Add(uc.searchWindow(ctx))
	uc.log.Info("async dispatch started",
		zap.String("requestId", requestID.String()),
		zap.Time("deadline", deadline))

	// Fetch request details
	request, err := uc.requestRepo.GetByID(ctx, requestID)
	if err != nil || request == nil {
		uc.log.Error("failed to get request for dispatch", zap.Error(err))
		return
	}

	// If request is no longer SEARCHING, bail out
	if request.Status != domain.StatusSearching {
		uc.log.Info("request no longer searching, aborting dispatch",
			zap.String("requestId", requestID.String()),
			zap.String("status", string(request.Status)))
		return
	}

	for attempt := 1; uc.clock().Before(deadline); attempt++ {
		radius := searchRadiusKm(uc.cfg, uc.clock().Sub(start))
		uc.log.Info("dispatch attempt",
			zap.String("requestId", requestID.String()),
			zap.Int("attempt", attempt),
			zap.Float64("radiusKm", radius),
		)

		if !uc.stillSearching(ctx, requestID) {
			uc.log.Info("request status changed, aborting dispatch")
			return
		}

		// Get nearby candidates
		candidates, err := uc.locationClient.GetNearbyDrivers(
			ctx, request.OriginLat, request.OriginLng,
			radius, 20, nil,
		)
		if err != nil {
			uc.log.Warn("failed to get nearby drivers", zap.Error(err), zap.Int("attempt", attempt))
			uc.pause(time.Duration(uc.cfg.DispatchRetryDelaySec) * time.Second)
			continue
		}

		if len(candidates) == 0 {
			uc.log.Info("no candidates found", zap.Int("attempt", attempt))
			uc.pause(time.Duration(uc.cfg.DispatchRetryDelaySec) * time.Second)
			continue
		}

		// Score and sort candidates
		scored := uc.scoreCandidates(candidates, request)
		sort.Slice(scored, func(i, j int) bool {
			return scored[i].Score > scored[j].Score
		})

		for _, candidate := range scored {
			// Re-check before every offer: the passenger may have cancelled while
			// the previous candidate was deciding.
			if !uc.stillSearching(ctx, requestID) {
				uc.log.Info("request no longer searching, stopping offers",
					zap.String("requestId", requestID.String()))
				return
			}

			// Skip drivers who already answered (rejected / backed out) or have
			// it pending. One who let it expire without answering (missed the
			// alert) gets it again on a later round.
			existing, _ := uc.offerRepo.GetByRequestAndDriver(ctx, requestID, candidate.DriverID)
			if existing != nil && existing.Status != domain.OfferStatusExpired {
				continue
			}

			// Create offer
			offer := &domain.DispatchOffer{
				RequestID:        requestID,
				DriverID:         candidate.DriverID,
				Score:            candidate.Score,
				PickupETASeconds: candidate.PickupETASeconds,
				Status:           domain.OfferStatusPending,
				ExpiresAt:        time.Now().Add(time.Duration(uc.cfg.OfferTimeoutSeconds) * time.Second),
			}

			tx, err := uc.txMgr.Begin(ctx)
			if err != nil {
				uc.log.Error("failed to begin tx for offer", zap.Error(err))
				continue
			}

			if err := uc.offerRepo.Create(ctx, tx, offer); err != nil {
				tx.Rollback(ctx)
				uc.log.Error("failed to create offer", zap.Error(err))
				continue
			}

			// Insert outbox event for new offer (consumed to push the offer to the driver)
			outboxEvt := &domain.OutboxEvent{
				AggregateType: domain.AggregateDispatchOffer,
				AggregateID:   offer.ID,
				EventType:     domain.EventNewOffer,
				Payload: map[string]interface{}{
					"offer_id":           offer.ID.String(),
					"request_id":         requestID.String(),
					"driver_id":          candidate.DriverID.String(),
					"passenger_id":       request.PassengerID.String(),
					"score":              candidate.Score,
					"pickup_eta_seconds": candidate.PickupETASeconds,
					"pickup_lat":         request.OriginLat,
					"pickup_lng":         request.OriginLng,
					"dest_lat":           request.DestLat,
					"dest_lng":           request.DestLng,
					"pickup_address":     request.OriginAddress,
					"dest_address":       request.DestAddress,
					"estimated_fare":     money(request.Fare),
					"currency":           request.Currency,
					"distance_km":        request.DistanceKm,
					"timeout_seconds":    uc.cfg.OfferTimeoutSeconds,
					"expires_at":         rfc3339(offer.ExpiresAt),
				},
			}
			if err := uc.outboxRepo.Insert(ctx, tx, outboxEvt); err != nil {
				tx.Rollback(ctx)
				uc.log.Error("failed to insert offer outbox event", zap.Error(err))
				continue
			}

			if err := tx.Commit(ctx); err != nil {
				uc.log.Error("failed to commit offer tx", zap.Error(err))
				continue
			}

			// Broadcast WS event: an offer was sent to a candidate (still SEARCHING)
			uc.hub.Broadcast(requestID.String(), wsMessage(domain.WSDriverFound, requestID, domain.StatusSearching, map[string]interface{}{
				"offer_id":           offer.ID.String(),
				"driver_id":          candidate.DriverID.String(),
				"pickup_eta_seconds": candidate.PickupETASeconds,
			}))

			// Wait for response (poll DB every 1s for OfferTimeoutSeconds)
			accepted := uc.waitForResponse(ctx, offer.ID, time.Duration(uc.cfg.OfferTimeoutSeconds)*time.Second)

			if accepted {
				// Assignment, state log, outbox event and DRIVER_ACCEPTED broadcast
				// were done atomically by RespondOfferUseCase.
				uc.log.Info("offer accepted, dispatch loop finished",
					zap.String("requestId", requestID.String()),
					zap.String("driverId", candidate.DriverID.String()),
				)
				return
			}

			// Offer timed out: expire it if still pending
			expTx, err := uc.txMgr.Begin(ctx)
			if err == nil {
				_, _ = uc.offerRepo.RespondIfPending(ctx, expTx, offer.ID, domain.OfferStatusExpired, nil)
				_ = expTx.Commit(ctx)
			}
		}

		// Wait before next attempt round
		uc.pause(time.Duration(uc.cfg.DispatchRetryDelaySec) * time.Second)
	}

	// Search window over and nobody accepted — cancel the request (no fee)
	uc.log.Warn("search window over, no driver accepted", zap.String("requestId", requestID.String()))
	uc.cancelNoDrivers(ctx, requestID)
}

func (uc *asyncDispatchUseCase) stillSearching(ctx context.Context, requestID uuid.UUID) bool {
	current, err := uc.requestRepo.GetByID(ctx, requestID)
	return err == nil && current != nil && current.Status == domain.StatusSearching
}

// cancelNoDrivers moves a still-SEARCHING request to CANCELLED (SYSTEM, no fee).
func (uc *asyncDispatchUseCase) cancelNoDrivers(ctx context.Context, requestID uuid.UUID) {
	const reason = "NO_DRIVERS_AVAILABLE"

	cancelTx, err := uc.txMgr.Begin(ctx)
	if err != nil {
		uc.log.Error("failed to begin cancel tx", zap.Error(err))
		return
	}
	defer cancelTx.Rollback(ctx)

	request, err := uc.requestRepo.GetByIDForUpdate(ctx, cancelTx, requestID)
	if err != nil || request == nil {
		uc.log.Error("failed to lock request for cancellation", zap.Error(err))
		return
	}
	if request.Status != domain.StatusSearching {
		return // accepted or cancelled meanwhile
	}

	now := time.Now()
	cancelFields := map[string]interface{}{
		"cancel_reason":    reason,
		"cancelled_by":     domain.ActorSystem,
		"cancellation_fee": decimal.Zero,
		"cancelled_at":     now,
	}
	if err := uc.requestRepo.UpdateStatus(ctx, cancelTx, requestID, domain.StatusCancelled, cancelFields); err != nil {
		uc.log.Error("failed to cancel request", zap.Error(err))
		return
	}

	fromStatus := string(domain.StatusSearching)
	_ = uc.stateLogRepo.Insert(ctx, cancelTx, &domain.DispatchStateLog{
		RequestID:   requestID,
		FromStatus:  &fromStatus,
		ToStatus:    string(domain.StatusCancelled),
		TriggeredBy: domain.ActorSystem,
		Metadata:    map[string]interface{}{"reason": reason},
	})

	_ = uc.outboxRepo.Insert(ctx, cancelTx, &domain.OutboxEvent{
		AggregateType: domain.AggregateDispatchRequest,
		AggregateID:   requestID,
		EventType:     domain.EventCancelled,
		Payload: map[string]interface{}{
			"request_id":       requestID.String(),
			"passenger_id":     request.PassengerID.String(),
			"driver_id":        nil,
			"reason":           reason,
			"cancelled_by":     domain.ActorSystem,
			"previous_status":  string(domain.StatusSearching),
			"cancellation_fee": money(decimal.Zero),
			"currency":         request.Currency,
			"no_show":          false,
			"cancelled_at":     rfc3339(now),
		},
	})

	if err := cancelTx.Commit(ctx); err != nil {
		uc.log.Error("failed to commit cancellation", zap.Error(err))
		return
	}

	uc.hub.Broadcast(requestID.String(), wsMessage(domain.WSCancelled, requestID, domain.StatusCancelled, map[string]interface{}{
		"reason":           reason,
		"cancelled_by":     domain.ActorSystem,
		"cancellation_fee": 0.0,
	}))
}

// waitForResponse polls the database every 1 second for the offer status.
// Returns true if the offer was accepted.
func (uc *asyncDispatchUseCase) waitForResponse(ctx context.Context, offerID uuid.UUID, timeout time.Duration) bool {
	deadline := time.Now().Add(timeout)
	ticker := time.NewTicker(1 * time.Second)
	defer ticker.Stop()

	for {
		select {
		case <-ctx.Done():
			return false
		case <-ticker.C:
			if time.Now().After(deadline) {
				return false
			}

			offer, err := uc.offerRepo.GetByID(ctx, offerID)
			if err != nil || offer == nil {
				return false
			}

			switch offer.Status {
			case domain.OfferStatusAccepted:
				return true
			case domain.OfferStatusRejected, domain.OfferStatusExpired:
				return false
			case domain.OfferStatusPending:
				// Keep waiting
				continue
			}
		}
	}
}

// scoreCandidates computes a multi-factor dispatch score for each candidate.
// score = 0.5*(1/pickup_eta) + 0.2*rating + 0.2*(1/recent_rejections) + 0.1*direction_compatibility
func (uc *asyncDispatchUseCase) scoreCandidates(candidates []client.NearbyDriver, req *domain.DispatchRequest) []ScoredDriver {
	scored := make([]ScoredDriver, 0, len(candidates))

	for _, c := range candidates {
		// Pickup ETA estimation: distance_km / 30 km/h * 3600
		etaSeconds := int(c.DistanceKm / 30.0 * 3600.0)
		if etaSeconds < 60 {
			etaSeconds = 60
		}

		// Proximity score: closer is better (normalized 0-1)
		proximityScore := 1.0 / (1.0 + c.DistanceKm)

		// Rating placeholder (0.8 default — would come from driver profile)
		ratingScore := 0.8

		// Rejection rate placeholder (low is good — would come from analytics)
		rejectionScore := 0.9

		// Direction compatibility: how aligned is the driver's heading with pickup direction
		directionScore := computeDirectionScore(c.Lat, c.Lng, c.Heading, req.OriginLat, req.OriginLng)

		score := 0.5*proximityScore + 0.2*ratingScore + 0.2*rejectionScore + 0.1*directionScore

		scored = append(scored, ScoredDriver{
			NearbyDriver:     c,
			Score:            math.Round(score*100) / 100,
			PickupETASeconds: etaSeconds,
		})
	}

	return scored
}

// computeDirectionScore calculates how well the driver's heading aligns with the direction to pickup.
// Returns a value between 0 and 1.
func computeDirectionScore(driverLat, driverLng, heading, pickupLat, pickupLng float64) float64 {
	// Calculate bearing from driver to pickup
	dLng := (pickupLng - driverLng) * math.Pi / 180.0
	driverLatRad := driverLat * math.Pi / 180.0
	pickupLatRad := pickupLat * math.Pi / 180.0

	y := math.Sin(dLng) * math.Cos(pickupLatRad)
	x := math.Cos(driverLatRad)*math.Sin(pickupLatRad) - math.Sin(driverLatRad)*math.Cos(pickupLatRad)*math.Cos(dLng)
	bearing := math.Atan2(y, x) * 180.0 / math.Pi

	if bearing < 0 {
		bearing += 360
	}

	// Angle difference
	diff := math.Abs(bearing - heading)
	if diff > 180 {
		diff = 360 - diff
	}

	// Normalize: 0 degrees diff = 1.0 score, 180 degrees diff = 0.0
	return 1.0 - (diff / 180.0)
}
