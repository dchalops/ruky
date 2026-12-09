package usecase

import (
	"context"
	"encoding/json"
	"fmt"

	"github.com/google/uuid"
	"github.com/shopspring/decimal"
	"go.uber.org/zap"

	"github.com/ruky-app/pricing-service/internal/geo"
	"github.com/ruky-app/pricing-service/internal/repository"
	"github.com/ruky-app/pricing-service/internal/repository/redis"
)

// ── Input / Output ─────────────────────────────────────────────────

// GetSurgeInput carries the coordinates to check for surge pricing.
type GetSurgeInput struct {
	Lat float64 `json:"lat" validate:"required"`
	Lng float64 `json:"lng" validate:"required"`
}

// SurgeResult is the output of the surge lookup.
type SurgeResult struct {
	Multiplier decimal.Decimal `json:"multiplier"`
	ZoneID     *uuid.UUID      `json:"zoneId,omitempty"`
	ZoneName   string          `json:"zoneName,omitempty"`
}

// ── Use Case ───────────────────────────────────────────────────────

// GetSurgeUseCase checks whether a given location falls inside a surge zone
// and returns the highest applicable multiplier.
type GetSurgeUseCase struct {
	log           *zap.Logger
	cache         *redis.PricingRuleCache
	catalogClient CatalogClient
}

// NewGetSurgeUseCase builds a GetSurgeUseCase with all required dependencies.
func NewGetSurgeUseCase(
	log *zap.Logger,
	cache *redis.PricingRuleCache,
	catalogClient CatalogClient,
) *GetSurgeUseCase {
	return &GetSurgeUseCase{
		log:           log,
		cache:         cache,
		catalogClient: catalogClient,
	}
}

// Execute looks up the surge multiplier at the provided coordinates.
//
// Algorithm:
//  1. Encode a geohash-6 for the coordinates (spatial bucket ~1.2 km).
//  2. Try to read surge zones from Redis cache using that geohash.
//  3. On cache miss, fetch zones from the catalog service and populate cache.
//  4. Run PointInPolygon for every zone and keep the highest multiplier.
//  5. If no zone matches, return a multiplier of 1.00.
func (uc *GetSurgeUseCase) Execute(ctx context.Context, in GetSurgeInput) (*SurgeResult, error) {

	geohash6 := geo.Encode(in.Lat, in.Lng, 6)

	// ── Try Redis cache first ──────────────────────────────────
	var surgeZones []repository.SurgeZone

	cached, cacheErr := uc.cache.GetSurgeZones(ctx, geohash6)
	if cacheErr == nil && cached != nil {
		if err := json.Unmarshal(cached, &surgeZones); err != nil {
			uc.log.Warn("failed to unmarshal cached surge zones", zap.Error(err))
			surgeZones = nil // fallback to catalog
		}
	}

	// ── Cache miss → catalog ───────────────────────────────────
	if surgeZones == nil {
		zones, err := uc.catalogClient.GetSurgeZones(ctx)
		if err != nil {
			return nil, fmt.Errorf("get surge zones: %w", err)
		}
		surgeZones = zones

		data, mErr := json.Marshal(surgeZones)
		if mErr == nil {
			_ = uc.cache.SetSurgeZones(ctx, geohash6, data)
		}
	}

	// ── Find the highest multiplier zone ───────────────────────
	result := &SurgeResult{
		Multiplier: decimal.NewFromFloat(1.00),
	}

	for i := range surgeZones {
		sz := &surgeZones[i]
		if geo.PointInPolygon(in.Lat, in.Lng, sz.Polygon) {
			if sz.Multiplier.GreaterThan(result.Multiplier) {
				result.Multiplier = sz.Multiplier
				id := sz.ID
				result.ZoneID = &id
				result.ZoneName = sz.Name
			}
		}
	}

	uc.log.Debug("surge lookup completed",
		zap.String("geohash6", geohash6),
		zap.String("multiplier", result.Multiplier.StringFixed(2)),
	)

	return result, nil
}
