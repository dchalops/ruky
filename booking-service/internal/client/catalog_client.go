package client

import (
	"strings"
	"strconv"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"sync"
	"time"

	"github.com/google/uuid"
	"github.com/ruky-app/booking-service/internal/domain"
)

// ErrCatalogNotFound is returned when catalog-service answers 404.
var ErrCatalogNotFound = errors.New("catalog: not found")

// CatalogClient reads route/stop/schedule data from catalog-service's public
// endpoints. Responses are cached in memory for a short TTL: route data changes
// rarely and the driver app polls the trip view frequently.
type CatalogClient struct {
	baseURL    string
	httpClient *http.Client
	ttl        time.Duration

	mu    sync.Mutex
	cache map[string]cacheEntry
}

type cacheEntry struct {
	value     any
	expiresAt time.Time
}

func NewCatalogClient(baseURL string) *CatalogClient {
	return &CatalogClient{
		baseURL:    baseURL,
		httpClient: &http.Client{Timeout: 2 * time.Second},
		ttl:        60 * time.Second,
		cache:      map[string]cacheEntry{},
	}
}

func (c *CatalogClient) cached(key string) (any, bool) {
	c.mu.Lock()
	defer c.mu.Unlock()
	e, ok := c.cache[key]
	if !ok || time.Now().After(e.expiresAt) {
		return nil, false
	}
	return e.value, true
}

func (c *CatalogClient) store(key string, v any) {
	c.mu.Lock()
	defer c.mu.Unlock()
	c.cache[key] = cacheEntry{value: v, expiresAt: time.Now().Add(c.ttl)}
}

func (c *CatalogClient) getJSON(ctx context.Context, path string, dst any) error {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, c.baseURL+path, nil)
	if err != nil {
		return err
	}
	req.Header.Set("Accept", "application/json")
	resp, err := c.httpClient.Do(req)
	if err != nil {
		return fmt.Errorf("catalog service unreachable: %w", err)
	}
	defer resp.Body.Close()

	if resp.StatusCode == http.StatusNotFound {
		return ErrCatalogNotFound
	}
	if resp.StatusCode != http.StatusOK {
		return fmt.Errorf("catalog service returned %d for %s", resp.StatusCode, path)
	}
	return json.NewDecoder(resp.Body).Decode(dst)
}

// decodeList accepts either a bare JSON array or a {"data": [...]} envelope.
func decodeList[T any](raw json.RawMessage) ([]T, error) {
	var list []T
	if err := json.Unmarshal(raw, &list); err == nil {
		return list, nil
	}
	var env struct {
		Data []T `json:"data"`
	}
	if err := json.Unmarshal(raw, &env); err != nil {
		return nil, err
	}
	return env.Data, nil
}

// GetRoute → GET /api/v1/routes/:id
func (c *CatalogClient) GetRoute(ctx context.Context, routeID uuid.UUID) (*domain.RouteInfo, error) {
	key := "route:" + routeID.String()
	if v, ok := c.cached(key); ok {
		r := v.(domain.RouteInfo)
		return &r, nil
	}
	var r domain.RouteInfo
	if err := c.getJSON(ctx, "/api/v1/routes/"+routeID.String(), &r); err != nil {
		return nil, err
	}
	c.store(key, r)
	return &r, nil
}

// GetRouteStops → GET /api/v1/routes/:id/stops (ordered by sequence).
func (c *CatalogClient) GetRouteStops(ctx context.Context, routeID uuid.UUID) ([]domain.RouteStop, error) {
	key := "stops:" + routeID.String()
	if v, ok := c.cached(key); ok {
		return v.([]domain.RouteStop), nil
	}
	var raw json.RawMessage
	if err := c.getJSON(ctx, "/api/v1/routes/"+routeID.String()+"/stops", &raw); err != nil {
		return nil, err
	}
	stops, err := decodeList[domain.RouteStop](raw)
	if err != nil {
		return nil, fmt.Errorf("decode stops: %w", err)
	}
	c.store(key, stops)
	return stops, nil
}

// GetSchedule finds a schedule of the route → GET /api/v1/routes/:id/schedules.
func (c *CatalogClient) GetSchedule(ctx context.Context, routeID, scheduleID uuid.UUID) (*domain.ScheduleInfo, error) {
	key := "schedules:" + routeID.String()
	var schedules []domain.ScheduleInfo
	if v, ok := c.cached(key); ok {
		schedules = v.([]domain.ScheduleInfo)
	} else {
		var raw json.RawMessage
		if err := c.getJSON(ctx, "/api/v1/routes/"+routeID.String()+"/schedules", &raw); err != nil {
			return nil, err
		}
		list, err := decodeList[domain.ScheduleInfo](raw)
		if err != nil {
			return nil, fmt.Errorf("decode schedules: %w", err)
		}
		schedules = list
		c.store(key, schedules)
	}
	for _, s := range schedules {
		if s.ID == scheduleID {
			s := s
			return &s, nil
		}
	}
	return nil, ErrCatalogNotFound
}

// RouteWaitParam: minutes the driver waits for route passengers at departure
// (catalog system parameter, editable in the panel).
const RouteWaitParam = "ROUTE_WAIT_MINUTES"

// IntParam → GET /api/v1/internal/system-parameters/:key (cached like the
// other catalog reads); 0 when missing or not an integer.
func (c *CatalogClient) IntParam(ctx context.Context, key string) int {
	if v, ok := c.cached("param:" + key); ok {
		return v.(int)
	}
	var body struct {
		Value string `json:"value"`
	}
	if err := c.getJSON(ctx, "/api/v1/internal/system-parameters/"+key, &body); err != nil {
		return 0
	}
	n, err := strconv.Atoi(strings.TrimSpace(body.Value))
	if err != nil {
		return 0
	}
	c.store("param:"+key, n)
	return n
}
