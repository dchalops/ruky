package client

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"sync"
	"time"

	"github.com/golang-jwt/jwt/v5"
	"github.com/google/uuid"
)

// Trip kinds that can be shared with a public link.
const (
	TripKindBooking = "BOOKING" // shared-route booking (booking-service)
	TripKindRide    = "RIDE"    // private ride (dispatch-service)
)

// ErrTripNotFound means the booking / ride does not exist or the caller may
// not read it.
var ErrTripNotFound = errors.New("trip not found")

// TripSnapshot is what the share page needs from the source service.
type TripSnapshot struct {
	PassengerID uuid.UUID
	DriverID    *uuid.UUID
	Status      string
	Ended       bool
}

// TripSourceClient reads a booking (booking-service) or a private ride
// (dispatch-service). With the passenger's Authorization it proves
// ownership; without it, a short-lived SERVICE token is minted (staff read).
type TripSourceClient struct {
	bookingURL  string
	dispatchURL string
	http        *http.Client
	secret      []byte

	mu      sync.Mutex
	token   string
	expires time.Time
}

func NewTripSourceClient(bookingURL, dispatchURL, jwtSecret string) *TripSourceClient {
	return &TripSourceClient{
		bookingURL:  bookingURL,
		dispatchURL: dispatchURL,
		http:        &http.Client{Timeout: 3 * time.Second},
		secret:      []byte(jwtSecret),
	}
}

// Fetch reads the trip. authorization "" → SERVICE token.
func (c *TripSourceClient) Fetch(ctx context.Context, kind string, id uuid.UUID, authorization string) (*TripSnapshot, error) {
	asService := authorization == ""
	if asService {
		tok, err := c.serviceToken()
		if err != nil {
			return nil, err
		}
		authorization = "Bearer " + tok
	}
	switch kind {
	case TripKindBooking:
		var b struct {
			UserID     uuid.UUID  `json:"userId"`
			DriverID   *uuid.UUID `json:"driverId"`
			Status     string     `json:"status"`
			TripStatus string     `json:"tripStatus"`
		}
		// End-user routes reject SERVICE tokens: services use share-status.
		path := fmt.Sprintf("%s/api/v1/bookings/%s", c.bookingURL, id)
		if asService {
			path += "/share-status"
		}
		if err := c.get(ctx, path, authorization, &b); err != nil {
			return nil, err
		}
		ended := map[string]bool{
			"COMPLETED": true, "CANCELLED_CLIENT": true, "CANCELLED_SYSTEM": true, "NO_SHOW": true,
		}[b.Status] || b.TripStatus == "COMPLETED" || b.TripStatus == "CANCELLED"
		return &TripSnapshot{PassengerID: b.UserID, DriverID: b.DriverID, Status: b.Status, Ended: ended}, nil
	case TripKindRide:
		var r struct {
			PassengerID uuid.UUID `json:"passenger_id"`
			DriverID    *string   `json:"driver_id"`
			Status      string    `json:"status"`
		}
		if err := c.get(ctx, fmt.Sprintf("%s/api/v1/dispatch/request/%s", c.dispatchURL, id), authorization, &r); err != nil {
			return nil, err
		}
		snap := &TripSnapshot{
			PassengerID: r.PassengerID,
			Status:      r.Status,
			Ended:       r.Status == "COMPLETED" || r.Status == "CANCELLED",
		}
		if r.DriverID != nil {
			if d, err := uuid.Parse(*r.DriverID); err == nil {
				snap.DriverID = &d
			}
		}
		return snap, nil
	}
	return nil, fmt.Errorf("unknown trip kind %q", kind)
}

func (c *TripSourceClient) get(ctx context.Context, url, authorization string, out interface{}) error {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, url, nil)
	if err != nil {
		return err
	}
	req.Header.Set("Authorization", authorization)
	resp, err := c.http.Do(req)
	if err != nil {
		return fmt.Errorf("trip source unreachable: %w", err)
	}
	defer resp.Body.Close()
	switch {
	case resp.StatusCode == http.StatusNotFound || resp.StatusCode == http.StatusForbidden:
		return ErrTripNotFound
	case resp.StatusCode != http.StatusOK:
		return fmt.Errorf("trip source returned %d", resp.StatusCode)
	}
	return json.NewDecoder(resp.Body).Decode(out)
}

// serviceToken mints (and caches) a 5-minute HS256 SERVICE JWT.
func (c *TripSourceClient) serviceToken() (string, error) {
	c.mu.Lock()
	defer c.mu.Unlock()
	now := time.Now()
	if c.token != "" && now.Add(30*time.Second).Before(c.expires) {
		return c.token, nil
	}
	exp := now.Add(5 * time.Minute)
	tok, err := jwt.NewWithClaims(jwt.SigningMethodHS256, jwt.MapClaims{
		"sub":  uuid.Nil.String(),
		"role": "SERVICE",
		"iss":  "location-service",
		"iat":  now.Unix(),
		"exp":  exp.Unix(),
		"jti":  uuid.NewString(),
	}).SignedString(c.secret)
	if err != nil {
		return "", err
	}
	c.token, c.expires = tok, exp
	return tok, nil
}
