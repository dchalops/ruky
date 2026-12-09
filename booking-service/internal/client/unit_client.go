package client

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"strings"
	"sync"
	"time"

	"github.com/google/uuid"
	"github.com/ruky-app/booking-service/internal/domain"
)

// UnitClient loads what a passenger may see of a trip's unit:
//   - vehicle → catalog-service GET /api/v1/internal/vehicles/:id (internal, no token)
//   - driver  → user-service GET /api/v1/users/drivers/:id (SERVICE token)
//
// Only public fields are kept (no phone, documents or location). Results are
// cached briefly: the seat map is requested every time a passenger opens it.
type UnitClient struct {
	catalogURL string
	userURL    string
	tokens     *ServiceTokenSource
	httpClient *http.Client
	ttl        time.Duration

	mu    sync.Mutex
	cache map[string]cacheEntry
}

func NewUnitClient(catalogURL, userURL string, tokens *ServiceTokenSource) *UnitClient {
	return &UnitClient{
		catalogURL: strings.TrimRight(catalogURL, "/"),
		userURL:    strings.TrimRight(userURL, "/"),
		tokens:     tokens,
		httpClient: &http.Client{Timeout: 2 * time.Second},
		ttl:        60 * time.Second,
		cache:      map[string]cacheEntry{},
	}
}

func (c *UnitClient) GetVehicle(ctx context.Context, id uuid.UUID) (*domain.UnitVehicle, error) {
	key := "vehicle:" + id.String()
	if v, ok := c.cached(key); ok {
		return v.(*domain.UnitVehicle), nil
	}
	var raw struct {
		ID       string  `json:"id"`
		Plate    string  `json:"plate"`
		Brand    string  `json:"brand"`
		Model    string  `json:"model"`
		Year     int     `json:"year"`
		Color    string  `json:"color"`
		Capacity int     `json:"capacity"`
		PhotoURL *string `json:"photoUrl"`
	}
	if err := c.getJSON(ctx, c.catalogURL+"/api/v1/internal/vehicles/"+id.String(), false, &raw); err != nil {
		return nil, err
	}
	v := &domain.UnitVehicle{
		ID: raw.ID, Plate: raw.Plate, Brand: raw.Brand, Model: raw.Model,
		Year: raw.Year, Color: raw.Color, Capacity: raw.Capacity, PhotoURL: raw.PhotoURL,
	}
	c.store(key, v)
	return v, nil
}

func (c *UnitClient) GetDriver(ctx context.Context, id uuid.UUID) (*domain.UnitDriver, error) {
	key := "driver:" + id.String()
	if v, ok := c.cached(key); ok {
		return v.(*domain.UnitDriver), nil
	}
	var raw struct {
		ID         string   `json:"id"`
		FirstName  string   `json:"firstName"`
		LastName   string   `json:"lastName"`
		AvatarURL  *string  `json:"avatarUrl"`
		Rating     *float64 `json:"rating"`
		TotalTrips int      `json:"totalTrips"`
	}
	if err := c.getJSON(ctx, c.userURL+"/api/v1/users/drivers/"+id.String(), true, &raw); err != nil {
		return nil, err
	}
	d := &domain.UnitDriver{
		ID:          raw.ID,
		DisplayName: DriverDisplayName(raw.FirstName, raw.LastName),
		AvatarURL:   raw.AvatarURL,
		Rating:      raw.Rating,
		TotalTrips:  raw.TotalTrips,
	}
	c.store(key, d)
	return d, nil
}

// GetPassenger reads a passenger's public name and photo (user-service,
// SERVICE token). A missing profile yields (nil, nil).
func (c *UnitClient) GetPassenger(ctx context.Context, id uuid.UUID) (*domain.PassengerInfo, error) {
	key := "passenger:" + id.String()
	if v, ok := c.cached(key); ok {
		return v.(*domain.PassengerInfo), nil
	}
	var raw struct {
		FirstName *string `json:"firstName"`
		LastName  *string `json:"lastName"`
		AvatarURL *string `json:"avatarUrl"`
	}
	found, err := c.getJSONOptional(ctx, c.userURL+"/api/v1/users/clients/"+id.String(), &raw)
	if err != nil || !found {
		return nil, err
	}
	first, last := "", ""
	if raw.FirstName != nil {
		first = *raw.FirstName
	}
	if raw.LastName != nil {
		last = *raw.LastName
	}
	p := &domain.PassengerInfo{AvatarURL: raw.AvatarURL}
	if strings.TrimSpace(first) != "" {
		p.DisplayName = DriverDisplayName(first, last)
	}
	c.store(key, p)
	return p, nil
}

// DriverDisplayName shows the first name and the last name's initial
// ("Carlos Mena" → "Carlos M."), the usual privacy level of ride apps.
func DriverDisplayName(first, last string) string {
	first = strings.TrimSpace(first)
	if f := strings.Fields(first); len(f) > 0 {
		first = f[0]
	}
	last = strings.TrimSpace(last)
	if first == "" {
		return "Conductor"
	}
	if last == "" {
		return first
	}
	initial := []rune(last)[0]
	return fmt.Sprintf("%s %s.", first, strings.ToUpper(string(initial)))
}

func (c *UnitClient) getJSON(ctx context.Context, url string, withToken bool, dst any) error {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, url, nil)
	if err != nil {
		return err
	}
	req.Header.Set("Accept", "application/json")
	if withToken && c.tokens != nil {
		tok, err := c.tokens.Token()
		if err != nil {
			return fmt.Errorf("service token: %w", err)
		}
		if tok != "" {
			req.Header.Set("Authorization", "Bearer "+tok)
		}
	}
	resp, err := c.httpClient.Do(req)
	if err != nil {
		return fmt.Errorf("unit lookup unreachable: %w", err)
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return fmt.Errorf("unit lookup %s returned %d", url, resp.StatusCode)
	}
	return json.NewDecoder(resp.Body).Decode(dst)
}

// getJSONOptional is getJSON with a SERVICE token that maps 404 to found=false.
func (c *UnitClient) getJSONOptional(ctx context.Context, url string, dst any) (bool, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, url, nil)
	if err != nil {
		return false, err
	}
	req.Header.Set("Accept", "application/json")
	if c.tokens != nil {
		tok, err := c.tokens.Token()
		if err != nil {
			return false, fmt.Errorf("service token: %w", err)
		}
		if tok != "" {
			req.Header.Set("Authorization", "Bearer "+tok)
		}
	}
	resp, err := c.httpClient.Do(req)
	if err != nil {
		return false, fmt.Errorf("unit lookup unreachable: %w", err)
	}
	defer resp.Body.Close()
	if resp.StatusCode == http.StatusNotFound {
		return false, nil
	}
	if resp.StatusCode != http.StatusOK {
		return false, fmt.Errorf("unit lookup %s returned %d", url, resp.StatusCode)
	}
	return true, json.NewDecoder(resp.Body).Decode(dst)
}

func (c *UnitClient) cached(key string) (any, bool) {
	c.mu.Lock()
	defer c.mu.Unlock()
	e, ok := c.cache[key]
	if !ok || time.Now().After(e.expiresAt) {
		return nil, false
	}
	return e.value, true
}

func (c *UnitClient) store(key string, v any) {
	c.mu.Lock()
	defer c.mu.Unlock()
	c.cache[key] = cacheEntry{value: v, expiresAt: time.Now().Add(c.ttl)}
}
