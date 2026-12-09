package client

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"time"

	"github.com/ruky-app/pricing-service/internal/domain"
	"github.com/ruky-app/pricing-service/internal/geo"
	"github.com/ruky-app/pricing-service/internal/usecase"
)

type MapboxClient struct {
	accessToken string
	httpClient  *http.Client
}

func NewMapboxClient(accessToken string) *MapboxClient {
	return &MapboxClient{
		accessToken: accessToken,
		httpClient: &http.Client{
			Timeout: 3 * time.Second,
		},
	}
}

// Fallback estimate used when no Mapbox token is configured (local dev):
// straight-line distance × road detour factor, at an urban average speed.
const (
	fallbackDetourFactor = 1.35
	fallbackAvgSpeedKmh  = 22.0
)

// Configured reports whether a Mapbox access token is set.
func (c *MapboxClient) Configured() bool { return c.accessToken != "" }

// EstimateDirections approximates a driving route without calling Mapbox.
func EstimateDirections(originLat, originLng, destLat, destLng float64) *usecase.DirectionsResult {
	km := geo.HaversineDistance(originLat, originLng, destLat, destLng) * fallbackDetourFactor
	return &usecase.DirectionsResult{
		DistanceMeters:  km * 1000,
		DurationSeconds: km / fallbackAvgSpeedKmh * 3600,
	}
}

func (c *MapboxClient) GetDirections(ctx context.Context, originLat, originLng, destLat, destLng float64) (*usecase.DirectionsResult, error) {
	if !c.Configured() {
		return EstimateDirections(originLat, originLng, destLat, destLng), nil
	}

	url := fmt.Sprintf(
		"https://api.mapbox.com/directions/v5/mapbox/driving-traffic/%f,%f;%f,%f?access_token=%s&geometries=geojson&overview=full",
		originLng, originLat, destLng, destLat, c.accessToken,
	)

	req, err := http.NewRequestWithContext(ctx, http.MethodGet, url, nil)
	if err != nil {
		return nil, err
	}

	resp, err := c.httpClient.Do(req)
	if err != nil {
		return nil, fmt.Errorf("mapbox api unreachable: %w", err)
	}
	defer resp.Body.Close()

	if resp.StatusCode != http.StatusOK {
		return nil, domain.ErrMapboxError
	}

	var result struct {
		Routes []struct {
			Distance float64     `json:"distance"`
			Duration float64     `json:"duration"`
			Geometry interface{} `json:"geometry"`
		} `json:"routes"`
	}

	if err := json.NewDecoder(resp.Body).Decode(&result); err != nil {
		return nil, fmt.Errorf("decode response: %w", err)
	}

	if len(result.Routes) == 0 {
		return nil, domain.ErrMapboxError
	}

	return &usecase.DirectionsResult{
		DistanceMeters:  result.Routes[0].Distance,
		DurationSeconds: result.Routes[0].Duration,
		Geometry:        result.Routes[0].Geometry,
	}, nil
}
