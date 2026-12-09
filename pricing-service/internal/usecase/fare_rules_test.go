package usecase

import (
	"testing"
	"time"

	"github.com/shopspring/decimal"

	"github.com/ruky-app/pricing-service/internal/repository"
)

func d(s string) decimal.Decimal { return decimal.RequireFromString(s) }

func TestIsNightTime_UsesQuitoTime(t *testing.T) {
	cases := []struct {
		at   time.Time
		want bool
	}{
		{time.Date(2026, 11, 18, 23, 30, 0, 0, ServiceLocation), true},
		{time.Date(2026, 11, 18, 5, 59, 0, 0, ServiceLocation), true},
		{time.Date(2026, 11, 18, 6, 0, 0, 0, ServiceLocation), false},
		{time.Date(2026, 11, 18, 21, 59, 0, 0, ServiceLocation), false},
		{time.Date(2026, 11, 18, 22, 0, 0, 0, ServiceLocation), true},
		// 02:00 UTC = 21:00 Quito → day; 04:00 UTC = 23:00 Quito → night
		{time.Date(2026, 11, 19, 2, 0, 0, 0, time.UTC), false},
		{time.Date(2026, 11, 19, 4, 0, 0, 0, time.UTC), true},
		// 03:00 UTC = 22:00 Quito → night; 10:00 UTC = 05:00 Quito → night; 12:00 UTC = 07:00 Quito → day
		{time.Date(2026, 11, 19, 3, 0, 0, 0, time.UTC), true},
		{time.Date(2026, 11, 19, 10, 0, 0, 0, time.UTC), true},
		{time.Date(2026, 11, 19, 12, 0, 0, 0, time.UTC), false},
	}
	for _, c := range cases {
		if got := IsNightTime(c.at); got != c.want {
			t.Errorf("IsNightTime(%s) = %v, want %v", c.at, got, c.want)
		}
	}
}

func TestOccupancyMultiplier(t *testing.T) {
	// defaults when the rule has none
	for pax, want := range map[int]string{0: "2", 1: "2", 2: "1.5", 3: "1.2", 4: "1", 7: "1"} {
		if got := OccupancyMultiplier(nil, pax); !got.Equal(d(want)) {
			t.Errorf("default pax=%d: got %s want %s", pax, got, want)
		}
	}
	// rule values (admin form), missing / non-positive keys fall back
	rule := map[int]decimal.Decimal{1: d("1"), 2: d("0.85"), 3: d("0")}
	for pax, want := range map[int]string{1: "1", 2: "0.85", 3: "1.2", 5: "1"} {
		if got := OccupancyMultiplier(rule, pax); !got.Equal(d(want)) {
			t.Errorf("rule pax=%d: got %s want %s", pax, got, want)
		}
	}
}

func TestIsAirportPoint(t *testing.T) {
	uio := []AirportZone{{Name: "UIO", Lat: -0.1292, Lng: -78.3575, RadiusKm: 2.5}}
	if !IsAirportPoint(-0.1300, -78.3600, uio, nil) {
		t.Error("point next to UIO should be an airport")
	}
	if IsAirportPoint(-0.1807, -78.4678, uio, nil) { // La Carolina
		t.Error("La Carolina is not an airport")
	}
	// legacy convention: active operating zone named "...aeropuerto..."
	zones := []repository.OperatingZone{{
		Name: "Zona AEROPUERTO", Active: true,
		Polygon: [][]float64{{-0.2, -78.5}, {-0.2, -78.4}, {-0.1, -78.4}, {-0.1, -78.5}, {-0.2, -78.5}},
	}}
	if !IsAirportPoint(-0.15, -78.45, nil, zones) {
		t.Error("point inside an airport-named zone should be an airport")
	}
	zones[0].Active = false
	if IsAirportPoint(-0.15, -78.45, nil, zones) {
		t.Error("inactive zone must be ignored")
	}
}

func privateRule() *PrivatePricingRule {
	return &PrivatePricingRule{
		BaseFare: d("1.50"), PerKm: d("0.40"), PerMin: d("0.10"), MinFare: d("2.50"),
		CategoryMultiplier: d("1"), NightSurchargePct: d("0"), AirportFee: d("0"),
	}
}

func TestComputePrivateFare_DayNoExtras(t *testing.T) {
	// docs example P1: 1.50 + 0.40·8 + 0.10·20 = 6.70
	pf := ComputePrivateFare(privateRule(), d("8"), d("20"), d("1"), false, false)
	if !pf.Fare.Equal(d("6.70")) || !pf.NightSurcharge.IsZero() || !pf.AirportFee.IsZero() {
		t.Fatalf("unexpected %+v", pf)
	}
}

func TestComputePrivateFare_AdminFormFields(t *testing.T) {
	r := privateRule()
	r.CategoryMultiplier = d("1.5")
	r.NightSurchargePct = d("0.25")
	r.AirportFee = d("2")

	// 6.70 × surge 1.2 × category 1.5 = 12.06; night +25% = 3.015→3.02; airport +2 → 17.08
	pf := ComputePrivateFare(r, d("8"), d("20"), d("1.2"), true, true)
	if !pf.CategoryMultiplier.Equal(d("1.5")) || !pf.SurgeMultiplier.Equal(d("1.2")) {
		t.Fatalf("multipliers %+v", pf)
	}
	if !pf.NightSurcharge.Equal(d("3.02")) || !pf.AirportFee.Equal(d("2")) || !pf.Fare.Equal(d("17.08")) {
		t.Fatalf("unexpected %+v", pf)
	}

	// same rule by day and away from the airport: only the multipliers apply
	pf = ComputePrivateFare(r, d("8"), d("20"), d("1"), false, false)
	if !pf.Fare.Equal(d("10.05")) || !pf.NightSurcharge.IsZero() || !pf.AirportFee.IsZero() {
		t.Fatalf("unexpected %+v", pf)
	}
}

func TestComputePrivateFare_MinimumAndNeutralDefaults(t *testing.T) {
	r := privateRule()
	r.CategoryMultiplier = decimal.Zero // not set → ×1
	pf := ComputePrivateFare(r, d("0.5"), d("1"), decimal.Zero, false, false)
	if !pf.Fare.Equal(d("2.50")) || !pf.CategoryMultiplier.Equal(d("1")) || !pf.SurgeMultiplier.Equal(d("1")) {
		t.Fatalf("unexpected %+v", pf)
	}
	// night surcharge is a percentage of the fare, applied after the minimum
	r.NightSurchargePct = d("0.20")
	pf = ComputePrivateFare(r, d("0.5"), d("1"), d("1"), true, false)
	if !pf.NightSurcharge.Equal(d("0.5")) || !pf.Fare.Equal(d("3.00")) {
		t.Fatalf("unexpected %+v", pf)
	}
}
