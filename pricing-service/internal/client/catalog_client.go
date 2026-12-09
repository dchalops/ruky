package client

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/url"
	"strconv"
	"time"

	"github.com/google/uuid"
	"github.com/ruky-app/pricing-service/internal/repository"
	"github.com/ruky-app/pricing-service/internal/usecase"
	"github.com/shopspring/decimal"
)

// CatalogClient reads pricing inputs from catalog-service.
//
// Rules, holidays and zones come from catalog's service-to-service read
// endpoints under /api/v1/internal (no user token; not routed by Kong).
// Stops and schedules use catalog's public read endpoints.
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

// getJSON GETs path and decodes the body into out. It returns found=false
// (and no error) on 404 so callers can map "not found" to a domain error.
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

// parseDecimals parses required decimal fields, failing on the first invalid one.
func parseDecimals(fields map[string]string) (map[string]decimal.Decimal, error) {
	out := make(map[string]decimal.Decimal, len(fields))
	for name, raw := range fields {
		d, err := decimal.NewFromString(raw)
		if err != nil {
			return nil, fmt.Errorf("catalog: invalid %s %q: %w", name, raw, err)
		}
		out[name] = d
	}
	return out, nil
}

// optionalDecimal parses a nullable decimal (zero when absent).
func optionalDecimal(raw *string) (decimal.Decimal, error) {
	if raw == nil || *raw == "" {
		return decimal.Zero, nil
	}
	return decimal.NewFromString(*raw)
}

// GetPricingRule returns the shared-route rule in force for routeID on date
// (catalog resolves route → category → global). nil when none applies.
func (c *CatalogClient) GetPricingRule(ctx context.Context, routeID uuid.UUID, date time.Time) (*repository.PricingRule, error) {
	path := fmt.Sprintf("/api/v1/internal/routes/%s/pricing-rule?date=%s", routeID, date.Format("2006-01-02"))

	var result struct {
		ID                uuid.UUID `json:"id"`
		RouteID           uuid.UUID `json:"routeId"`
		BaseFare          string    `json:"baseFare"`
		PerKm             string    `json:"perKm"`
		PerStop           string    `json:"perStop"`
		MinFare           string    `json:"minFare"`
		HolidayMultiplier string    `json:"holidayMultiplier"`
		PeakHours         []struct {
			Start      string `json:"start"`
			End        string `json:"end"`
			Multiplier string `json:"multiplier"`
		} `json:"peakHours"`
		PlatformPct          *string           `json:"platformPct"`
		OccupancyMultipliers map[string]string `json:"occupancyMultipliers"`
		FixedFarePerSeat     *string           `json:"fixedFarePerSeat"`
		ValidFrom            string            `json:"validFrom"`
		ValidTo              *string           `json:"validTo"`
	}

	found, err := c.getJSON(ctx, path, &result)
	if err != nil || !found {
		return nil, err
	}

	d, err := parseDecimals(map[string]string{
		"baseFare":          result.BaseFare,
		"perKm":             result.PerKm,
		"perStop":           result.PerStop,
		"minFare":           result.MinFare,
		"holidayMultiplier": result.HolidayMultiplier,
	})
	if err != nil {
		return nil, err
	}
	platformPct, err := optionalDecimal(result.PlatformPct)
	if err != nil {
		return nil, fmt.Errorf("catalog: invalid platformPct: %w", err)
	}
	fixedFare, err := optionalDecimal(result.FixedFarePerSeat)
	if err != nil {
		return nil, fmt.Errorf("catalog: invalid fixedFarePerSeat: %w", err)
	}

	validFrom, _ := time.Parse(time.RFC3339, result.ValidFrom)
	var validTo *time.Time
	if result.ValidTo != nil && *result.ValidTo != "" {
		if t, err := time.Parse(time.RFC3339, *result.ValidTo); err == nil {
			validTo = &t
		}
	}

	peakHours := make([]repository.PeakWindow, 0, len(result.PeakHours))
	for _, ph := range result.PeakHours {
		mult, err := decimal.NewFromString(ph.Multiplier)
		if err != nil {
			return nil, fmt.Errorf("catalog: invalid peak multiplier %q: %w", ph.Multiplier, err)
		}
		peakHours = append(peakHours, repository.PeakWindow{Start: ph.Start, End: ph.End, Multiplier: mult})
	}

	var occupancy map[int]decimal.Decimal
	if len(result.OccupancyMultipliers) > 0 {
		occupancy = make(map[int]decimal.Decimal, len(result.OccupancyMultipliers))
		for k, raw := range result.OccupancyMultipliers {
			pax, err := strconv.Atoi(k)
			if err != nil || pax < 1 {
				return nil, fmt.Errorf("catalog: invalid occupancy key %q", k)
			}
			m, err := decimal.NewFromString(raw)
			if err != nil {
				return nil, fmt.Errorf("catalog: invalid occupancy multiplier %q: %w", raw, err)
			}
			occupancy[pax] = m
		}
	}

	routeOut := result.RouteID
	if routeOut == uuid.Nil {
		routeOut = routeID
	}

	return &repository.PricingRule{
		ID:                   result.ID,
		RouteID:              routeOut,
		BaseFare:             d["baseFare"],
		PerKm:                d["perKm"],
		PerStop:              d["perStop"],
		MinFare:              d["minFare"],
		HolidayMult:          d["holidayMultiplier"],
		PeakHours:            peakHours,
		PlatformPct:          platformPct,
		OccupancyMultipliers: occupancy,
		FixedFarePerSeat:     fixedFare,
		ValidFrom:            validFrom,
		ValidTo:              validTo,
	}, nil
}

// GetStopsByRoute returns the route's stops (public catalog endpoint).
func (c *CatalogClient) GetStopsByRoute(ctx context.Context, routeID uuid.UUID) ([]repository.StopInfo, error) {
	var stops []repository.StopInfo
	found, err := c.getJSON(ctx, fmt.Sprintf("/api/v1/routes/%s/stops", routeID), &stops)
	if err != nil {
		return nil, err
	}
	if !found {
		return []repository.StopInfo{}, nil
	}
	return stops, nil
}

// GetSchedule returns the schedule (public catalog endpoint), nil when unknown.
func (c *CatalogClient) GetSchedule(ctx context.Context, scheduleID uuid.UUID) (*usecase.ScheduleInfo, error) {
	var result usecase.ScheduleInfo
	found, err := c.getJSON(ctx, fmt.Sprintf("/api/v1/schedules/%s", scheduleID), &result)
	if err != nil || !found {
		return nil, err
	}
	return &result, nil
}

// GetHolidays reports whether date is a holiday in country.
func (c *CatalogClient) GetHolidays(ctx context.Context, date time.Time, country string) (bool, error) {
	q := url.Values{}
	q.Set("date", date.Format("2006-01-02"))
	q.Set("country", country)

	var result struct {
		IsHoliday bool `json:"isHoliday"`
	}
	found, err := c.getJSON(ctx, "/api/v1/internal/holidays/check?"+q.Encode(), &result)
	if err != nil {
		return false, err
	}
	if !found {
		return false, errors.New("catalog holiday endpoint not found")
	}
	return result.IsHoliday, nil
}

type geoJSONPolygon struct {
	Type        string        `json:"type"`
	Coordinates [][][]float64 `json:"coordinates"`
}

// toLatLngRing converts a GeoJSON Polygon outer ring ([lng, lat]) into the
// [lat, lng] pairs expected by geo.PointInPolygon.
func toLatLngRing(g *geoJSONPolygon) [][]float64 {
	if g == nil || g.Type != "Polygon" || len(g.Coordinates) == 0 {
		return nil
	}
	ring := make([][]float64, 0, len(g.Coordinates[0]))
	for _, p := range g.Coordinates[0] {
		if len(p) < 2 {
			continue
		}
		ring = append(ring, []float64{p[1], p[0]})
	}
	return ring
}

// GetOperatingZones returns catalog's active operating zones.
func (c *CatalogClient) GetOperatingZones(ctx context.Context) ([]repository.OperatingZone, error) {
	var raw []struct {
		ID       uuid.UUID       `json:"id"`
		Name     string          `json:"name"`
		Active   bool            `json:"active"`
		Geometry *geoJSONPolygon `json:"geometry"`
	}
	if _, err := c.getJSON(ctx, "/api/v1/internal/zones/operating", &raw); err != nil {
		return nil, err
	}

	zones := make([]repository.OperatingZone, 0, len(raw))
	for _, z := range raw {
		zones = append(zones, repository.OperatingZone{
			ID: z.ID, Name: z.Name, Active: z.Active, Polygon: toLatLngRing(z.Geometry),
		})
	}
	return zones, nil
}

// GetPrivatePricingRule returns the private-ride rule for the category
// (catalog resolves category → global PRIVATE rule). nil when none applies.
func (c *CatalogClient) GetPrivatePricingRule(ctx context.Context, categoryID uuid.UUID, zoneID uuid.UUID, date time.Time) (*usecase.PrivatePricingRule, error) {
	q := url.Values{}
	q.Set("categoryId", categoryID.String())
	if zoneID != uuid.Nil {
		q.Set("zoneId", zoneID.String())
	}
	// Rule validity is by service-local (Quito) calendar day.
	q.Set("date", date.In(usecase.ServiceLocation).Format("2006-01-02"))

	var result struct {
		ID                 uuid.UUID             `json:"id"`
		BaseFare           string                `json:"baseFare"`
		PerKm              string                `json:"perKm"`
		PerMin             string                `json:"perMin"`
		MinFare            string                `json:"minFare"`
		NightSurchargePct  *string               `json:"nightSurchargePct"`
		AirportFee         *string               `json:"airportFee"`
		AirportZones       []usecase.AirportZone `json:"airportZones"`
		SurgeCap           *string               `json:"surgeCap"`
		CategoryMultiplier *string               `json:"categoryMultiplier"`
		PlatformPct        *string               `json:"platformPct"`
	}

	found, err := c.getJSON(ctx, "/api/v1/internal/pricing-rules/private?"+q.Encode(), &result)
	if err != nil || !found {
		return nil, err
	}

	d, err := parseDecimals(map[string]string{
		"baseFare": result.BaseFare,
		"perKm":    result.PerKm,
		"perMin":   result.PerMin,
		"minFare":  result.MinFare,
	})
	if err != nil {
		return nil, err
	}
	opt := map[string]*string{
		"nightSurchargePct":  result.NightSurchargePct,
		"airportFee":         result.AirportFee,
		"surgeCap":           result.SurgeCap,
		"categoryMultiplier": result.CategoryMultiplier,
		"platformPct":        result.PlatformPct,
	}
	o := make(map[string]decimal.Decimal, len(opt))
	for name, raw := range opt {
		v, err := optionalDecimal(raw)
		if err != nil {
			return nil, fmt.Errorf("catalog: invalid %s: %w", name, err)
		}
		o[name] = v
	}

	return &usecase.PrivatePricingRule{
		ID:                 result.ID,
		BaseFare:           d["baseFare"],
		PerKm:              d["perKm"],
		PerMin:             d["perMin"],
		MinFare:            d["minFare"],
		NightSurchargePct:  o["nightSurchargePct"],
		AirportFee:         o["airportFee"],
		AirportZones:       result.AirportZones,
		SurgeCap:           o["surgeCap"],
		CategoryMultiplier: o["categoryMultiplier"],
		PlatformPct:        o["platformPct"],
	}, nil
}

// GetSurgeZones returns the surge zones in effect now, with the instant at
// which each zone's current window ends.
func (c *CatalogClient) GetSurgeZones(ctx context.Context) ([]repository.SurgeZone, error) {
	var raw []struct {
		ID         uuid.UUID       `json:"id"`
		Name       string          `json:"name"`
		Multiplier string          `json:"multiplier"`
		ExpiresAt  time.Time       `json:"expiresAt"`
		Geometry   *geoJSONPolygon `json:"geometry"`
	}
	if _, err := c.getJSON(ctx, "/api/v1/internal/zones/surge", &raw); err != nil {
		return nil, err
	}

	zones := make([]repository.SurgeZone, 0, len(raw))
	for _, z := range raw {
		mult, err := decimal.NewFromString(z.Multiplier)
		if err != nil {
			return nil, fmt.Errorf("catalog: invalid surge multiplier %q: %w", z.Multiplier, err)
		}
		zones = append(zones, repository.SurgeZone{
			ID: z.ID, Name: z.Name, Multiplier: mult, ExpiresAt: z.ExpiresAt, Polygon: toLatLngRing(z.Geometry),
		})
	}
	return zones, nil
}
