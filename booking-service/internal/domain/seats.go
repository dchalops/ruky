package domain

import "sort"

// ── Seat map ────────────────────────────────────────────────────────
//
// Seats are numbered 1..capacity: 1 is the front passenger seat, then the
// rear rows left to right. The passenger app draws the vehicle from capacity.

// SeatMap is what a passenger sees before booking a schedule on a date.
type SeatMap struct {
	// Units are the trips of the drivers who applied to the schedule and still
	// have free seats (the passenger chooses one and its seats).
	Units []UnitSeatMap `json:"units"`
	// WaitingPassengers booked a place without unit (waiting pool).
	WaitingPassengers int `json:"waitingPassengers"`
	// MinPassengers a unit needs to run (checked at ApplicationDeadline).
	MinPassengers int `json:"minPassengers"`
	// ApplicationDeadline: drivers can take the route until then (departure - 3 h).
	ApplicationDeadline string `json:"applicationDeadline,omitempty"`
	// WaitingClosed: booking without unit is no longer possible (deadline passed).
	WaitingClosed bool `json:"waitingClosed"`
	// Closed: nothing can be booked (deadline passed and no unit with room).
	Closed bool `json:"closed"`
}

// UnitSeatMap is one unit's seats. Seats are numbered 1..capacity: 1 is the
// front passenger seat, then the rear rows left to right.
type UnitSeatMap struct {
	TripInstanceID string    `json:"tripInstanceId"`
	Capacity       int       `json:"capacity"`
	OccupiedSeats  []int     `json:"occupiedSeats"`
	AvailableSeats int       `json:"availableSeats"`
	Passengers     int       `json:"passengers"`
	// InProgress: the unit already left and can still pick the passenger up
	// at the boarding stop (it has not passed it).
	InProgress bool      `json:"inProgress"`
	Unit       *UnitInfo `json:"unit"`
}

// Unit statuses: ASSIGNED → the trip already exists with this vehicle;
// TENTATIVE → matching's preview, confirmed when the booking is created.
const (
	UnitAssigned  = "ASSIGNED"
	UnitTentative = "TENTATIVE"
)

// UnitInfo is what the passenger sees of the vehicle and its driver. Only
// public data: no phone, documents or exact location.
type UnitInfo struct {
	Status  string       `json:"status"`
	Vehicle *UnitVehicle `json:"vehicle"`
	Driver  *UnitDriver  `json:"driver"`
}

type UnitVehicle struct {
	ID       string  `json:"id"`
	Plate    string  `json:"plate"`
	Brand    string  `json:"brand"`
	Model    string  `json:"model"`
	Year     int     `json:"year"`
	Color    string  `json:"color"`
	Capacity int     `json:"capacity"`
	PhotoURL *string `json:"photoUrl"`
}

// PassengerInfo is the public identity of a passenger shown to their driver.
type PassengerInfo struct {
	DisplayName string  `json:"displayName"` // "Ana P." (first name + last initial)
	AvatarURL   *string `json:"avatarUrl"`
}

type UnitDriver struct {
	ID          string   `json:"id"`
	DisplayName string   `json:"displayName"` // "Carlos M." (first name + last initial)
	AvatarURL   *string  `json:"avatarUrl"`
	Rating      *float64 `json:"rating"`
	TotalTrips  int      `json:"totalTrips"`
}

// EffectiveOccupied returns the occupied seat numbers of a trip. Bookings made
// before seats were numbered count in passengersCount but have no seat rows:
// they are shown as the highest free seats so the map never offers more seats
// than the trip can sell.
func EffectiveOccupied(capacity, passengersCount int, numbered []int) []int {
	taken := make(map[int]bool, capacity)
	for _, n := range numbered {
		if n >= 1 && n <= capacity {
			taken[n] = true
		}
	}
	for n := capacity; n >= 1 && len(taken) < passengersCount; n-- {
		taken[n] = true
	}
	out := make([]int, 0, len(taken))
	for n := range taken {
		out = append(out, n)
	}
	sort.Ints(out)
	return out
}

// AssignSeats validates the requested seat numbers against the trip, or picks
// the lowest free seats when none were requested.
func AssignSeats(capacity, passengersCount int, numbered, requested []int, seats int) ([]int, error) {
	occupied := map[int]bool{}
	for _, n := range EffectiveOccupied(capacity, passengersCount, numbered) {
		occupied[n] = true
	}

	if len(requested) == 0 {
		out := make([]int, 0, seats)
		for n := 1; n <= capacity && len(out) < seats; n++ {
			if !occupied[n] {
				out = append(out, n)
			}
		}
		if len(out) < seats {
			return nil, ErrCapacityFull
		}
		return out, nil
	}

	if len(requested) != seats {
		return nil, ErrInvalidSeatNumbers
	}
	seen := map[int]bool{}
	for _, n := range requested {
		if n < 1 || n > capacity || seen[n] {
			return nil, ErrInvalidSeatNumbers
		}
		seen[n] = true
		if occupied[n] {
			return nil, ErrSeatsUnavailable
		}
	}
	out := append([]int(nil), requested...)
	sort.Ints(out)
	return out, nil
}
