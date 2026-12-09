package geo

import (
	"math"
	"time"
)

// InitialBearing returns the initial bearing (in degrees) from point 1 to point 2.
func InitialBearing(lat1, lng1, lat2, lng2 float64) float64 {
	lat1R := toRadians(lat1)
	lat2R := toRadians(lat2)
	dLng := toRadians(lng2 - lng1)

	y := math.Sin(dLng) * math.Cos(lat2R)
	x := math.Cos(lat1R)*math.Sin(lat2R) -
		math.Sin(lat1R)*math.Cos(lat2R)*math.Cos(dLng)

	bearing := math.Atan2(y, x)
	// Convert to degrees and normalize to 0-360
	return math.Mod(bearing*180/math.Pi+360, 360)
}

// SpeedKmH calculates speed in km/h given distance in km and duration.
func SpeedKmH(distKm float64, duration time.Duration) float64 {
	hours := duration.Hours()
	if hours <= 0 {
		return 0
	}
	return distKm / hours
}

// PointInCircle checks if a point (lat, lng) is within radiusKm of center.
func PointInCircle(lat, lng, centerLat, centerLng, radiusKm float64) bool {
	return HaversineDistance(lat, lng, centerLat, centerLng) <= radiusKm
}
