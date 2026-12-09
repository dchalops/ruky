package usecase

import (
	"context"
	"crypto/sha256"
	"encoding/json"
	"fmt"
	"time"

	"github.com/google/uuid"
	"github.com/shopspring/decimal"
	"go.uber.org/zap"

	"github.com/ruky-app/pricing-service/internal/config"
	"github.com/ruky-app/pricing-service/internal/domain"
	"github.com/ruky-app/pricing-service/internal/geo"
	"github.com/ruky-app/pricing-service/internal/repository"
	"github.com/ruky-app/pricing-service/internal/repository/redis"
)

// ── External client interface ──────────────────────────────────────

// DirectionsResult holds the response returned by the Mapbox directions API.
type DirectionsResult struct {
	DistanceMeters  float64     `json:"distanceMeters"`
	DurationSeconds float64     `json:"durationSeconds"`
	Geometry        interface{} `json:"geometry"`
}

// MapboxClient abstracts calls to the Mapbox Directions API.
type MapboxClient interface {
	GetDirections(ctx context.Context, originLat, originLng, destLat, destLng float64) (*DirectionsResult, error)
}

// ── Private pricing rule ───────────────────────────────────────────

// PrivatePricingRule groups the parameters used by the private-ride pricing
// algorithm (Section 7). The catalog client supplies this data.
type PrivatePricingRule struct {
	ID       uuid.UUID       `json:"id"`
	BaseFare decimal.Decimal `json:"baseFare"`
	PerKm    decimal.Decimal `json:"perKm"`
	PerMin   decimal.Decimal `json:"perMin"`
	MinFare  decimal.Decimal `json:"minFare"`
	// NightSurchargePct is a fraction of the fare (0.25 = 25%) added
	// 22:00–06:00 America/Guayaquil.
	NightSurchargePct decimal.Decimal `json:"nightSurchargePct"`
	// AirportFee is a flat amount added when origin or destination is at an
	// airport (AirportZones).
	AirportFee         decimal.Decimal `json:"airportFee"`
	AirportZones       []AirportZone   `json:"airportZones"`
	SurgeCap           decimal.Decimal `json:"surgeCap"`
	CategoryMultiplier decimal.Decimal `json:"categoryMultiplier"`
	PlatformPct        decimal.Decimal `json:"platformPct"`
}

// PrivateCatalogClient extends catalog access with methods specific to the
// private-ride flow. Implementations may share the same underlying HTTP
// client with CatalogClient.
type PrivateCatalogClient interface {
	GetOperatingZones(ctx context.Context) ([]repository.OperatingZone, error)
	GetSurgeZones(ctx context.Context) ([]repository.SurgeZone, error)
	GetPrivatePricingRule(ctx context.Context, categoryID uuid.UUID, zoneID uuid.UUID, date time.Time) (*PrivatePricingRule, error)
}

// ── Input ──────────────────────────────────────────────────────────

// PrivateQuoteInput carries the data needed to compute a private (on-demand)
// fare quote.
type PrivateQuoteInput struct {
	OriginLat         float64   `json:"originLat" validate:"required"`
	OriginLng         float64   `json:"originLng" validate:"required"`
	DestLat           float64   `json:"destLat" validate:"required"`
	DestLng           float64   `json:"destLng" validate:"required"`
	CategoryID        uuid.UUID `json:"categoryId" validate:"required"`
	DateTimeRequested time.Time `json:"dateTimeRequested" validate:"required"`
}

// ── Use Case ───────────────────────────────────────────────────────

// PrivateQuoteUseCase computes on-demand point-to-point fare quotes following
// the pricing algorithm defined in Section 7 of the pricing specification.
type PrivateQuoteUseCase struct {
	cfg           *config.Config
	log           *zap.Logger
	quoteRepo     repository.FareQuoteRepository
	outboxRepo    repository.OutboxRepository
	txMgr         repository.TxManager
	cache         *redis.PricingRuleCache
	mapboxClient  MapboxClient
	catalogClient PrivateCatalogClient
}

// NewPrivateQuoteUseCase builds a PrivateQuoteUseCase with all required
// dependencies injected.
func NewPrivateQuoteUseCase(
	cfg *config.Config,
	log *zap.Logger,
	quoteRepo repository.FareQuoteRepository,
	outboxRepo repository.OutboxRepository,
	txMgr repository.TxManager,
	cache *redis.PricingRuleCache,
	mapboxClient MapboxClient,
	catalogClient PrivateCatalogClient,
) *PrivateQuoteUseCase {
	return &PrivateQuoteUseCase{
		cfg:           cfg,
		log:           log,
		quoteRepo:     quoteRepo,
		outboxRepo:    outboxRepo,
		txMgr:         txMgr,
		cache:         cache,
		mapboxClient:  mapboxClient,
		catalogClient: catalogClient,
	}
}

// Execute runs the private-ride pricing algorithm and persists the resulting
// fare quote. All arithmetic uses shopspring/decimal.
func (uc *PrivateQuoteUseCase) Execute(ctx context.Context, in PrivateQuoteInput) (*domain.FareQuote, error) {

	// ── STEP 1: Validate origin inside an operating zone ───────
	zones, err := uc.catalogClient.GetOperatingZones(ctx)
	if err != nil {
		return nil, fmt.Errorf("get operating zones: %w", err)
	}

	var originZoneID *uuid.UUID
	for _, z := range zones {
		if z.Active && geo.PointInPolygon(in.OriginLat, in.OriginLng, z.Polygon) {
			id := z.ID
			originZoneID = &id
			break
		}
	}
	if originZoneID == nil {
		return nil, domain.ErrOriginOutsideZone
	}

	// ── STEP 2: Validate destination inside an operating zone ──
	destInZone := false
	for _, z := range zones {
		if z.Active && geo.PointInPolygon(in.DestLat, in.DestLng, z.Polygon) {
			destInZone = true
			break
		}
	}
	if !destInZone {
		return nil, domain.ErrDestOutsideZone
	}

	// ── STEP 3: Mapbox Directions (with geohash-based cache) ───
	originGH := geo.Encode(in.OriginLat, in.OriginLng, 7)
	destGH := geo.Encode(in.DestLat, in.DestLng, 7)

	var directions *DirectionsResult

	cachedRoute, cacheErr := uc.cache.GetMapboxRoute(ctx, originGH, destGH)
	if cacheErr == nil && cachedRoute != nil {
		if err := json.Unmarshal(cachedRoute, &directions); err != nil {
			directions = nil // fallback to live call
		}
	}

	if directions == nil {
		directions, err = uc.mapboxClient.GetDirections(ctx, in.OriginLat, in.OriginLng, in.DestLat, in.DestLng)
		if err != nil {
			uc.log.Error("mapbox directions call failed", zap.Error(err))
			return nil, domain.ErrMapboxError
		}

		routeJSON, _ := json.Marshal(directions)
		_ = uc.cache.SetMapboxRoute(ctx, originGH, destGH, routeJSON)
	}

	distanceKm := decimal.NewFromFloat(directions.DistanceMeters / 1000.0)
	durationMin := decimal.NewFromFloat(directions.DurationSeconds / 60.0)

	// ── STEP 4: Obtain private pricing rule ────────────────────
	rule, err := uc.catalogClient.GetPrivatePricingRule(ctx, in.CategoryID, *originZoneID, in.DateTimeRequested)
	if err != nil {
		return nil, err
	}
	if rule == nil {
		return nil, domain.ErrNoPricingRule
	}

	// ── STEP 5: Surge multiplier (origin inside an active surge zone) ─
	surgeMult := decimal.NewFromFloat(1.00)

	surgeZones, err := uc.catalogClient.GetSurgeZones(ctx)
	if err != nil {
		uc.log.Warn("failed to fetch surge zones, defaulting to 1.00", zap.Error(err))
	} else {
		now := time.Now().UTC()
		for _, sz := range surgeZones {
			if sz.ExpiresAt.Before(now) {
				continue
			}
			if geo.PointInPolygon(in.OriginLat, in.OriginLng, sz.Polygon) {
				if sz.Multiplier.GreaterThan(surgeMult) {
					surgeMult = sz.Multiplier
				}
			}
		}
		// Cap the surge multiplier.
		if !rule.SurgeCap.IsZero() && surgeMult.GreaterThan(rule.SurgeCap) {
			surgeMult = rule.SurgeCap
		}
	}

	// ── STEPS 6-10: formula, category multiplier, night surcharge
	// (22:00–06:00 Quito), airport fee, final minimum and rounding ──
	night := IsNightTime(in.DateTimeRequested)
	airport := IsAirportPoint(in.OriginLat, in.OriginLng, rule.AirportZones, zones) ||
		IsAirportPoint(in.DestLat, in.DestLng, rule.AirportZones, zones)

	pf := ComputePrivateFare(rule, distanceKm, durationMin, surgeMult, night, airport)
	fare := pf.Fare

	// ── STEP 11: Platform / driver split ───────────────────────
	platformPct := rule.PlatformPct
	if platformPct.IsZero() {
		platformPct = decimal.NewFromFloat(uc.cfg.PlatformFeePct)
	}
	platformFee := fare.Mul(platformPct).Round(2)
	driverEarning := fare.Sub(platformFee)

	// ── STEP 12: Build FareQuote entity ────────────────────────
	quoteID := uuid.New()
	now := time.Now().UTC()
	expiresAt := now.Add(90 * time.Second) // on-demand: 90s validity

	inputHash := hashPrivateInput(in)

	breakdown := map[string]interface{}{
		"baseFare":           rule.BaseFare.StringFixed(2),
		"distanceKm":         distanceKm.Round(2).StringFixed(2),
		"distanceCharge":     pf.DistanceCharge.Round(2).StringFixed(2),
		"durationMin":        durationMin.Round(1).String(),
		"timeCharge":         pf.TimeCharge.Round(2).StringFixed(2),
		"surgeMultiplier":    pf.SurgeMultiplier.StringFixed(2),
		"categoryMultiplier": pf.CategoryMultiplier.StringFixed(2),
		"nightSurcharge":     pf.NightSurcharge.StringFixed(2),
		"nightSurchargePct":  rule.NightSurchargePct.Mul(decimal.NewFromInt(100)).Round(2).String(),
		"isNight":            night,
		"airportFee":         pf.AirportFee.StringFixed(2),
		"isAirport":          airport,
		"platformFee":        platformFee.StringFixed(2),
		"driverEarning":      driverEarning.StringFixed(2),
	}

	quote := &domain.FareQuote{
		ID:          quoteID,
		QuoteType:   domain.QuotePrivate,
		InputHash:   inputHash,
		OriginLat:   &in.OriginLat,
		OriginLng:   &in.OriginLng,
		DestLat:     &in.DestLat,
		DestLng:     &in.DestLng,
		Seats:       1,
		FarePerSeat: fare,
		TotalFare:   fare,
		Currency:    "USD",
		Breakdown:   breakdown,
		ExpiresAt:   expiresAt,
		CreatedAt:   now,
	}

	// ── STEP 13: Persist in transaction ────────────────────────
	tx, txErr := uc.txMgr.Begin(ctx)
	if txErr != nil {
		return nil, fmt.Errorf("begin tx: %w", txErr)
	}
	defer func() { _ = tx.Rollback(ctx) }()

	if err := uc.quoteRepo.Insert(ctx, tx, quote); err != nil {
		return nil, fmt.Errorf("insert fare quote: %w", err)
	}

	outboxEvt := &domain.OutboxEvent{
		AggregateType: "FareQuote",
		AggregateID:   quoteID,
		EventType:     "pricing.quoted",
		Payload: map[string]interface{}{
			"quoteId":    quoteID.String(),
			"quoteType":  string(domain.QuotePrivate),
			"fare":       fare.StringFixed(2),
			"categoryId": in.CategoryID.String(),
		},
		Status:    domain.OutboxPending,
		Attempts:  0,
		CreatedAt: now,
	}

	if err := uc.outboxRepo.Insert(ctx, tx, outboxEvt); err != nil {
		return nil, fmt.Errorf("insert outbox event: %w", err)
	}

	if err := tx.Commit(ctx); err != nil {
		return nil, fmt.Errorf("commit tx: %w", err)
	}

	// ── STEP 14: Cache quote in Redis ──────────────────────────
	quoteJSON, err := json.Marshal(quote)
	if err != nil {
		uc.log.Warn("failed to marshal quote for cache", zap.Error(err))
	} else {
		if cacheErr := uc.cache.SetQuote(ctx, quoteID.String(), quoteJSON, 120*time.Second); cacheErr != nil {
			uc.log.Warn("failed to cache quote", zap.Error(cacheErr))
		}
	}

	uc.log.Info("private quote created",
		zap.String("quote_id", quoteID.String()),
		zap.String("fare", fare.StringFixed(2)),
	)

	return quote, nil
}

// hashPrivateInput produces a deterministic SHA-256 hex digest of the input.
func hashPrivateInput(in PrivateQuoteInput) string {
	raw := fmt.Sprintf("%.8f|%.8f|%.8f|%.8f|%s|%s",
		in.OriginLat, in.OriginLng, in.DestLat, in.DestLng,
		in.CategoryID, in.DateTimeRequested.Format(time.RFC3339))
	h := sha256.Sum256([]byte(raw))
	return fmt.Sprintf("%x", h)
}
