package domain

import "time"

// DispatchMetrics are back-office KPIs for private rides.
type DispatchMetrics struct {
	// ActiveTrips counts requests in ASSIGNED, DRIVER_ARRIVED or ON_TRIP.
	ActiveTrips int
	// AvgPickupETASeconds averages the pickup ETA of offers accepted in the window.
	AvgPickupETASeconds float64
	// AcceptanceRate = accepted / (accepted + rejected + expired) offers in the window (0..1).
	AcceptanceRate float64
	// CancellationRate = cancelled / (completed + cancelled) requests that ended in the window (0..1).
	CancellationRate float64
	Since            time.Time
}
