package domain

import (
	"errors"
	"reflect"
	"testing"
)

func TestAssignSeats_AutoPicksLowestFree(t *testing.T) {
	got, err := AssignSeats(4, 2, []int{1, 3}, nil, 2)
	if err != nil {
		t.Fatal(err)
	}
	if !reflect.DeepEqual(got, []int{2, 4}) {
		t.Fatalf("got %v", got)
	}
}

func TestAssignSeats_RequestedFree(t *testing.T) {
	got, err := AssignSeats(4, 1, []int{1}, []int{4, 2}, 2)
	if err != nil {
		t.Fatal(err)
	}
	if !reflect.DeepEqual(got, []int{2, 4}) {
		t.Fatalf("got %v", got)
	}
}

func TestAssignSeats_RequestedTaken(t *testing.T) {
	_, err := AssignSeats(4, 1, []int{2}, []int{2}, 1)
	if !errors.Is(err, ErrSeatsUnavailable) {
		t.Fatalf("want SEATS_UNAVAILABLE, got %v", err)
	}
}

func TestAssignSeats_InvalidRequests(t *testing.T) {
	cases := [][]int{{5}, {0}, {1, 1}, {1, 2, 3}}
	for _, req := range cases {
		seats := len(req)
		if seats == 3 {
			seats = 2 // count mismatch
		}
		if _, err := AssignSeats(4, 0, nil, req, seats); !errors.Is(err, ErrInvalidSeatNumbers) {
			t.Fatalf("%v: want INVALID_SEAT_NUMBERS, got %v", req, err)
		}
	}
}

func TestAssignSeats_Full(t *testing.T) {
	if _, err := AssignSeats(4, 3, []int{1, 2, 3}, nil, 2); !errors.Is(err, ErrCapacityFull) {
		t.Fatalf("want CAPACITY_FULL, got %v", err)
	}
}

// Bookings without numbered seats (before migration 000003) occupy the
// highest free seats in the map.
func TestEffectiveOccupied_LegacyBookings(t *testing.T) {
	got := EffectiveOccupied(4, 3, []int{1})
	if !reflect.DeepEqual(got, []int{1, 3, 4}) {
		t.Fatalf("got %v", got)
	}
}
