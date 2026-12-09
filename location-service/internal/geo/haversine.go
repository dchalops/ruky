package geo

import "math"

const earthRadiusKm = 6371.0

func toRadians(deg float64) float64 {
	return deg * math.Pi / 180
}

// HaversineDistance returns distance in kilometers between two lat/lng points.
func HaversineDistance(lat1, lng1, lat2, lng2 float64) float64 {
	dLat := toRadians(lat2 - lat1)
	dLng := toRadians(lng2 - lng1)

	a := math.Sin(dLat/2)*math.Sin(dLat/2) +
		math.Cos(toRadians(lat1))*math.Cos(toRadians(lat2))*
			math.Sin(dLng/2)*math.Sin(dLng/2)
	c := 2 * math.Atan2(math.Sqrt(a), math.Sqrt(1-a))

	return earthRadiusKm * c
}

// CalculateSegmentDistance computes total distance between consecutive stops.
func CalculateSegmentDistance(stops []StopCoord, fromIdx, toIdx int) float64 {
	total := 0.0
	for i := fromIdx; i < toIdx; i++ {
		total += HaversineDistance(
			stops[i].Lat, stops[i].Lng,
			stops[i+1].Lat, stops[i+1].Lng,
		)
	}
	return total
}

// CalculateTotalRouteDistance computes distance over all stops.
func CalculateTotalRouteDistance(stops []StopCoord) float64 {
	return CalculateSegmentDistance(stops, 0, len(stops)-1)
}

type StopCoord struct {
	Lat float64
	Lng float64
}
