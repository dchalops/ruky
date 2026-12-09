package client

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"strconv"
	"sync"
	"time"
)

// SearchWindowParam is the catalog system parameter (editable in the admin
// panel, Configuración → Parámetros) that sets how long an on-demand private
// ride keeps looking for a driver before it is cancelled.
const SearchWindowParam = "DISPATCH_SEARCH_WINDOW_MINUTES"

// PickupWaitParam: minutes the driver waits at the pickup point of a private
// ride (the passenger is told when the driver arrives; after it the driver
// may cancel as no-show). Catalog system parameter, 1 to 30.
const PickupWaitParam = "PRIVATE_RIDE_WAIT_MINUTES"

// SettingsClient reads admin-editable settings.
type SettingsClient interface {
	// SearchWindow: how long an on-demand ride searches for a driver.
	SearchWindow(ctx context.Context) time.Duration
	// PickupWait: how long the driver waits for the passenger at pickup
	// (0 = unknown: use the service default).
	PickupWait(ctx context.Context) time.Duration
}

type settingsClient struct {
	baseURL    string
	httpClient *http.Client
	fallback   time.Duration
	ttl        time.Duration

	mu      sync.Mutex
	value   time.Duration
	fetched time.Time

	waitValue   time.Duration
	waitFetched time.Time
}

func (c *settingsClient) PickupWait(ctx context.Context) time.Duration {
	c.mu.Lock()
	if c.waitValue > 0 && time.Since(c.waitFetched) < c.ttl {
		v := c.waitValue
		c.mu.Unlock()
		return v
	}
	c.mu.Unlock()
	minutes, err := c.fetchInt(ctx, PickupWaitParam)
	c.mu.Lock()
	defer c.mu.Unlock()
	if err != nil || minutes < 1 || minutes > 30 {
		return c.waitValue // last good value, or 0 → service default
	}
	c.waitValue = time.Duration(minutes) * time.Minute
	c.waitFetched = time.Now()
	return c.waitValue
}

// NewSettingsClient reads catalog GET /api/v1/internal/system-parameters/:key
// (internal network, no token), cached for a minute; `fallback` is used when
// catalog is unreachable or the value is invalid.
func NewSettingsClient(catalogURL string, fallback time.Duration) SettingsClient {
	return &settingsClient{
		baseURL:    catalogURL,
		httpClient: &http.Client{Timeout: 3 * time.Second},
		fallback:   fallback,
		ttl:        time.Minute,
	}
}

func (c *settingsClient) SearchWindow(ctx context.Context) time.Duration {
	c.mu.Lock()
	if c.value > 0 && time.Since(c.fetched) < c.ttl {
		v := c.value
		c.mu.Unlock()
		return v
	}
	c.mu.Unlock()

	minutes, err := c.fetchInt(ctx, SearchWindowParam)
	c.mu.Lock()
	defer c.mu.Unlock()
	if err != nil || minutes < 1 || minutes > 30 {
		if c.value > 0 {
			return c.value // keep the last good value
		}
		return c.fallback
	}
	c.value = time.Duration(minutes) * time.Minute
	c.fetched = time.Now()
	return c.value
}

func (c *settingsClient) fetchInt(ctx context.Context, key string) (int, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, c.baseURL+"/api/v1/internal/system-parameters/"+key, nil)
	if err != nil {
		return 0, err
	}
	req.Header.Set("Accept", "application/json")
	resp, err := c.httpClient.Do(req)
	if err != nil {
		return 0, err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return 0, fmt.Errorf("catalog returned %d for %s", resp.StatusCode, key)
	}
	var body struct {
		Value string `json:"value"`
	}
	if err := json.NewDecoder(resp.Body).Decode(&body); err != nil {
		return 0, err
	}
	return strconv.Atoi(body.Value)
}

// FixedSettings is a SettingsClient with constant values (tests, fallback).
type FixedSettings struct {
	Window time.Duration
	Wait   time.Duration
}

func (f FixedSettings) SearchWindow(context.Context) time.Duration { return f.Window }
func (f FixedSettings) PickupWait(context.Context) time.Duration   { return f.Wait }
