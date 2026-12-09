package client

import (
	"context"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/shopspring/decimal"
)

func newTestCatalog(t *testing.T, routes map[string]string) (*CatalogClient, *[]string) {
	t.Helper()
	var seen []string
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		seen = append(seen, r.URL.RequestURI())
		body, ok := routes[r.URL.Path]
		if !ok {
			w.WriteHeader(http.StatusNotFound)
			_, _ = w.Write([]byte(`{"type":"NOT_FOUND"}`))
			return
		}
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(body))
	}))
	t.Cleanup(srv.Close)
	return NewCatalogClient(srv.URL), &seen
}

func TestGetPricingRule_MapsInternalContract(t *testing.T) {
	routeID := uuid.MustParse("11111111-1111-4111-8111-111111111111")
	c, seen := newTestCatalog(t, map[string]string{
		"/api/v1/internal/routes/" + routeID.String() + "/pricing-rule": `{
			"id":"22222222-2222-4222-8222-222222222222","routeId":"` + routeID.String() + `",
			"baseFare":"1","perKm":"0.3","perStop":"0.15","minFare":"1.5","holidayMultiplier":"1.3",
			"peakHours":[{"start":"07:00","end":"09:00","multiplier":"1.25"}],
			"platformPct":"0.15","occupancyMultipliers":{"1":"1","2":"0.85","3":"0.75","4":"0.65"},
			"validFrom":"2026-11-17T22:30:00.123Z","validTo":null}`,
	})

	date := time.Date(2026, 11, 18, 0, 0, 0, 0, time.UTC)
	rule, err := c.GetPricingRule(context.Background(), routeID, date)
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if (*seen)[0] != "/api/v1/internal/routes/"+routeID.String()+"/pricing-rule?date=2026-11-18" {
		t.Fatalf("unexpected request %q", (*seen)[0])
	}
	checks := map[string][2]decimal.Decimal{
		"baseFare":    {rule.BaseFare, decimal.RequireFromString("1")},
		"perKm":       {rule.PerKm, decimal.RequireFromString("0.3")},
		"perStop":     {rule.PerStop, decimal.RequireFromString("0.15")},
		"minFare":     {rule.MinFare, decimal.RequireFromString("1.5")},
		"holiday":     {rule.HolidayMult, decimal.RequireFromString("1.3")},
		"platformPct": {rule.PlatformPct, decimal.RequireFromString("0.15")},
		"peak":        {rule.PeakHours[0].Multiplier, decimal.RequireFromString("1.25")},
		"occupancy2":  {rule.OccupancyMultipliers[2], decimal.RequireFromString("0.85")},
		"occupancy4":  {rule.OccupancyMultipliers[4], decimal.RequireFromString("0.65")},
	}
	for name, v := range checks {
		if !v[0].Equal(v[1]) {
			t.Errorf("%s = %s, want %s", name, v[0], v[1])
		}
	}
	if rule.ValidTo != nil || rule.ValidFrom.IsZero() {
		t.Errorf("validity not mapped: from=%v to=%v", rule.ValidFrom, rule.ValidTo)
	}
}

func TestGetPricingRule_NotFoundIsNil(t *testing.T) {
	c, _ := newTestCatalog(t, map[string]string{})
	rule, err := c.GetPricingRule(context.Background(), uuid.New(), time.Now())
	if err != nil || rule != nil {
		t.Fatalf("want (nil, nil), got (%v, %v)", rule, err)
	}
}

func TestGetPricingRule_RejectsInvalidDecimal(t *testing.T) {
	routeID := uuid.New()
	c, _ := newTestCatalog(t, map[string]string{
		"/api/v1/internal/routes/" + routeID.String() + "/pricing-rule": `{"baseFare":"abc","perKm":"0.3","perStop":"0","minFare":"1","holidayMultiplier":"1"}`,
	})
	if _, err := c.GetPricingRule(context.Background(), routeID, time.Now()); err == nil {
		t.Fatal("expected error for invalid baseFare")
	}
}

func TestGetPricingRule_MissingPlatformPctIsZero(t *testing.T) {
	routeID := uuid.New()
	c, _ := newTestCatalog(t, map[string]string{
		"/api/v1/internal/routes/" + routeID.String() + "/pricing-rule": `{"baseFare":"1","perKm":"0.3","perStop":"0","minFare":"1","holidayMultiplier":"1.3","peakHours":[],"platformPct":null}`,
	})
	rule, err := c.GetPricingRule(context.Background(), routeID, time.Now())
	if err != nil {
		t.Fatal(err)
	}
	if !rule.PlatformPct.IsZero() || len(rule.PeakHours) != 0 || rule.RouteID != routeID || rule.OccupancyMultipliers != nil {
		t.Fatalf("unexpected rule %+v", rule)
	}
}

func TestGetHolidays(t *testing.T) {
	c, seen := newTestCatalog(t, map[string]string{
		"/api/v1/internal/holidays/check": `{"date":"2026-12-25","country":"EC","isHoliday":true}`,
	})
	ok, err := c.GetHolidays(context.Background(), time.Date(2026, 12, 25, 0, 0, 0, 0, time.UTC), "EC")
	if err != nil || !ok {
		t.Fatalf("want holiday, got %v %v", ok, err)
	}
	if (*seen)[0] != "/api/v1/internal/holidays/check?country=EC&date=2026-12-25" {
		t.Fatalf("unexpected request %q", (*seen)[0])
	}
}

func TestGetOperatingZones_ConvertsGeoJSONToLatLng(t *testing.T) {
	c, _ := newTestCatalog(t, map[string]string{
		"/api/v1/internal/zones/operating": `[{"id":"33333333-3333-4333-8333-333333333333","name":"Quito","active":true,
			"geometry":{"type":"Polygon","coordinates":[[[-78.6,-0.4],[-78.3,-0.4],[-78.3,-0.0],[-78.6,-0.0],[-78.6,-0.4]]]}}]`,
	})
	zones, err := c.GetOperatingZones(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	if len(zones) != 1 || !zones[0].Active || len(zones[0].Polygon) != 5 {
		t.Fatalf("unexpected zones %+v", zones)
	}
	if p := zones[0].Polygon[0]; p[0] != -0.4 || p[1] != -78.6 {
		t.Fatalf("want [lat,lng]=[-0.4,-78.6], got %v", p)
	}
}

func TestGetSurgeZones(t *testing.T) {
	c, _ := newTestCatalog(t, map[string]string{
		"/api/v1/internal/zones/surge": `[{"id":"44444444-4444-4444-8444-444444444444","name":"Centro","multiplier":"1.50",
			"expiresAt":"2026-11-18T14:00:00.000Z",
			"geometry":{"type":"Polygon","coordinates":[[[-78.52,-0.23],[-78.49,-0.23],[-78.49,-0.20],[-78.52,-0.23]]]}}]`,
	})
	zones, err := c.GetSurgeZones(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	if len(zones) != 1 || !zones[0].Multiplier.Equal(decimal.RequireFromString("1.5")) || zones[0].ExpiresAt.IsZero() {
		t.Fatalf("unexpected zones %+v", zones)
	}
}

func TestGetPrivatePricingRule(t *testing.T) {
	cat := uuid.New()
	c, seen := newTestCatalog(t, map[string]string{
		"/api/v1/internal/pricing-rules/private": `{"id":"55555555-5555-4555-8555-555555555555","baseFare":"1.5","perKm":"0.4","perMin":"0.1","minFare":"2.5",
			"nightSurchargePct":"0.25","airportFee":"2","categoryMultiplier":"1.3","surgeCap":"3","platformPct":"0.15",
			"airportZones":[{"name":"Aeropuerto UIO","lat":-0.1292,"lng":-78.3575,"radiusKm":2.5}]}`,
	})
	// 03:00 UTC on the 19th is still the 18th in Quito
	rule, err := c.GetPrivatePricingRule(context.Background(), cat, uuid.Nil, time.Date(2026, 11, 19, 3, 0, 0, 0, time.UTC))
	if err != nil {
		t.Fatal(err)
	}
	if !rule.PerMin.Equal(decimal.RequireFromString("0.1")) || !rule.SurgeCap.Equal(decimal.NewFromInt(3)) {
		t.Fatalf("unexpected rule %+v", rule)
	}
	if !rule.NightSurchargePct.Equal(decimal.RequireFromString("0.25")) || !rule.AirportFee.Equal(decimal.NewFromInt(2)) ||
		!rule.CategoryMultiplier.Equal(decimal.RequireFromString("1.3")) {
		t.Fatalf("form fields not mapped: %+v", rule)
	}
	if len(rule.AirportZones) != 1 || rule.AirportZones[0].RadiusKm != 2.5 || rule.AirportZones[0].Lat != -0.1292 {
		t.Fatalf("airport zones not mapped: %+v", rule.AirportZones)
	}
	want := "/api/v1/internal/pricing-rules/private?categoryId=" + cat.String() + "&date=2026-11-18"
	if (*seen)[0] != want {
		t.Fatalf("request %q, want %q", (*seen)[0], want)
	}
}

func TestGetSchedule_NotFoundIsNil(t *testing.T) {
	c, _ := newTestCatalog(t, map[string]string{})
	s, err := c.GetSchedule(context.Background(), uuid.New())
	if err != nil || s != nil {
		t.Fatalf("want (nil, nil), got (%v, %v)", s, err)
	}
}

func TestEstimateDirections(t *testing.T) {
	// Plaza Grande → La Carolina ≈ 4.5 km straight line
	d := EstimateDirections(-0.2202, -78.5123, -0.1825, -78.4845)
	if d.DistanceMeters < 5000 || d.DistanceMeters > 8000 || d.DurationSeconds <= 0 {
		t.Fatalf("unexpected estimate %+v", d)
	}
}
