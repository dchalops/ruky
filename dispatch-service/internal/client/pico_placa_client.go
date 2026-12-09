package client

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/url"
	"time"

	"github.com/google/uuid"
)

// PicoPlacaResult is catalog's answer for a driver's vehicle in an interval.
type PicoPlacaResult struct {
	Restricted bool    `json:"restricted"`
	Message    *string `json:"message"`
}

// PicoPlacaChecker: is the driver's vehicle restricted (pico y placa, Quito)
// at any moment of [from, to]?
type PicoPlacaChecker interface {
	Check(ctx context.Context, driverID uuid.UUID, from, to time.Time) (*PicoPlacaResult, error)
}

type picoPlacaClient struct {
	baseURL    string
	httpClient *http.Client
}

// NewPicoPlacaClient calls catalog GET /api/v1/internal/pico-placa/check
// (internal network, no token).
func NewPicoPlacaClient(catalogURL string) PicoPlacaChecker {
	return &picoPlacaClient{baseURL: catalogURL, httpClient: &http.Client{Timeout: 3 * time.Second}}
}

func (c *picoPlacaClient) Check(ctx context.Context, driverID uuid.UUID, from, to time.Time) (*PicoPlacaResult, error) {
	q := url.Values{}
	q.Set("driverId", driverID.String())
	q.Set("from", from.UTC().Format(time.RFC3339))
	q.Set("to", to.UTC().Format(time.RFC3339))
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, c.baseURL+"/api/v1/internal/pico-placa/check?"+q.Encode(), nil)
	if err != nil {
		return nil, err
	}
	resp, err := c.httpClient.Do(req)
	if err != nil {
		return nil, fmt.Errorf("pico y placa check: %w", err)
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("pico y placa check returned %d", resp.StatusCode)
	}
	var out PicoPlacaResult
	if err := json.NewDecoder(resp.Body).Decode(&out); err != nil {
		return nil, err
	}
	return &out, nil
}
