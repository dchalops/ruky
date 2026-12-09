package usecase

import (
	"context"
	"crypto/sha256"
	"encoding/json"
	"fmt"
	"sort"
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

// ── Interfaces ─────────────────────────────────────────────────────

// ScheduleInfo holds the schedule data returned by the catalog service.
type ScheduleInfo struct {
	ID            uuid.UUID `json:"id"`
	RouteID       uuid.UUID `json:"routeId"`
	DepartureTime string    `json:"departureTime"` // "HH:MM"
}

// CatalogClient abstracts calls to the catalog microservice.
type CatalogClient interface {
	// GetPricingRule returns nil (no error) when no rule applies.
	GetPricingRule(ctx context.Context, routeID uuid.UUID, date time.Time) (*repository.PricingRule, error)
	GetStopsByRoute(ctx context.Context, routeID uuid.UUID) ([]repository.StopInfo, error)
	// GetSchedule returns nil (no error) when the schedule does not exist.
	GetSchedule(ctx context.Context, scheduleID uuid.UUID) (*ScheduleInfo, error)
	GetHolidays(ctx context.Context, date time.Time, country string) (bool, error)
	GetOperatingZones(ctx context.Context) ([]repository.OperatingZone, error)
	GetSurgeZones(ctx context.Context) ([]repository.SurgeZone, error)
}

// ── Input ──────────────────────────────────────────────────────────

// SharedQuoteInput carries the data needed to compute a shared fare quote.
type SharedQuoteInput struct {
	RouteID            uuid.UUID `json:"routeId" validate:"required"`
	PickupStopID       uuid.UUID `json:"pickupStopId" validate:"required"`
	DropoffStopID      uuid.UUID `json:"dropoffStopId" validate:"required"`
	Seats              int       `json:"seats" validate:"required,min=1"`
	ExpectedPassengers int       `json:"expectedPassengers" validate:"required,min=1"`
	ScheduleID         uuid.UUID `json:"scheduleId" validate:"required"`
	Date               time.Time `json:"date" validate:"required"`
}

// ── Use Case ───────────────────────────────────────────────────────

// SharedQuoteUseCase computes shared-ride fare quotes following the pricing
// algorithm defined in Section 6 of the pricing specification.
type SharedQuoteUseCase struct {
	cfg           *config.Config
	log           *zap.Logger
	quoteRepo     repository.FareQuoteRepository
	outboxRepo    repository.OutboxRepository
	txMgr         repository.TxManager
	cache         *redis.PricingRuleCache
	catalogClient CatalogClient
}

// NewSharedQuoteUseCase builds a SharedQuoteUseCase with all required
// dependencies injected.
func NewSharedQuoteUseCase(
	cfg *config.Config,
	log *zap.Logger,
	quoteRepo repository.FareQuoteRepository,
	outboxRepo repository.OutboxRepository,
	txMgr repository.TxManager,
	cache *redis.PricingRuleCache,
	catalogClient CatalogClient,
) *SharedQuoteUseCase {
	return &SharedQuoteUseCase{
		cfg:           cfg,
		log:           log,
		quoteRepo:     quoteRepo,
		outboxRepo:    outboxRepo,
		txMgr:         txMgr,
		cache:         cache,
		catalogClient: catalogClient,
	}
}

// Execute runs the shared-ride pricing algorithm and persists the resulting
// fare quote. Every arithmetic operation uses shopspring/decimal to guarantee
// cent-exact results.
func (uc *SharedQuoteUseCase) Execute(ctx context.Context, in SharedQuoteInput) (*domain.FareQuote, error) {

	// ── STEP 1: Obtain pricing rule (cache → catalog) ──────────
	cacheKey := fmt.Sprintf("%s:%s", in.RouteID.String(), in.Date.Format("2006-01-02"))

	rule, err := uc.cache.GetPricingRule(ctx, cacheKey)
	if err != nil || rule == nil {
		rule, err = uc.catalogClient.GetPricingRule(ctx, in.RouteID, in.Date)
		if err != nil {
			return nil, err
		}
		if rule == nil {
			return nil, domain.ErrNoPricingRule
		}
		_ = uc.cache.SetPricingRule(ctx, cacheKey, rule)
	}

	// ── STEP 2: Resolve stops and indices ──────────────────────
	stops, err := uc.catalogClient.GetStopsByRoute(ctx, in.RouteID)
	if err != nil {
		return nil, err
	}

	// Sort by stop_order to guarantee correct index mapping.
	sort.Slice(stops, func(i, j int) bool {
		return stops[i].StopOrder < stops[j].StopOrder
	})

	pickupIdx := -1
	dropoffIdx := -1
	for i, s := range stops {
		if s.ID == in.PickupStopID {
			pickupIdx = i
		}
		if s.ID == in.DropoffStopID {
			dropoffIdx = i
		}
	}

	if pickupIdx < 0 || dropoffIdx < 0 || pickupIdx >= dropoffIdx {
		return nil, domain.ErrInvalidStops
	}

	// The schedule must belong to the route in both pricing modes.
	schedule, err := uc.catalogClient.GetSchedule(ctx, in.ScheduleID)
	if err != nil {
		return nil, err
	}
	if schedule == nil || (schedule.RouteID != uuid.Nil && schedule.RouteID != in.RouteID) {
		return nil, domain.ErrInvalidSchedule
	}

	stopsCount := dropoffIdx - pickupIdx

	// ── Route fixed fare: the per-seat price the passenger sees ─
	// (catalog routes.price_per_seat). Flat per seat, whatever the boarding
	// and alighting stops; no occupancy/peak/holiday multipliers.
	var farePerSeat decimal.Decimal
	var breakdown map[string]interface{}
	if rule.FixedFarePerSeat.IsPositive() {
		farePerSeat = rule.FixedFarePerSeat.Round(2)
		breakdown = map[string]interface{}{
			"mode":        "ROUTE_FIXED",
			"farePerSeat": farePerSeat.StringFixed(2),
			"stopsCount":  stopsCount,
		}
	} else {
		var ferr error
		farePerSeat, breakdown, ferr = uc.formulaFare(ctx, in, rule, stops, pickupIdx, dropoffIdx, schedule)
		if ferr != nil {
			return nil, ferr
		}
	}

	total := farePerSeat.Mul(decimal.NewFromInt(int64(in.Seats))).Round(2)

	// ── STEP 9: Platform / driver split ────────────────────────
	platformPct := rule.PlatformPct
	if platformPct.IsZero() {
		platformPct = decimal.NewFromFloat(uc.cfg.PlatformFeePct)
	}
	platformFee := total.Mul(platformPct).Round(2)
	driverEarning := total.Sub(platformFee)

	// ── STEP 10: Build FareQuote entity ────────────────────────
	quoteID := uuid.New()
	now := time.Now().UTC()
	expiresAt := now.Add(time.Duration(uc.cfg.QuoteExpiryMinutes) * time.Minute)

	inputHash := hashSharedInput(in)

	routeID := in.RouteID
	pickupStopID := in.PickupStopID
	dropoffStopID := in.DropoffStopID
	expectedPax := in.ExpectedPassengers

	breakdown["platformFee"] = platformFee.StringFixed(2)
	breakdown["driverEarning"] = driverEarning.StringFixed(2)

	quote := &domain.FareQuote{
		ID:                 quoteID,
		QuoteType:          domain.QuoteShared,
		InputHash:          inputHash,
		RouteID:            &routeID,
		PickupStopID:       &pickupStopID,
		DropoffStopID:      &dropoffStopID,
		Seats:              in.Seats,
		ExpectedPassengers: &expectedPax,
		FarePerSeat:        farePerSeat,
		TotalFare:          total,
		Currency:           "USD",
		Breakdown:          breakdown,
		ExpiresAt:          expiresAt,
		CreatedAt:          now,
	}

	// ── STEP 11: Persist in transaction ────────────────────────
	tx, err := uc.txMgr.Begin(ctx)
	if err != nil {
		return nil, fmt.Errorf("begin tx: %w", err)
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
			"quoteId":     quoteID.String(),
			"quoteType":   string(domain.QuoteShared),
			"farePerSeat": farePerSeat.StringFixed(2),
			"total":       total.StringFixed(2),
			"routeId":     in.RouteID.String(),
			"seats":       in.Seats,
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

	// ── STEP 12: Cache quote in Redis ──────────────────────────
	quoteJSON, err := json.Marshal(quote)
	if err != nil {
		uc.log.Warn("failed to marshal quote for cache", zap.Error(err))
	} else {
		cacheTTL := time.Duration(uc.cfg.QuoteExpiryMinutes*60+30) * time.Second
		if cacheErr := uc.cache.SetQuote(ctx, quoteID.String(), quoteJSON, cacheTTL); cacheErr != nil {
			uc.log.Warn("failed to cache quote", zap.Error(cacheErr))
		}
	}

	uc.log.Info("shared quote created",
		zap.String("quote_id", quoteID.String()),
		zap.String("fare_per_seat", farePerSeat.StringFixed(2)),
		zap.String("total", total.StringFixed(2)),
	)

	return quote, nil
}

// formulaFare is the distance-based shared fare of the pricing rule (routes
// without their own per-seat price): base + per km + per stop, then the
// occupancy, peak and holiday multipliers and the minimum fare.
func (uc *SharedQuoteUseCase) formulaFare(
	ctx context.Context, in SharedQuoteInput, rule *repository.PricingRule,
	stops []repository.StopInfo, pickupIdx, dropoffIdx int, schedule *ScheduleInfo,
) (decimal.Decimal, map[string]interface{}, error) {
	// ── STEP 3: Distance calculations ──────────────────────────
	coords := make([]geo.StopCoord, len(stops))
	for i, s := range stops {
		coords[i] = geo.StopCoord{Lat: s.Lat, Lng: s.Lng}
	}

	segmentDistanceF64 := geo.CalculateSegmentDistance(coords, pickupIdx, dropoffIdx)
	_ = geo.CalculateTotalRouteDistance(coords) // kept for reference / logging

	stopsCount := dropoffIdx - pickupIdx

	segmentDistance := decimal.NewFromFloat(segmentDistanceF64)

	// ── STEP 4: Base fare ──────────────────────────────────────
	distanceFee := rule.PerKm.Mul(segmentDistance)
	stopFee := rule.PerStop.Mul(decimal.NewFromInt(int64(stopsCount)))

	fare := rule.BaseFare.Add(distanceFee).Add(stopFee)

	// ── STEP 5: Occupancy multiplier (rule, admin-editable) ────
	occMult := OccupancyMultiplier(rule.OccupancyMultipliers, in.ExpectedPassengers)

	fare = fare.Mul(occMult)

	// ── STEP 6: Peak multiplier ────────────────────────────────
	peakMult := decimal.NewFromFloat(1.00)

	depTime, err := time.Parse("15:04", schedule.DepartureTime)
	if err != nil {
		uc.log.Warn("unable to parse departure time, skipping peak multiplier",
			zap.String("departure_time", schedule.DepartureTime),
			zap.Error(err))
	} else if len(rule.PeakHours) > 0 {
		for _, w := range rule.PeakHours {
			wStart, e1 := time.Parse("15:04", w.Start)
			wEnd, e2 := time.Parse("15:04", w.End)
			if e1 != nil || e2 != nil {
				continue
			}
			if !depTime.Before(wStart) && !depTime.After(wEnd) {
				peakMult = w.Multiplier
				break
			}
		}
	}

	fare = fare.Mul(peakMult)

	// ── STEP 7: Holiday multiplier ─────────────────────────────
	holidayMult := decimal.NewFromFloat(1.00)

	isHoliday, err := uc.catalogClient.GetHolidays(ctx, in.Date, "EC")
	if err != nil {
		return decimal.Zero, nil, err
	}
	if isHoliday {
		holidayMult = rule.HolidayMult
		fare = fare.Mul(holidayMult)
	}

	// ── STEP 8: Minimum fare and rounding ──────────────────────
	if fare.LessThan(rule.MinFare) {
		fare = rule.MinFare
	}

	farePerSeat := fare.Round(2)
	return farePerSeat, map[string]interface{}{
		"mode":                "FORMULA",
		"baseFare":            rule.BaseFare.StringFixed(2),
		"distanceKm":          segmentDistance.Round(2).StringFixed(2),
		"distanceFee":         distanceFee.Round(2).StringFixed(2),
		"stopsCount":          stopsCount,
		"stopFee":             stopFee.Round(2).StringFixed(2),
		"occupancyMultiplier": occMult.StringFixed(2),
		"peakMultiplier":      peakMult.StringFixed(2),
		"holidayMultiplier":   holidayMult.StringFixed(2),
	}, nil
}

// hashSharedInput produces a deterministic SHA-256 hex digest of the input so
// that duplicate quote requests can be detected via FareQuoteRepository.FindByInputHash.
func hashSharedInput(in SharedQuoteInput) string {
	raw := fmt.Sprintf("%s|%s|%s|%d|%d|%s|%s",
		in.RouteID, in.PickupStopID, in.DropoffStopID,
		in.Seats, in.ExpectedPassengers,
		in.ScheduleID, in.Date.Format("2006-01-02"))
	h := sha256.Sum256([]byte(raw))
	return fmt.Sprintf("%x", h)
}
