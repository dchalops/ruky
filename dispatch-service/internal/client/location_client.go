package client

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/url"
	"strconv"
	"time"

	"github.com/google/uuid"
)

type locationClient struct {
	baseURL    string
	httpClient *http.Client
	tokens     *serviceTokenSource
}

// NewLocationClient calls location-service GET /api/v1/locations/drivers/nearby.
// jwtSecret is the shared JWT_ACCESS_SECRET used to mint a service token.
func NewLocationClient(baseURL, jwtSecret string) LocationClient {
	return &locationClient{
		baseURL: baseURL,
		httpClient: &http.Client{
			Timeout: 2 * time.Second,
		},
		tokens: newServiceTokenSource(jwtSecret),
	}
}

// nearbyDriverDTO mirrors location-service domain.NearbyDriver (camelCase).
// snake_case variants are accepted for forward compatibility.
type nearbyDriverDTO struct {
	DriverID          *uuid.UUID `json:"driverId"`
	DriverIDSnake     *uuid.UUID `json:"driver_id"`
	Lat               float64    `json:"lat"`
	Lng               float64    `json:"lng"`
	Heading           float64    `json:"heading"`
	Speed             float64    `json:"speed"`
	DistanceKm        *float64   `json:"distanceKm"`
	DistanceKmSnake   *float64   `json:"distance_km"`
	CategoryID        *uuid.UUID `json:"categoryId"`
	CategoryIDSnake   *uuid.UUID `json:"category_id"`
	VehiclePlate      string     `json:"vehiclePlate"`
	VehiclePlateSnake string     `json:"vehicle_plate"`
}

func (d nearbyDriverDTO) toDomain() (NearbyDriver, bool) {
	id := d.DriverID
	if id == nil {
		id = d.DriverIDSnake
	}
	if id == nil || *id == uuid.Nil {
		return NearbyDriver{}, false
	}
	out := NearbyDriver{
		DriverID:     *id,
		Lat:          d.Lat,
		Lng:          d.Lng,
		Heading:      d.Heading,
		Speed:        d.Speed,
		CategoryID:   d.CategoryID,
		VehiclePlate: d.VehiclePlate,
	}
	if d.DistanceKm != nil {
		out.DistanceKm = *d.DistanceKm
	} else if d.DistanceKmSnake != nil {
		out.DistanceKm = *d.DistanceKmSnake
	}
	if out.CategoryID == nil {
		out.CategoryID = d.CategoryIDSnake
	}
	if out.VehiclePlate == "" {
		out.VehiclePlate = d.VehiclePlateSnake
	}
	return out, true
}

func (c *locationClient) GetNearbyDrivers(ctx context.Context, lat, lng, radiusKm float64, limit int, categoryID *uuid.UUID) ([]NearbyDriver, error) {
	q := url.Values{}
	q.Set("lat", strconv.FormatFloat(lat, 'f', 6, 64))
	q.Set("lng", strconv.FormatFloat(lng, 'f', 6, 64))
	q.Set("radiusKm", strconv.FormatFloat(radiusKm, 'f', 2, 64))
	q.Set("limit", strconv.Itoa(limit))
	if categoryID != nil {
		q.Set("categoryId", categoryID.String())
	}
	endpoint := c.baseURL + "/api/v1/locations/drivers/nearby?" + q.Encode()

	httpReq, err := http.NewRequestWithContext(ctx, http.MethodGet, endpoint, nil)
	if err != nil {
		return nil, fmt.Errorf("create location request: %w", err)
	}
	token, err := c.tokens.Token()
	if err != nil {
		return nil, fmt.Errorf("mint service token: %w", err)
	}
	if token != "" {
		httpReq.Header.Set("Authorization", "Bearer "+token)
	}

	resp, err := c.httpClient.Do(httpReq)
	if err != nil {
		return nil, fmt.Errorf("location service call failed: %w", err)
	}
	defer resp.Body.Close()

	if resp.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("location service returned status %d", resp.StatusCode)
	}

	var result struct {
		Drivers []nearbyDriverDTO `json:"drivers"`
	}
	if err := json.NewDecoder(resp.Body).Decode(&result); err != nil {
		return nil, fmt.Errorf("decode location response: %w", err)
	}

	drivers := make([]NearbyDriver, 0, len(result.Drivers))
	for _, d := range result.Drivers {
		if nd, ok := d.toDomain(); ok {
			drivers = append(drivers, nd)
		}
	}
	return drivers, nil
}
