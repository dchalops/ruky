package geo

const base32 = "0123456789bcdefghjkmnpqrstuvwxyz"

// Encode returns a geohash string for the given lat/lng at the specified precision.
func Encode(lat, lng float64, precision int) string {
	minLat, maxLat := -90.0, 90.0
	minLng, maxLng := -180.0, 180.0

	result := make([]byte, 0, precision)
	bit := 0
	ch := 0
	isLng := true

	for len(result) < precision {
		if isLng {
			mid := (minLng + maxLng) / 2
			if lng >= mid {
				ch |= 1 << (4 - bit)
				minLng = mid
			} else {
				maxLng = mid
			}
		} else {
			mid := (minLat + maxLat) / 2
			if lat >= mid {
				ch |= 1 << (4 - bit)
				minLat = mid
			} else {
				maxLat = mid
			}
		}

		isLng = !isLng
		bit++

		if bit == 5 {
			result = append(result, base32[ch])
			bit = 0
			ch = 0
		}
	}

	return string(result)
}
