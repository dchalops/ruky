package client

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"time"

	"github.com/google/uuid"
	"github.com/shopspring/decimal"
)

type pricingClient struct {
	baseURL           string
	httpClient        *http.Client
	tokens            *serviceTokenSource
	defaultCategoryID *uuid.UUID
}

// NewPricingClient calls pricing-service POST /api/v1/pricing/private/quote.
// jwtSecret is the shared JWT_ACCESS_SECRET used to mint a service token;
// defaultCategoryID (optional) is used when the caller does not pick a
// category, since pricing-service requires one.
func NewPricingClient(baseURL, jwtSecret string, defaultCategoryID *uuid.UUID) PricingClient {
	return &pricingClient{
		baseURL: baseURL,
		httpClient: &http.Client{
			Timeout: 5 * time.Second,
		},
		tokens:            newServiceTokenSource(jwtSecret),
		defaultCategoryID: defaultCategoryID,
	}
}

// privateQuoteBody mirrors pricing-service dto.PrivateQuoteRequest (camelCase).
type privateQuoteBody struct {
	OriginLat         float64   `json:"originLat"`
	OriginLng         float64   `json:"originLng"`
	DestLat           float64   `json:"destLat"`
	DestLng           float64   `json:"destLng"`
	CategoryID        uuid.UUID `json:"categoryId"`
	DateTimeRequested string    `json:"dateTimeRequested"`
}

// fareQuoteDTO mirrors pricing-service domain.FareQuote. The private-quote
// breakdown values are decimal strings (baseFare, distanceKm, distanceCharge,
// durationMin, timeCharge, surgeMultiplier, nightSurcharge, airportFee,
// platformFee, ...).
type fareQuoteDTO struct {
	ID        string                 `json:"id"`
	TotalFare decimal.Decimal        `json:"totalFare"`
	Currency  string                 `json:"currency"`
	Breakdown map[string]interface{} `json:"breakdown"`
}

func breakdownDecimal(b map[string]interface{}, key string) decimal.Decimal {
	switch v := b[key].(type) {
	case string:
		d, err := decimal.NewFromString(v)
		if err == nil {
			return d
		}
	case float64:
		return decimal.NewFromFloat(v)
	}
	return decimal.Zero
}

func (c *pricingClient) GetPrivateQuote(ctx context.Context, req *QuoteRequest) (*QuoteResponse, error) {
	categoryID := req.CategoryID
	if categoryID == nil {
		categoryID = c.defaultCategoryID
	}
	if categoryID == nil {
		return nil, fmt.Errorf("pricing quote: category_id required (set PRIVATE_DEFAULT_CATEGORY_ID)")
	}
	dateTime := req.DateTime
	if dateTime == "" {
		dateTime = time.Now().UTC().Format(time.RFC3339)
	}

	body, err := json.Marshal(privateQuoteBody{
		OriginLat:         req.OriginLat,
		OriginLng:         req.OriginLng,
		DestLat:           req.DestLat,
		DestLng:           req.DestLng,
		CategoryID:        *categoryID,
		DateTimeRequested: dateTime,
	})
	if err != nil {
		return nil, fmt.Errorf("marshal pricing request: %w", err)
	}

	httpReq, err := http.NewRequestWithContext(ctx, http.MethodPost,
		c.baseURL+"/api/v1/pricing/private/quote", bytes.NewReader(body))
	if err != nil {
		return nil, fmt.Errorf("create pricing request: %w", err)
	}
	httpReq.Header.Set("Content-Type", "application/json")
	httpReq.Header.Set("Idempotency-Key", uuid.NewString())
	token, err := c.tokens.Token()
	if err != nil {
		return nil, fmt.Errorf("mint service token: %w", err)
	}
	if token != "" {
		httpReq.Header.Set("Authorization", "Bearer "+token)
	}

	resp, err := c.httpClient.Do(httpReq)
	if err != nil {
		return nil, fmt.Errorf("pricing service call failed: %w", err)
	}
	defer resp.Body.Close()

	if resp.StatusCode != http.StatusOK && resp.StatusCode != http.StatusCreated {
		snippet, _ := io.ReadAll(io.LimitReader(resp.Body, 512))
		if rej := pricingRejection(resp.StatusCode, snippet); rej != nil {
			return nil, rej
		}
		return nil, fmt.Errorf("pricing service returned status %d: %s", resp.StatusCode, string(snippet))
	}

	var fq fareQuoteDTO
	if err := json.NewDecoder(resp.Body).Decode(&fq); err != nil {
		return nil, fmt.Errorf("decode pricing response: %w", err)
	}

	b := fq.Breakdown
	durationMin := breakdownDecimal(b, "durationMin")
	return &QuoteResponse{
		DistanceKm:      breakdownDecimal(b, "distanceKm").InexactFloat64(),
		DurationSeconds: int(durationMin.Mul(decimal.NewFromInt(60)).Round(0).IntPart()),
		Fare:            fq.TotalFare,
		Currency:        fq.Currency,
		SurgeMultiplier: breakdownDecimal(b, "surgeMultiplier"),
		Breakdown: FareBreakdown{
			BaseFare:       breakdownDecimal(b, "baseFare"),
			PerKmCharge:    breakdownDecimal(b, "distanceCharge"),
			PerMinCharge:   breakdownDecimal(b, "timeCharge"),
			NightSurcharge: breakdownDecimal(b, "nightSurcharge"),
			AirportFee:     breakdownDecimal(b, "airportFee"),
			PlatformFee:    breakdownDecimal(b, "platformFee"),
		},
	}, nil
}

// PricingRejection is a 4xx RFC 7807 answer from pricing-service: the trip
// itself cannot be priced (e.g. origin outside the operating zone). Callers
// pass it on to the passenger instead of reporting an internal error.
type PricingRejection struct {
	Status int
	Type   string
	Title  string
	Detail string
}

func (e *PricingRejection) Error() string {
	return fmt.Sprintf("pricing rejected the quote (%d %s): %s", e.Status, e.Type, e.Detail)
}

// pricingRejection parses a client error; auth failures (401/403) are our
// own problem, not the passenger's, so they stay internal errors.
func pricingRejection(status int, body []byte) *PricingRejection {
	if status < 400 || status >= 500 || status == http.StatusUnauthorized || status == http.StatusForbidden {
		return nil
	}
	var p struct {
		Type   string `json:"type"`
		Title  string `json:"title"`
		Detail string `json:"detail"`
	}
	if err := json.Unmarshal(body, &p); err != nil || p.Type == "" {
		return nil
	}
	return &PricingRejection{Status: status, Type: p.Type, Title: p.Title, Detail: p.Detail}
}
