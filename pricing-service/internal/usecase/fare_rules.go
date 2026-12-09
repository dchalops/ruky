package usecase

import (
	"strings"
	"time"

	"github.com/shopspring/decimal"

	"github.com/ruky-app/pricing-service/internal/geo"
	"github.com/ruky-app/pricing-service/internal/repository"
)

// ServiceLocation is Quito's local time (America/Guayaquil, fixed UTC-5, no
// DST). A fixed zone avoids depending on tzdata inside the container.
var ServiceLocation = time.FixedZone("America/Guayaquil", -5*60*60)

// Night window of the private-ride night surcharge, service-local hours:
// [NightStartHour:00, 24:00) ∪ [00:00, NightEndHour:00).
const (
	NightStartHour = 22
	NightEndHour   = 6
)

// IsNightTime reports whether t falls in the night-surcharge window
// (22:00–06:00 America/Guayaquil), whatever the offset t was sent with.
func IsNightTime(t time.Time) bool {
	h := t.In(ServiceLocation).Hour()
	return h >= NightStartHour || h < NightEndHour
}

// DefaultOccupancyMultipliers is applied when a shared rule has no
// occupancy multipliers of its own (catalog DEFAULT_OCCUPANCY_MULTIPLIERS).
// Key = expected passengers; 4 means "4 or more".
var DefaultOccupancyMultipliers = map[int]decimal.Decimal{
	1: decimal.RequireFromString("2.00"),
	2: decimal.RequireFromString("1.50"),
	3: decimal.RequireFromString("1.20"),
	4: decimal.RequireFromString("1.00"),
}

// OccupancyMultiplier returns the multiplier for the expected passengers:
// the rule's value when set (and positive), otherwise the default.
func OccupancyMultiplier(rule map[int]decimal.Decimal, expectedPassengers int) decimal.Decimal {
	key := expectedPassengers
	if key >= 4 {
		key = 4
	}
	if key < 1 {
		key = 1
	}
	if m, ok := rule[key]; ok && m.IsPositive() {
		return m
	}
	return DefaultOccupancyMultipliers[key]
}

// AirportZone is an airport where the private-ride airport fee applies when
// the origin or the destination is within RadiusKm of (Lat, Lng). Catalog
// sends them from system parameter AIRPORT_ZONES.
type AirportZone struct {
	Name     string  `json:"name"`
	Lat      float64 `json:"lat"`
	Lng      float64 `json:"lng"`
	RadiusKm float64 `json:"radiusKm"`
}

// IsAirportPoint reports whether (lat, lng) is at an airport: within the
// radius of one of the airports, or inside an active operating zone whose
// name contains "aeropuerto" (legacy naming convention, case-insensitive).
func IsAirportPoint(lat, lng float64, airports []AirportZone, zones []repository.OperatingZone) bool {
	for _, a := range airports {
		if a.RadiusKm > 0 && geo.HaversineDistance(lat, lng, a.Lat, a.Lng) <= a.RadiusKm {
			return true
		}
	}
	for _, z := range zones {
		if z.Active && strings.Contains(strings.ToLower(z.Name), "aeropuerto") && geo.PointInPolygon(lat, lng, z.Polygon) {
			return true
		}
	}
	return false
}

// PrivateFare is the result of the private-ride formula.
type PrivateFare struct {
	DistanceCharge     decimal.Decimal
	TimeCharge         decimal.Decimal
	SurgeMultiplier    decimal.Decimal
	CategoryMultiplier decimal.Decimal
	NightSurcharge     decimal.Decimal
	AirportFee         decimal.Decimal
	Fare               decimal.Decimal
}

// ComputePrivateFare applies the private-ride formula of the admin pricing
// form (docs/06-algoritmos/04-pricing.md §7):
//
//	fare = max(base + perKm·km + perMin·min, minFare)
//	fare = fare × surge × categoryMultiplier
//	fare += fare × nightSurchargePct      (22:00–06:00 only)
//	fare += airportFee                    (origin or destination at an airport)
//	fare = round(max(fare, minFare), 2)
func ComputePrivateFare(rule *PrivatePricingRule, distanceKm, durationMin, surgeMult decimal.Decimal, night, airport bool) PrivateFare {
	out := PrivateFare{
		DistanceCharge:  rule.PerKm.Mul(distanceKm),
		TimeCharge:      rule.PerMin.Mul(durationMin),
		SurgeMultiplier: surgeMult,
	}
	if !out.SurgeMultiplier.IsPositive() {
		out.SurgeMultiplier = decimal.NewFromInt(1)
	}

	fare := rule.BaseFare.Add(out.DistanceCharge).Add(out.TimeCharge)
	if fare.LessThan(rule.MinFare) {
		fare = rule.MinFare
	}
	fare = fare.Mul(out.SurgeMultiplier)

	out.CategoryMultiplier = rule.CategoryMultiplier
	if !out.CategoryMultiplier.IsPositive() {
		out.CategoryMultiplier = decimal.NewFromInt(1)
	}
	fare = fare.Mul(out.CategoryMultiplier)

	out.NightSurcharge = decimal.Zero
	if night && rule.NightSurchargePct.IsPositive() {
		out.NightSurcharge = fare.Mul(rule.NightSurchargePct).Round(2)
		fare = fare.Add(out.NightSurcharge)
	}

	out.AirportFee = decimal.Zero
	if airport && rule.AirportFee.IsPositive() {
		out.AirportFee = rule.AirportFee.Round(2)
		fare = fare.Add(out.AirportFee)
	}

	if fare.LessThan(rule.MinFare) {
		fare = rule.MinFare
	}
	out.Fare = fare.Round(2)
	return out
}
