package usecase

import (
	"context"
	"encoding/json"
	"fmt"

	"github.com/google/uuid"
	"go.uber.org/zap"

	"github.com/ruky-app/pricing-service/internal/domain"
	"github.com/ruky-app/pricing-service/internal/repository"
	"github.com/ruky-app/pricing-service/internal/repository/redis"
)

// ── Use Case ───────────────────────────────────────────────────────

// GetQuoteUseCase retrieves a previously computed fare quote using a
// Redis-first lookup strategy.
type GetQuoteUseCase struct {
	log       *zap.Logger
	quoteRepo repository.FareQuoteRepository
	cache     *redis.PricingRuleCache
}

// NewGetQuoteUseCase builds a GetQuoteUseCase with all required dependencies.
func NewGetQuoteUseCase(
	log *zap.Logger,
	quoteRepo repository.FareQuoteRepository,
	cache *redis.PricingRuleCache,
) *GetQuoteUseCase {
	return &GetQuoteUseCase{
		log:       log,
		quoteRepo: quoteRepo,
		cache:     cache,
	}
}

// Execute retrieves a fare quote by its ID.
//
// Algorithm:
//  1. Try Redis cache first (quote:<id>). This is the fast path used by
//     booking validation where latency matters.
//  2. On cache miss, fall back to the PostgreSQL repository.
//  3. If the quote is not found in either store, return ErrQuoteNotFound.
func (uc *GetQuoteUseCase) Execute(ctx context.Context, quoteID uuid.UUID) (*domain.FareQuote, error) {

	// ── STEP 1: Redis cache lookup ─────────────────────────────
	cached, cacheErr := uc.cache.GetQuote(ctx, quoteID.String())
	if cacheErr == nil && cached != nil {
		var quote domain.FareQuote
		if unmarshalErr := json.Unmarshal(cached, &quote); unmarshalErr == nil {
			uc.log.Debug("quote served from cache", zap.String("quote_id", quoteID.String()))
			return &quote, nil
		} else {
			uc.log.Warn("failed to unmarshal cached quote, falling back to DB",
				zap.String("quote_id", quoteID.String()),
				zap.Error(unmarshalErr),
			)
		}
	}

	// ── STEP 2: PostgreSQL fallback ────────────────────────────
	quote, err := uc.quoteRepo.FindByID(ctx, quoteID)
	if err != nil {
		return nil, fmt.Errorf("find quote by id: %w", err)
	}
	if quote == nil {
		return nil, domain.ErrQuoteNotFound
	}

	uc.log.Debug("quote served from database", zap.String("quote_id", quoteID.String()))

	return quote, nil
}
