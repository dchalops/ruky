package dto

import (
	"fmt"
	"strconv"
	"strings"

	"github.com/google/uuid"
)

// privateTripPrefix: the driver app reports private rides as
// tripInstanceId = "private-{dispatchRequestId}".
const privateTripPrefix = "private-"

// PingRequest is the body of POST /api/v1/locations/ping.
// Both camelCase and snake_case keys are accepted; the driver app sends
// tripInstanceId / categoryId / vehiclePlate.
type PingRequest struct {
	Lat      float64 `json:"lat" validate:"required"`
	Lng      float64 `json:"lng" validate:"required"`
	Heading  float64 `json:"heading"`
	Speed    float64 `json:"speed"`
	Accuracy float64 `json:"accuracy" validate:"required,gt=0"`

	TripID              string `json:"tripId,omitempty"`
	TripInstanceID      string `json:"tripInstanceId,omitempty"`
	TripInstanceIDSnake string `json:"trip_instance_id,omitempty"`
	TripIDSnake         string `json:"trip_id,omitempty"`

	CategoryID      string `json:"categoryId,omitempty"`
	CategoryIDSnake string `json:"category_id,omitempty"`

	VehiclePlate      string `json:"vehiclePlate,omitempty"`
	VehiclePlateSnake string `json:"vehicle_plate,omitempty"`

	DispatchRequestID      string `json:"dispatchRequestId,omitempty"`
	DispatchRequestIDSnake string `json:"dispatch_request_id,omitempty"`
	RequestID              string `json:"requestId,omitempty"`
	RequestIDSnake         string `json:"request_id,omitempty"`
}

// NormalizedPing is a PingRequest with aliases resolved and ids parsed.
type NormalizedPing struct {
	TripInstanceID    *uuid.UUID
	CategoryID        *uuid.UUID
	VehiclePlate      string
	DispatchRequestID string
}

// Normalize resolves key aliases and parses ids. A trip id of the form
// "private-{uuid}" is treated as a private-ride (dispatch request) id.
func (r PingRequest) Normalize() (NormalizedPing, error) {
	var out NormalizedPing

	out.DispatchRequestID = firstNonEmpty(r.DispatchRequestID, r.DispatchRequestIDSnake, r.RequestID, r.RequestIDSnake)

	if trip := firstNonEmpty(r.TripInstanceID, r.TripID, r.TripInstanceIDSnake, r.TripIDSnake); trip != "" {
		if strings.HasPrefix(trip, privateTripPrefix) {
			if out.DispatchRequestID == "" {
				out.DispatchRequestID = strings.TrimPrefix(trip, privateTripPrefix)
			}
		} else {
			id, err := uuid.Parse(trip)
			if err != nil {
				return out, fmt.Errorf("tripInstanceId: invalid UUID %q", trip)
			}
			out.TripInstanceID = &id
		}
	}

	if out.DispatchRequestID != "" {
		if _, err := uuid.Parse(out.DispatchRequestID); err != nil {
			return out, fmt.Errorf("dispatchRequestId: invalid UUID %q", out.DispatchRequestID)
		}
	}

	if cat := firstNonEmpty(r.CategoryID, r.CategoryIDSnake); cat != "" {
		id, err := uuid.Parse(cat)
		if err != nil {
			return out, fmt.Errorf("categoryId: invalid UUID %q", cat)
		}
		out.CategoryID = &id
	}

	out.VehiclePlate = firstNonEmpty(r.VehiclePlate, r.VehiclePlateSnake)
	return out, nil
}

// NearbyQuery holds GET /api/v1/locations/drivers/nearby parameters.
type NearbyQuery struct {
	Lat        float64    `validate:"required"`
	Lng        float64    `validate:"required"`
	RadiusKm   float64    `validate:"omitempty,gt=0,max=50"`
	Limit      int        `validate:"omitempty,min=1,max=100"`
	CategoryID *uuid.UUID `validate:"-"`
}

// QueryGetter returns the raw value of a query parameter ("" if absent).
type QueryGetter func(key string) string

// ParseNearbyQuery reads the nearby-drivers query accepting both spellings:
// radiusKm | radius_km and categoryId | category_id (dispatch-service and the
// apps have used both).
func ParseNearbyQuery(get QueryGetter) (NearbyQuery, error) {
	var q NearbyQuery
	var err error

	if q.Lat, err = parseFloat(get, "lat"); err != nil {
		return q, err
	}
	if q.Lng, err = parseFloat(get, "lng"); err != nil {
		return q, err
	}
	if q.RadiusKm, err = parseFloat(get, "radiusKm", "radius_km"); err != nil {
		return q, err
	}
	if raw, key := lookup(get, "limit"); raw != "" {
		if q.Limit, err = strconv.Atoi(raw); err != nil {
			return q, fmt.Errorf("%s: invalid integer %q", key, raw)
		}
	}
	if raw, key := lookup(get, "categoryId", "category_id"); raw != "" {
		id, err := uuid.Parse(raw)
		if err != nil {
			return q, fmt.Errorf("%s: invalid UUID %q", key, raw)
		}
		q.CategoryID = &id
	}
	return q, nil
}

func parseFloat(get QueryGetter, keys ...string) (float64, error) {
	raw, key := lookup(get, keys...)
	if raw == "" {
		return 0, nil
	}
	v, err := strconv.ParseFloat(raw, 64)
	if err != nil {
		return 0, fmt.Errorf("%s: invalid number %q", key, raw)
	}
	return v, nil
}

func lookup(get QueryGetter, keys ...string) (string, string) {
	for _, k := range keys {
		if v := strings.TrimSpace(get(k)); v != "" {
			return v, k
		}
	}
	return "", keys[0]
}

func firstNonEmpty(values ...string) string {
	for _, v := range values {
		if v = strings.TrimSpace(v); v != "" {
			return v
		}
	}
	return ""
}

type WSEvent struct {
	Type    string      `json:"type"`
	Payload interface{} `json:"payload"`
}
