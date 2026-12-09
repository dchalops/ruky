package client

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"time"

	"github.com/google/uuid"
	"github.com/ruky-app/booking-service/internal/repository"
)

type MatchingClient struct {
	baseURL    string
	httpClient *http.Client
	tokens     *ServiceTokenSource // fallback when there is no user token in ctx
}

// WithServiceToken lets calls made without a user context (event consumers)
// authenticate with booking-service's own SERVICE token.
func (c *MatchingClient) WithServiceToken(tokens *ServiceTokenSource) *MatchingClient {
	c.tokens = tokens
	return c
}

func NewMatchingClient(baseURL string) *MatchingClient {
	return &MatchingClient{
		baseURL: baseURL,
		httpClient: &http.Client{
			Timeout: 3 * time.Second,
		},
	}
}

func (c *MatchingClient) FindVehicle(
	ctx context.Context,
	routeID, scheduleID uuid.UUID,
	date time.Time,
	seats int,
	excludeDrivers, excludeVehicles []uuid.UUID,
) (*repository.MatchResult, error) {
	return c.findVehicle(ctx, routeID, scheduleID, date, seats, excludeDrivers, excludeVehicles, false)
}

// PreviewVehicle asks matching which vehicle a new trip for schedule+date
// would get, without reserving it (dryRun). nil when none is available.
func (c *MatchingClient) PreviewVehicle(ctx context.Context, routeID, scheduleID uuid.UUID, date time.Time) (*repository.MatchResult, error) {
	return c.findVehicle(ctx, routeID, scheduleID, date, 1, nil, nil, true)
}

func (c *MatchingClient) findVehicle(
	ctx context.Context,
	routeID, scheduleID uuid.UUID,
	date time.Time,
	seats int,
	excludeDrivers, excludeVehicles []uuid.UUID,
	dryRun bool,
) (*repository.MatchResult, error) {
	body := map[string]interface{}{
		"routeId":    routeID,
		"scheduleId": scheduleID,
		"date":       date.Format("2006-01-02"),
	}
	if seats > 0 {
		body["seats"] = seats
	}
	if len(excludeDrivers) > 0 {
		body["excludeDriverIds"] = excludeDrivers
	}
	if len(excludeVehicles) > 0 {
		body["excludeVehicleIds"] = excludeVehicles
	}
	if dryRun {
		body["dryRun"] = true
	}

	jsonBody, _ := json.Marshal(body)
	url := fmt.Sprintf("%s/api/v1/matching/find-vehicle", c.baseURL)

	req, err := http.NewRequestWithContext(ctx, http.MethodPost, url, bytes.NewReader(jsonBody))
	if err != nil {
		return nil, err
	}
	req.Header.Set("Content-Type", "application/json")
	// matching-service requires a JWT: forward the passenger's token, else
	// use booking-service's own SERVICE token (consumers have no user).
	if auth := authorizationFrom(ctx); auth != "" {
		req.Header.Set("Authorization", auth)
	} else if c.tokens != nil {
		tok, err := c.tokens.Token()
		if err != nil {
			return nil, fmt.Errorf("service token: %w", err)
		}
		if tok != "" {
			req.Header.Set("Authorization", "Bearer "+tok)
		}
	}

	resp, err := c.httpClient.Do(req)
	if err != nil {
		return nil, fmt.Errorf("matching service unreachable: %w", err)
	}
	defer resp.Body.Close()

	// 404: nothing available → the use case maps a nil match to NO_VEHICLES_AVAILABLE.
	if resp.StatusCode == http.StatusNotFound || resp.StatusCode == http.StatusServiceUnavailable {
		return nil, nil
	}
	if resp.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("matching service returned %d", resp.StatusCode)
	}

	var result repository.MatchResult
	if err := json.NewDecoder(resp.Body).Decode(&result); err != nil {
		return nil, fmt.Errorf("decode response: %w", err)
	}

	return &result, nil
}
