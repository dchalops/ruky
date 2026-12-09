package client

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/golang-jwt/jwt/v5"
	"github.com/google/uuid"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

const testSecret = "test-secret-at-least-32-characters-long"

func assertServiceToken(t *testing.T, r *http.Request) {
	t.Helper()
	auth := r.Header.Get("Authorization")
	require.True(t, strings.HasPrefix(auth, "Bearer "), "missing bearer token")
	tok, err := jwt.Parse(strings.TrimPrefix(auth, "Bearer "), func(*jwt.Token) (interface{}, error) {
		return []byte(testSecret), nil
	})
	require.NoError(t, err)
	claims := tok.Claims.(jwt.MapClaims)
	assert.Equal(t, ServiceRole, claims["role"])
	_, err = uuid.Parse(claims["sub"].(string))
	assert.NoError(t, err, "sub must be a UUID (parsed as uuid.UUID by callee middlewares)")
}

func TestLocationClient_MatchesLocationServiceContract(t *testing.T) {
	driverID := uuid.New()
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		assert.Equal(t, "/api/v1/locations/drivers/nearby", r.URL.Path)
		assert.Equal(t, "5.00", r.URL.Query().Get("radiusKm"))
		assert.Equal(t, "20", r.URL.Query().Get("limit"))
		assertServiceToken(t, r)
		_ = json.NewEncoder(w).Encode(map[string]interface{}{
			"count": 2,
			"drivers": []map[string]interface{}{
				{"driverId": driverID, "lat": -0.18, "lng": -78.47, "heading": 90, "distanceKm": 1.25, "vehiclePlate": "PBX-1234"},
				{"lat": -0.18, "lng": -78.47}, // no id: skipped
			},
		})
	}))
	defer srv.Close()

	c := NewLocationClient(srv.URL, testSecret)
	drivers, err := c.GetNearbyDrivers(context.Background(), -0.18, -78.47, 5, 20, nil)
	require.NoError(t, err)
	require.Len(t, drivers, 1)
	assert.Equal(t, driverID, drivers[0].DriverID)
	assert.Equal(t, 1.25, drivers[0].DistanceKm)
	assert.Equal(t, "PBX-1234", drivers[0].VehiclePlate)
}

func TestPricingClient_MatchesPricingServiceContract(t *testing.T) {
	categoryID := uuid.New()
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		assert.Equal(t, "/api/v1/pricing/private/quote", r.URL.Path)
		assertServiceToken(t, r)
		_, err := uuid.Parse(r.Header.Get("Idempotency-Key"))
		assert.NoError(t, err)

		var body map[string]interface{}
		require.NoError(t, json.NewDecoder(r.Body).Decode(&body))
		assert.Equal(t, categoryID.String(), body["categoryId"])
		assert.Equal(t, -0.18, body["originLat"])
		assert.NotEmpty(t, body["dateTimeRequested"])

		w.WriteHeader(http.StatusCreated)
		_, _ = w.Write([]byte(`{"id":"q1","totalFare":"7.40","currency":"USD","breakdown":{
			"baseFare":"1.50","distanceKm":"8.50","distanceCharge":"3.83","durationMin":"17.0",
			"timeCharge":"2.04","surgeMultiplier":"1.00","nightSurcharge":"0.00","airportFee":"0.00","platformFee":"0.74"}}`))
	}))
	defer srv.Close()

	c := NewPricingClient(srv.URL, testSecret, &categoryID)
	res, err := c.GetPrivateQuote(context.Background(), &QuoteRequest{OriginLat: -0.18, OriginLng: -78.47, DestLat: -0.2, DestLng: -78.5})
	require.NoError(t, err)
	assert.Equal(t, "7.40", res.Fare.StringFixed(2))
	assert.Equal(t, 8.5, res.DistanceKm)
	assert.Equal(t, 1020, res.DurationSeconds)
	assert.Equal(t, "3.83", res.Breakdown.PerKmCharge.StringFixed(2))
	assert.Equal(t, "1.00", res.SurgeMultiplier.StringFixed(2))
}

func TestPricingClient_RequiresCategory(t *testing.T) {
	c := NewPricingClient("http://unused", testSecret, nil)
	_, err := c.GetPrivateQuote(context.Background(), &QuoteRequest{})
	require.Error(t, err)
}
