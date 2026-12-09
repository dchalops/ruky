package usecase

import (
	"context"
	"time"

	"github.com/google/uuid"
	"github.com/ruky-ec/dispatch-service/internal/client"
	"github.com/ruky-ec/dispatch-service/internal/config"
	"github.com/ruky-ec/dispatch-service/internal/domain"
	"github.com/ruky-ec/dispatch-service/internal/repository"
	"github.com/ruky-ec/dispatch-service/internal/transport/http/dto"
	"github.com/shopspring/decimal"
	"go.uber.org/zap"
)

type createQuoteUseCase struct {
	cfg            *config.Config
	log            *zap.Logger
	quoteRepo      repository.QuoteRepository
	txMgr          repository.TxManager
	pricingClient  client.PricingClient
	locationClient client.LocationClient
	settings       client.SettingsClient
}

func (uc *createQuoteUseCase) setSettings(s client.SettingsClient) { uc.settings = s }

func NewCreateQuoteUseCase(
	cfg *config.Config,
	log *zap.Logger,
	quoteRepo repository.QuoteRepository,
	txMgr repository.TxManager,
	pricingClient client.PricingClient,
	locationClient client.LocationClient,
) CreateQuoteUseCase {
	return &createQuoteUseCase{
		cfg:            cfg,
		log:            log,
		quoteRepo:      quoteRepo,
		txMgr:          txMgr,
		pricingClient:  pricingClient,
		locationClient: locationClient,
	}
}

// Execute quotes a private ride. On-demand quotes need a nearby driver now
// (pickup ETA). Scheduled quotes (req.ScheduledAt) are priced for the pickup
// time and do not require drivers online yet; the ETA is informative only.
func (uc *createQuoteUseCase) Execute(ctx context.Context, userID uuid.UUID, req *dto.QuoteRequest) (*domain.DispatchQuote, error) {
	now := time.Now()
	scheduledAt, err := parseSchedule(req.ScheduledAt, now, uc.cfg.ScheduledMinAdvance, uc.cfg.ScheduledMaxAdvance)
	if err != nil {
		return nil, err
	}

	// 1. Get nearby drivers for pickup ETA
	var categoryID *uuid.UUID
	if req.CategoryID != "" {
		parsed, err := uuid.Parse(req.CategoryID)
		if err == nil {
			categoryID = &parsed
		}
	}

	// Any online driver can take a private ride (the dispatch search does not
	// filter by category either); the category only prices the quote. With no
	// driver nearby the ride can still be requested: the search keeps going
	// (growing radius) for the admin-configured window.
	drivers, err := uc.locationClient.GetNearbyDrivers(ctx, req.OriginLat, req.OriginLng, maxSearchRadiusKm(uc.cfg), 5, nil)
	if err != nil {
		uc.log.Warn("failed to get nearby drivers for ETA", zap.Error(err))
	}

	// Nearest driver ETA (simple estimation: distance_km / 30 km/h * 3600)
	pickupETASeconds := 0
	if len(drivers) > 0 {
		pickupETASeconds = int(drivers[0].DistanceKm / 30.0 * 3600.0)
		if pickupETASeconds < 60 {
			pickupETASeconds = 60
		}
	}

	priceAt := now
	if scheduledAt != nil {
		priceAt = *scheduledAt // night surcharge / holidays of the pickup time
	}

	// 2. Call pricing service for fare
	pricingReq := &client.QuoteRequest{
		OriginLat:  req.OriginLat,
		OriginLng:  req.OriginLng,
		DestLat:    req.DestLat,
		DestLng:    req.DestLng,
		CategoryID: categoryID,
		DateTime:   priceAt.UTC().Format(time.RFC3339),
	}

	pricingResp, err := uc.pricingClient.GetPrivateQuote(ctx, pricingReq)
	if err != nil {
		uc.log.Error("pricing service call failed", zap.Error(err))
		return nil, pricingError(err)
	}

	// 3. Create quote
	quote := &domain.DispatchQuote{
		PassengerID:      userID,
		OriginLat:        req.OriginLat,
		OriginLng:        req.OriginLng,
		DestLat:          req.DestLat,
		DestLng:          req.DestLng,
		DistanceKm:       pricingResp.DistanceKm,
		DurationSeconds:  pricingResp.DurationSeconds,
		PickupETASeconds: pickupETASeconds,
		Fare:             pricingResp.Fare,
		Currency:         pricingResp.Currency,
		SurgeMultiplier:  pricingResp.SurgeMultiplier,
		FareBreakdown: domain.FareBreakdown{
			BaseFare:       pricingResp.Breakdown.BaseFare,
			PerKmCharge:    pricingResp.Breakdown.PerKmCharge,
			PerMinCharge:   pricingResp.Breakdown.PerMinCharge,
			SurgeCharge:    pricingResp.Breakdown.SurgeCharge,
			NightSurcharge: pricingResp.Breakdown.NightSurcharge,
			AirportFee:     pricingResp.Breakdown.AirportFee,
			PlatformFee:    pricingResp.Breakdown.PlatformFee,
		},
		CategoryID:  categoryID,
		ScheduledAt: scheduledAt,
		ExpiresAt:   time.Now().Add(time.Duration(uc.cfg.QuoteExpirySeconds) * time.Second),
	}

	if quote.Currency == "" {
		quote.Currency = "USD"
	}
	if quote.SurgeMultiplier.IsZero() {
		quote.SurgeMultiplier = decimal.NewFromInt(1)
	}

	tx, err := uc.txMgr.Begin(ctx)
	if err != nil {
		return nil, domain.ErrInternal
	}
	defer tx.Rollback(ctx)

	if err := uc.quoteRepo.Create(ctx, tx, quote); err != nil {
		uc.log.Error("failed to create quote", zap.Error(err))
		return nil, domain.ErrInternal
	}

	if err := tx.Commit(ctx); err != nil {
		return nil, domain.ErrInternal
	}

	quote.DriversNearby = len(drivers)
	if uc.settings != nil {
		quote.SearchWindowMinutes = int(uc.settings.SearchWindow(ctx) / time.Minute)
	} else {
		quote.SearchWindowMinutes = int(uc.cfg.SearchWindowDefault / time.Minute)
	}
	uc.log.Info("quote created",
		zap.String("quoteId", quote.ID.String()),
		zap.String("userId", userID.String()),
		zap.String("fare", quote.Fare.String()),
	)

	return quote, nil
}
