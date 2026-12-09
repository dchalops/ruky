package dto

import (
	"testing"

	"github.com/google/uuid"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func getter(m map[string]string) QueryGetter {
	return func(k string) string { return m[k] }
}

func TestParseNearbyQuery_CamelCase(t *testing.T) {
	cat := uuid.New()
	q, err := ParseNearbyQuery(getter(map[string]string{
		"lat": "-0.18", "lng": "-78.46", "radiusKm": "3.5", "limit": "7", "categoryId": cat.String(),
	}))
	require.NoError(t, err)
	assert.Equal(t, -0.18, q.Lat)
	assert.Equal(t, -78.46, q.Lng)
	assert.Equal(t, 3.5, q.RadiusKm)
	assert.Equal(t, 7, q.Limit)
	require.NotNil(t, q.CategoryID)
	assert.Equal(t, cat, *q.CategoryID)
}

func TestParseNearbyQuery_SnakeCase(t *testing.T) {
	cat := uuid.New()
	q, err := ParseNearbyQuery(getter(map[string]string{
		"lat": "-0.18", "lng": "-78.46", "radius_km": "2", "category_id": cat.String(),
	}))
	require.NoError(t, err)
	assert.Equal(t, 2.0, q.RadiusKm)
	require.NotNil(t, q.CategoryID)
	assert.Equal(t, cat, *q.CategoryID)
}

func TestParseNearbyQuery_CamelCaseWins(t *testing.T) {
	q, err := ParseNearbyQuery(getter(map[string]string{
		"lat": "1", "lng": "1", "radiusKm": "4", "radius_km": "9",
	}))
	require.NoError(t, err)
	assert.Equal(t, 4.0, q.RadiusKm)
}

func TestParseNearbyQuery_Invalid(t *testing.T) {
	_, err := ParseNearbyQuery(getter(map[string]string{"lat": "1", "lng": "1", "category_id": "nope"}))
	assert.ErrorContains(t, err, "category_id")

	_, err = ParseNearbyQuery(getter(map[string]string{"lat": "x", "lng": "1"}))
	assert.ErrorContains(t, err, "lat")
}

func TestPingNormalize_DriverAppKeys(t *testing.T) {
	trip, cat := uuid.New(), uuid.New()
	n, err := PingRequest{
		TripInstanceID: trip.String(), CategoryID: cat.String(), VehiclePlate: "PBA-1234",
	}.Normalize()
	require.NoError(t, err)
	require.NotNil(t, n.TripInstanceID)
	assert.Equal(t, trip, *n.TripInstanceID)
	assert.Equal(t, cat, *n.CategoryID)
	assert.Equal(t, "PBA-1234", n.VehiclePlate)
}

func TestPingNormalize_LegacyAndSnakeKeys(t *testing.T) {
	trip, cat := uuid.New(), uuid.New()
	n, err := PingRequest{
		TripID: trip.String(), CategoryIDSnake: cat.String(), VehiclePlateSnake: "ABC-1",
	}.Normalize()
	require.NoError(t, err)
	assert.Equal(t, trip, *n.TripInstanceID)
	assert.Equal(t, cat, *n.CategoryID)
	assert.Equal(t, "ABC-1", n.VehiclePlate)
}

func TestPingNormalize_PrivateRidePrefix(t *testing.T) {
	req := uuid.New()
	n, err := PingRequest{TripInstanceID: "private-" + req.String()}.Normalize()
	require.NoError(t, err)
	assert.Nil(t, n.TripInstanceID)
	assert.Equal(t, req.String(), n.DispatchRequestID)
}

func TestPingNormalize_InvalidTrip(t *testing.T) {
	_, err := PingRequest{TripInstanceID: "not-a-uuid"}.Normalize()
	assert.Error(t, err)
}
