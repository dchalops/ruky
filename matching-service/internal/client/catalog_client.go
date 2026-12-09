package client

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/ruky-app/matching-service/internal/repository"
)

// CatalogClient reads schedules, routes and vehicle availability from
// catalog-service. Vehicle availability uses catalog's service-to-service
// endpoint under /api/v1/internal (no user token; not routed by Kong).
type CatalogClient struct {
	baseURL    string
	httpClient *http.Client
}

func NewCatalogClient(baseURL string) *CatalogClient {
	return &CatalogClient{
		baseURL: baseURL,
		httpClient: &http.Client{
			Timeout: 3 * time.Second,
		},
	}
}

type ScheduleResponse struct {
	ID            uuid.UUID `json:"id"`
	RouteID       uuid.UUID `json:"routeId"`
	DayOfWeek     string    `json:"dayOfWeek"`
	DepartureTime string    `json:"departureTime"` // "HH:mm" (service-local time)
	Capacity      int       `json:"capacity"`
	Active        bool      `json:"active"`
}

// ParseDepartureTime parses the schedule's "HH:mm" (or "HH:mm:ss") time of day.
func (s *ScheduleResponse) ParseDepartureTime() (hour, minute, second int, err error) {
	for _, layout := range []string{"15:04", "15:04:05"} {
		if t, perr := time.Parse(layout, s.DepartureTime); perr == nil {
			return t.Hour(), t.Minute(), t.Second(), nil
		}
	}
	return 0, 0, 0, fmt.Errorf("invalid departureTime %q", s.DepartureTime)
}

type RouteResponse struct {
	ID         uuid.UUID `json:"id"`
	CategoryID uuid.UUID `json:"categoryId"`
	Status     string    `json:"status"`
}

// VehicleQuery selects a vehicle for a route schedule on a date.
type VehicleQuery struct {
	RouteID           uuid.UUID
	ScheduleID        uuid.UUID
	Date              time.Time
	Seats             int
	ExcludeVehicleIDs []uuid.UUID
	ExcludeDriverIDs  []uuid.UUID
}

func (q VehicleQuery) encode() string {
	v := url.Values{}
	v.Set("routeId", q.RouteID.String())
	v.Set("scheduleId", q.ScheduleID.String())
	v.Set("date", q.Date.Format("2006-01-02"))
	if q.Seats > 0 {
		v.Set("seats", strconv.Itoa(q.Seats))
	}
	if ids := joinIDs(q.ExcludeVehicleIDs); ids != "" {
		v.Set("excludeVehicleIds", ids)
	}
	if ids := joinIDs(q.ExcludeDriverIDs); ids != "" {
		v.Set("excludeDriverIds", ids)
	}
	return v.Encode()
}

func joinIDs(ids []uuid.UUID) string {
	seen := make(map[uuid.UUID]struct{}, len(ids))
	parts := make([]string, 0, len(ids))
	for _, id := range ids {
		if id == uuid.Nil {
			continue
		}
		if _, dup := seen[id]; dup {
			continue
		}
		seen[id] = struct{}{}
		parts = append(parts, id.String())
	}
	return strings.Join(parts, ",")
}

// getJSON GETs path and decodes into out; found=false (no error) on 404.
func (c *CatalogClient) getJSON(ctx context.Context, path string, out interface{}) (bool, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, c.baseURL+path, nil)
	if err != nil {
		return false, err
	}
	req.Header.Set("Accept", "application/json")

	resp, err := c.httpClient.Do(req)
	if err != nil {
		return false, fmt.Errorf("catalog service unreachable: %w", err)
	}
	defer resp.Body.Close()

	if resp.StatusCode == http.StatusNotFound {
		return false, nil
	}
	if resp.StatusCode != http.StatusOK {
		return false, fmt.Errorf("catalog service %s returned %d", path, resp.StatusCode)
	}
	if err := json.NewDecoder(resp.Body).Decode(out); err != nil {
		return false, fmt.Errorf("decode catalog %s: %w", path, err)
	}
	return true, nil
}

// GetAvailableVehicle returns an eligible vehicle+driver, or nil when catalog
// has none (or the route/schedule does not operate on that date).
func (c *CatalogClient) GetAvailableVehicle(ctx context.Context, q VehicleQuery) (*repository.VehicleResult, error) {
	var result repository.VehicleResult
	found, err := c.getJSON(ctx, "/api/v1/internal/vehicles/available?"+q.encode(), &result)
	if err != nil || !found {
		return nil, err
	}
	if result.VehicleID == uuid.Nil || result.DriverID == uuid.Nil || result.Capacity <= 0 {
		return nil, fmt.Errorf("catalog returned an incomplete vehicle: %+v", result)
	}
	return &result, nil
}

// GetSchedule returns the schedule, or nil when it does not exist.
func (c *CatalogClient) GetSchedule(ctx context.Context, scheduleID uuid.UUID) (*ScheduleResponse, error) {
	var result ScheduleResponse
	found, err := c.getJSON(ctx, fmt.Sprintf("/api/v1/schedules/%s", scheduleID), &result)
	if err != nil || !found {
		return nil, err
	}
	return &result, nil
}

// GetRoute returns the route, or nil when it does not exist.
func (c *CatalogClient) GetRoute(ctx context.Context, routeID uuid.UUID) (*RouteResponse, error) {
	var result RouteResponse
	found, err := c.getJSON(ctx, fmt.Sprintf("/api/v1/routes/%s", routeID), &result)
	if err != nil || !found {
		return nil, err
	}
	return &result, nil
}
