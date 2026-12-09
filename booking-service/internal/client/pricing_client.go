package client

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"time"

	"github.com/google/uuid"
	"github.com/ruky-app/booking-service/internal/repository"
	"github.com/shopspring/decimal"
)

type PricingClient struct {
	baseURL    string
	httpClient *http.Client
}

func NewPricingClient(baseURL string) *PricingClient {
	return &PricingClient{
		baseURL: baseURL,
		httpClient: &http.Client{
			Timeout: 1 * time.Second,
		},
	}
}

func (c *PricingClient) GetQuote(ctx context.Context, quoteID uuid.UUID) (*repository.FareQuote, error) {
	url := fmt.Sprintf("%s/api/v1/quotes/%s", c.baseURL, quoteID)

	req, err := http.NewRequestWithContext(ctx, http.MethodGet, url, nil)
	if err != nil {
		return nil, err
	}
	// pricing-service protects /api/v1/quotes with JWT: forward the caller's token.
	if auth := authorizationFrom(ctx); auth != "" {
		req.Header.Set("Authorization", auth)
	}

	resp, err := c.httpClient.Do(req)
	if err != nil {
		return nil, fmt.Errorf("pricing service unreachable: %w", err)
	}
	defer resp.Body.Close()

	if resp.StatusCode == http.StatusNotFound {
		return nil, nil
	}
	if resp.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("pricing service returned %d", resp.StatusCode)
	}

	// pricing-service serializes domain.FareQuote: the amount is "totalFare"
	// (decimal encoded as a JSON string). "total" is kept as a fallback.
	var result struct {
		ID        uuid.UUID        `json:"id"`
		RouteID   uuid.UUID        `json:"routeId"`
		Seats     int              `json:"seats"`
		TotalFare *decimal.Decimal `json:"totalFare"`
		Total     *decimal.Decimal `json:"total"`
		Currency  string           `json:"currency"`
		ExpiresAt string           `json:"expiresAt"`
	}

	if err := json.NewDecoder(resp.Body).Decode(&result); err != nil {
		return nil, fmt.Errorf("decode response: %w", err)
	}

	total := decimal.Zero
	switch {
	case result.TotalFare != nil:
		total = *result.TotalFare
	case result.Total != nil:
		total = *result.Total
	}
	expiresAt, _ := time.Parse(time.RFC3339, result.ExpiresAt)

	return &repository.FareQuote{
		ID:        result.ID,
		RouteID:   result.RouteID,
		Seats:     result.Seats,
		Total:     total,
		Currency:  result.Currency,
		ExpiresAt: expiresAt,
	}, nil
}
