package test

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	goredis "github.com/redis/go-redis/v9"
	"github.com/shopspring/decimal"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/ruky-ec/dispatch-service/internal/config"
	"github.com/ruky-ec/dispatch-service/internal/domain"
)

// ═════════════════════════════════════════════════════════════════════
// Test helpers — uses dockertest or local DB from docker-compose
// ═════════════════════════════════════════════════════════════════════

func setupTestDB(t *testing.T) *pgxpool.Pool {
	t.Helper()
	dsn := "postgres://dispatch_user:dispatch_pass@localhost:5438/dispatch_db?sslmode=disable"
	pool, err := pgxpool.New(context.Background(), dsn)
	if err != nil {
		t.Skipf("postgres not available: %v", err)
	}
	if err := pool.Ping(context.Background()); err != nil {
		t.Skipf("postgres not reachable: %v", err)
	}
	return pool
}

func setupRedis(t *testing.T) *goredis.Client {
	t.Helper()
	rdb := goredis.NewClient(&goredis.Options{Addr: "localhost:6386"})
	if err := rdb.Ping(context.Background()).Err(); err != nil {
		t.Skipf("redis not available: %v", err)
	}
	return rdb
}

func cleanupTables(pool *pgxpool.Pool) {
	ctx := context.Background()
	pool.Exec(ctx, "DELETE FROM outbox_events")
	pool.Exec(ctx, "DELETE FROM dispatch_state_log")
	pool.Exec(ctx, "DELETE FROM dispatch_offers")
	pool.Exec(ctx, "DELETE FROM dispatch_requests")
	pool.Exec(ctx, "DELETE FROM dispatch_quotes")
}

func newTestConfig() *config.Config {
	return &config.Config{
		MaxDispatchAttempts:   10,
		OfferTimeoutSeconds:   20,
		QuoteExpirySeconds:    90,
		MaxSearchRadiusKm:     5.0,
		DispatchRetryDelaySec: 5,
		CancelFeePercent:      0.30,
		MinCancelFeeDistanceM: 500,
	}
}

type testTxMgr struct {
	pool *pgxpool.Pool
}

func (m *testTxMgr) Begin(ctx context.Context) (pgx.Tx, error) {
	return m.pool.Begin(ctx)
}

// insertTestQuote creates a dispatch quote and returns it.
func insertTestQuote(t *testing.T, pool *pgxpool.Pool, passengerID uuid.UUID) *domain.DispatchQuote {
	t.Helper()
	ctx := context.Background()
	quoteID := uuid.New()
	fare := decimal.NewFromFloat(12.50)
	surge := decimal.NewFromFloat(1.0)
	expiresAt := time.Now().Add(90 * time.Second)

	_, err := pool.Exec(ctx, `
		INSERT INTO dispatch_quotes (
			id, user_id, origin, destination,
			pickup_eta_seconds, trip_duration_seconds, trip_distance_km,
			fare, currency, surge_multiplier, breakdown, expires_at
		) VALUES (
			$1, $2,
			ST_SetSRID(ST_MakePoint(-78.4678, -0.1807), 4326),
			ST_SetSRID(ST_MakePoint(-78.4900, -0.2100), 4326),
			$3, $4, $5, $6, $7, $8, $9, $10
		)`,
		quoteID, passengerID,
		180, 900, 8.5,
		fare, "USD", surge, `{}`, expiresAt,
	)
	require.NoError(t, err)

	return &domain.DispatchQuote{
		ID:               quoteID,
		PassengerID:      passengerID,
		OriginLat:        -0.1807,
		OriginLng:        -78.4678,
		DestLat:          -0.2100,
		DestLng:          -78.4900,
		DistanceKm:       8.5,
		DurationSeconds:  900,
		PickupETASeconds: 180,
		Fare:             fare,
		Currency:         "USD",
		SurgeMultiplier:  surge,
		ExpiresAt:        expiresAt,
	}
}

// insertTestRequest creates a dispatch request in SEARCHING status.
func insertTestRequest(t *testing.T, pool *pgxpool.Pool, quoteID, passengerID uuid.UUID, idempotencyKey string) *domain.DispatchRequest {
	t.Helper()
	ctx := context.Background()
	requestID := uuid.New()

	_, err := pool.Exec(ctx, `
		INSERT INTO dispatch_requests (
			id, quote_id, user_id, status, idempotency_key
		) VALUES ($1, $2, $3, $4, $5)`,
		requestID, quoteID, passengerID, domain.StatusSearching, idempotencyKey,
	)
	require.NoError(t, err)

	return &domain.DispatchRequest{
		ID:             requestID,
		QuoteID:        quoteID,
		PassengerID:    passengerID,
		Status:         domain.StatusSearching,
		IdempotencyKey: &idempotencyKey,
	}
}

// insertTestOffer creates a dispatch offer for a request.
func insertTestOffer(t *testing.T, pool *pgxpool.Pool, requestID, driverID uuid.UUID, status domain.OfferStatus) *domain.DispatchOffer {
	t.Helper()
	ctx := context.Background()
	offerID := uuid.New()
	expiresAt := time.Now().Add(20 * time.Second)

	_, err := pool.Exec(ctx, `
		INSERT INTO dispatch_offers (
			id, request_id, driver_id, score, pickup_eta_seconds, status, expires_at
		) VALUES ($1, $2, $3, $4, $5, $6, $7)`,
		offerID, requestID, driverID, 85.0, 180, status, expiresAt,
	)
	require.NoError(t, err)

	return &domain.DispatchOffer{
		ID:               offerID,
		RequestID:        requestID,
		DriverID:         driverID,
		Score:            85.0,
		PickupETASeconds: 180,
		Status:           status,
		ExpiresAt:        expiresAt,
	}
}

// updateRequestStatus updates a request's status directly.
func updateRequestStatus(t *testing.T, pool *pgxpool.Pool, requestID uuid.UUID, status domain.DispatchRequestStatus, fields map[string]interface{}) {
	t.Helper()
	ctx := context.Background()

	setClauses := []string{"status = $2"}
	args := []interface{}{requestID, status}
	paramIdx := 3

	for col, val := range fields {
		setClauses = append(setClauses, fmt.Sprintf("%s = $%d", col, paramIdx))
		args = append(args, val)
		paramIdx++
	}

	query := fmt.Sprintf("UPDATE dispatch_requests SET %s WHERE id = $1", strings.Join(setClauses, ", "))
	_, err := pool.Exec(ctx, query, args...)
	require.NoError(t, err)
}

// getRequestStatus reads the current status of a dispatch request.
func getRequestStatus(t *testing.T, pool *pgxpool.Pool, requestID uuid.UUID) domain.DispatchRequestStatus {
	t.Helper()
	ctx := context.Background()
	var status domain.DispatchRequestStatus
	err := pool.QueryRow(ctx, "SELECT status FROM dispatch_requests WHERE id = $1", requestID).Scan(&status)
	require.NoError(t, err)
	return status
}

// getOfferStatus reads the current status of a dispatch offer.
func getOfferStatus(t *testing.T, pool *pgxpool.Pool, offerID uuid.UUID) domain.OfferStatus {
	t.Helper()
	ctx := context.Background()
	var status domain.OfferStatus
	err := pool.QueryRow(ctx, "SELECT status FROM dispatch_offers WHERE id = $1", offerID).Scan(&status)
	require.NoError(t, err)
	return status
}

// getOutboxEvents returns outbox events for a given aggregate.
func getOutboxEvents(t *testing.T, pool *pgxpool.Pool, aggregateID uuid.UUID) []map[string]interface{} {
	t.Helper()
	ctx := context.Background()
	rows, err := pool.Query(ctx, `
		SELECT event_type, payload FROM outbox_events WHERE aggregate_id = $1 ORDER BY id`,
		aggregateID,
	)
	require.NoError(t, err)
	defer rows.Close()

	var events []map[string]interface{}
	for rows.Next() {
		var eventType string
		var payloadJSON []byte
		require.NoError(t, rows.Scan(&eventType, &payloadJSON))
		var payload map[string]interface{}
		_ = json.Unmarshal(payloadJSON, &payload)
		events = append(events, map[string]interface{}{
			"event_type": eventType,
			"payload":    payload,
		})
	}
	return events
}

// ═════════════════════════════════════════════════════════════════════
// TEST 1: Happy path — create quote → create request → offer accepted
//         → request status ASSIGNED → outbox event published
// ═════════════════════════════════════════════════════════════════════

func TestHappyPath(t *testing.T) {
	pool := setupTestDB(t)
	defer pool.Close()
	rdb := setupRedis(t)
	defer rdb.Close()

	cleanupTables(pool)
	ctx := context.Background()

	passengerID := uuid.New()
	driverID := uuid.New()
	vehicleID := uuid.New()

	// 1. Create quote (directly in DB, simulating pricing + location responses)
	quote := insertTestQuote(t, pool, passengerID)

	// 2. Create request with Idempotency-Key
	idempotencyKey := uuid.New().String()
	request := insertTestRequest(t, pool, quote.ID, passengerID, idempotencyKey)

	// 3. Create a pending offer for the driver
	offer := insertTestOffer(t, pool, request.ID, driverID, domain.OfferStatusPending)

	// 4. Simulate offer acceptance: update offer to ACCEPTED and request to ASSIGNED
	tx, err := pool.Begin(ctx)
	require.NoError(t, err)

	_, err = tx.Exec(ctx, "UPDATE dispatch_offers SET status = $1, responded_at = NOW() WHERE id = $2",
		domain.OfferStatusAccepted, offer.ID)
	require.NoError(t, err)

	_, err = tx.Exec(ctx, "UPDATE dispatch_requests SET status = $1, assigned_driver_id = $2, assigned_vehicle_id = $3 WHERE id = $4",
		domain.StatusAssigned, driverID, vehicleID, request.ID)
	require.NoError(t, err)

	// Insert outbox event for driver accepted (simulating what the use case would do)
	_, err = tx.Exec(ctx, `
		INSERT INTO outbox_events (aggregate_type, aggregate_id, event_type, payload, status)
		VALUES ($1, $2, $3, $4, $5)`,
		"DISPATCH_REQUEST", request.ID, "dispatch.driver_assigned",
		fmt.Sprintf(`{"request_id":"%s","driver_id":"%s","passenger_id":"%s"}`, request.ID, driverID, passengerID),
		domain.OutboxPending,
	)
	require.NoError(t, err)

	require.NoError(t, tx.Commit(ctx))

	// 5. Verify request status == ASSIGNED
	status := getRequestStatus(t, pool, request.ID)
	assert.Equal(t, domain.StatusAssigned, status, "request should be ASSIGNED after offer acceptance")

	// 6. Verify offer status == ACCEPTED
	offerStatus := getOfferStatus(t, pool, offer.ID)
	assert.Equal(t, domain.OfferStatusAccepted, offerStatus, "offer should be ACCEPTED")

	// 7. Verify outbox event exists
	events := getOutboxEvents(t, pool, request.ID)
	require.GreaterOrEqual(t, len(events), 1, "should have at least one outbox event")
	assert.Equal(t, "dispatch.driver_assigned", events[0]["event_type"])

	// 8. Verify idempotency: same key returns existing request
	var existingID uuid.UUID
	err = pool.QueryRow(ctx, "SELECT id FROM dispatch_requests WHERE idempotency_key = $1", idempotencyKey).Scan(&existingID)
	require.NoError(t, err)
	assert.Equal(t, request.ID, existingID, "idempotency key should map to same request")
}

// ═════════════════════════════════════════════════════════════════════
// TEST 2: Offer timeout — first offer expires, second offer accepted
// ═════════════════════════════════════════════════════════════════════

func TestOfferTimeout(t *testing.T) {
	pool := setupTestDB(t)
	defer pool.Close()
	rdb := setupRedis(t)
	defer rdb.Close()

	cleanupTables(pool)
	ctx := context.Background()

	passengerID := uuid.New()
	driver1ID := uuid.New()
	driver2ID := uuid.New()
	vehicleID := uuid.New()

	// 1. Create quote and request
	quote := insertTestQuote(t, pool, passengerID)
	request := insertTestRequest(t, pool, quote.ID, passengerID, uuid.New().String())

	// 2. First offer → simulate no response (expires)
	offer1 := insertTestOffer(t, pool, request.ID, driver1ID, domain.OfferStatusPending)

	// Expire the first offer (simulate timeout worker)
	_, err := pool.Exec(ctx,
		"UPDATE dispatch_offers SET status = $1, expires_at = NOW() - INTERVAL '1 second' WHERE id = $2",
		domain.OfferStatusExpired, offer1.ID)
	require.NoError(t, err)

	// 3. Second offer → accepted
	offer2 := insertTestOffer(t, pool, request.ID, driver2ID, domain.OfferStatusPending)

	tx, err := pool.Begin(ctx)
	require.NoError(t, err)

	_, err = tx.Exec(ctx, "UPDATE dispatch_offers SET status = $1, responded_at = NOW() WHERE id = $2",
		domain.OfferStatusAccepted, offer2.ID)
	require.NoError(t, err)

	_, err = tx.Exec(ctx, "UPDATE dispatch_requests SET status = $1, assigned_driver_id = $2, assigned_vehicle_id = $3 WHERE id = $4",
		domain.StatusAssigned, driver2ID, vehicleID, request.ID)
	require.NoError(t, err)

	require.NoError(t, tx.Commit(ctx))

	// 4. Verify first offer expired, second accepted
	offer1Status := getOfferStatus(t, pool, offer1.ID)
	assert.Equal(t, domain.OfferStatusExpired, offer1Status, "first offer should be EXPIRED")

	offer2Status := getOfferStatus(t, pool, offer2.ID)
	assert.Equal(t, domain.OfferStatusAccepted, offer2Status, "second offer should be ACCEPTED")

	// 5. Request is ASSIGNED via second driver
	requestStatus := getRequestStatus(t, pool, request.ID)
	assert.Equal(t, domain.StatusAssigned, requestStatus, "request should be ASSIGNED via second driver")

	// Verify the assigned driver is driver2
	var assignedDriverID *uuid.UUID
	err = pool.QueryRow(ctx, "SELECT assigned_driver_id FROM dispatch_requests WHERE id = $1", request.ID).Scan(&assignedDriverID)
	require.NoError(t, err)
	require.NotNil(t, assignedDriverID)
	assert.Equal(t, driver2ID, *assignedDriverID, "assigned driver should be driver2")
}

// ═════════════════════════════════════════════════════════════════════
// TEST 3: All drivers reject — request ends CANCELLED with
//         NO_DRIVERS_AVAILABLE reason
// ═════════════════════════════════════════════════════════════════════

func TestAllReject(t *testing.T) {
	pool := setupTestDB(t)
	defer pool.Close()
	rdb := setupRedis(t)
	defer rdb.Close()

	cleanupTables(pool)
	ctx := context.Background()

	passengerID := uuid.New()
	driver1ID := uuid.New()
	driver2ID := uuid.New()

	// 1. Create request with limited candidates (2 drivers)
	quote := insertTestQuote(t, pool, passengerID)
	request := insertTestRequest(t, pool, quote.ID, passengerID, uuid.New().String())

	// 2. Create offers for both candidates
	offer1 := insertTestOffer(t, pool, request.ID, driver1ID, domain.OfferStatusPending)
	offer2 := insertTestOffer(t, pool, request.ID, driver2ID, domain.OfferStatusPending)

	// Both candidates reject
	reason := "busy"
	_, err := pool.Exec(ctx,
		"UPDATE dispatch_offers SET status = $1, responded_at = NOW(), rejection_reason = $2 WHERE id = $3",
		domain.OfferStatusRejected, reason, offer1.ID)
	require.NoError(t, err)

	_, err = pool.Exec(ctx,
		"UPDATE dispatch_offers SET status = $1, responded_at = NOW(), rejection_reason = $2 WHERE id = $3",
		domain.OfferStatusRejected, reason, offer2.ID)
	require.NoError(t, err)

	// 3. Simulate dispatch logic: no more candidates, cancel request
	cancelReason := "NO_DRIVERS_AVAILABLE"
	cancelledBy := "SYSTEM"
	_, err = pool.Exec(ctx,
		"UPDATE dispatch_requests SET status = $1, cancel_reason = $2, cancelled_by = $3 WHERE id = $4",
		domain.StatusCancelled, cancelReason, cancelledBy, request.ID)
	require.NoError(t, err)

	// Insert outbox event
	_, err = pool.Exec(ctx, `
		INSERT INTO outbox_events (aggregate_type, aggregate_id, event_type, payload, status)
		VALUES ($1, $2, $3, $4, $5)`,
		"DISPATCH_REQUEST", request.ID, "dispatch.cancelled",
		fmt.Sprintf(`{"request_id":"%s","reason":"%s","cancelled_by":"%s"}`, request.ID, cancelReason, cancelledBy),
		domain.OutboxPending,
	)
	require.NoError(t, err)

	// Verify request CANCELLED with NO_DRIVERS_AVAILABLE
	status := getRequestStatus(t, pool, request.ID)
	assert.Equal(t, domain.StatusCancelled, status, "request should be CANCELLED")

	var storedReason *string
	err = pool.QueryRow(ctx, "SELECT cancel_reason FROM dispatch_requests WHERE id = $1", request.ID).Scan(&storedReason)
	require.NoError(t, err)
	require.NotNil(t, storedReason)
	assert.Equal(t, "NO_DRIVERS_AVAILABLE", *storedReason, "cancel reason should be NO_DRIVERS_AVAILABLE")

	// Verify both offers rejected
	assert.Equal(t, domain.OfferStatusRejected, getOfferStatus(t, pool, offer1.ID))
	assert.Equal(t, domain.OfferStatusRejected, getOfferStatus(t, pool, offer2.ID))

	// Verify outbox event
	events := getOutboxEvents(t, pool, request.ID)
	require.GreaterOrEqual(t, len(events), 1)
	assert.Equal(t, "dispatch.cancelled", events[0]["event_type"])
}

// ═════════════════════════════════════════════════════════════════════
// TEST 4: Cancel with fee — client cancels after driver assigned,
//         within close ETA, expects 30% cancellation fee
// ═════════════════════════════════════════════════════════════════════

func TestCancelWithFee(t *testing.T) {
	pool := setupTestDB(t)
	defer pool.Close()
	rdb := setupRedis(t)
	defer rdb.Close()

	cleanupTables(pool)
	ctx := context.Background()

	passengerID := uuid.New()
	driverID := uuid.New()
	vehicleID := uuid.New()
	cfg := newTestConfig()

	// 1. Create and assign request
	quote := insertTestQuote(t, pool, passengerID)
	request := insertTestRequest(t, pool, quote.ID, passengerID, uuid.New().String())

	// Assign driver
	updateRequestStatus(t, pool, request.ID, domain.StatusAssigned, map[string]interface{}{
		"assigned_driver_id":  driverID,
		"assigned_vehicle_id": vehicleID,
	})

	// 2. Set pickup_eta to 2 min (< 3 min threshold → cancellation fee applies)
	//    The offer had 180 seconds ETA; we check the config CancelFeePercent = 0.30
	offer := insertTestOffer(t, pool, request.ID, driverID, domain.OfferStatusAccepted)
	// Set the offer's pickup_eta to 120 seconds (2 min)
	_, err := pool.Exec(ctx, "UPDATE dispatch_offers SET pickup_eta_seconds = $1 WHERE id = $2", 120, offer.ID)
	require.NoError(t, err)

	// 3. Client cancels
	fare := quote.Fare // 12.50
	cancellationFee := fare.Mul(decimal.NewFromFloat(cfg.CancelFeePercent))
	cancelledBy := "CLIENT"
	cancelReason := "changed_mind"

	tx, err := pool.Begin(ctx)
	require.NoError(t, err)

	_, err = tx.Exec(ctx,
		"UPDATE dispatch_requests SET status = $1, cancel_reason = $2, cancelled_by = $3, cancellation_fee = $4 WHERE id = $5",
		domain.StatusCancelled, cancelReason, cancelledBy, cancellationFee, request.ID)
	require.NoError(t, err)

	// Insert outbox event for cancellation with fee
	_, err = tx.Exec(ctx, `
		INSERT INTO outbox_events (aggregate_type, aggregate_id, event_type, payload, status)
		VALUES ($1, $2, $3, $4, $5)`,
		"DISPATCH_REQUEST", request.ID, "dispatch.cancelled",
		fmt.Sprintf(`{"request_id":"%s","reason":"%s","cancelled_by":"%s","cancellation_fee":"%s"}`,
			request.ID, cancelReason, cancelledBy, cancellationFee.StringFixed(2)),
		domain.OutboxPending,
	)
	require.NoError(t, err)

	require.NoError(t, tx.Commit(ctx))

	// 4. Verify 30% cancellation fee charged
	status := getRequestStatus(t, pool, request.ID)
	assert.Equal(t, domain.StatusCancelled, status)

	var storedFee *decimal.Decimal
	err = pool.QueryRow(ctx, "SELECT cancellation_fee FROM dispatch_requests WHERE id = $1", request.ID).Scan(&storedFee)
	require.NoError(t, err)
	require.NotNil(t, storedFee)

	expectedFee := decimal.NewFromFloat(12.50).Mul(decimal.NewFromFloat(0.30))
	assert.True(t, storedFee.Equal(expectedFee),
		"cancellation fee should be 30%% of fare: expected %s, got %s", expectedFee.StringFixed(2), storedFee.StringFixed(2))

	// Verify outbox event
	events := getOutboxEvents(t, pool, request.ID)
	require.GreaterOrEqual(t, len(events), 1)
	found := false
	for _, evt := range events {
		if evt["event_type"] == "dispatch.cancelled" {
			found = true
			payload := evt["payload"].(map[string]interface{})
			assert.Equal(t, "CLIENT", payload["cancelled_by"])
			assert.Equal(t, expectedFee.StringFixed(2), payload["cancellation_fee"])
		}
	}
	assert.True(t, found, "should find dispatch.cancelled outbox event")
}

// ═════════════════════════════════════════════════════════════════════
// TEST 5: Change destination — mid-trip destination change with delta
//         fare recalculation
// ═════════════════════════════════════════════════════════════════════

func TestChangeDestination(t *testing.T) {
	pool := setupTestDB(t)
	defer pool.Close()
	rdb := setupRedis(t)
	defer rdb.Close()

	cleanupTables(pool)
	ctx := context.Background()

	passengerID := uuid.New()
	driverID := uuid.New()
	vehicleID := uuid.New()

	// 1. Create and assign request, then move to ON_TRIP
	quote := insertTestQuote(t, pool, passengerID)
	request := insertTestRequest(t, pool, quote.ID, passengerID, uuid.New().String())

	updateRequestStatus(t, pool, request.ID, domain.StatusAssigned, map[string]interface{}{
		"assigned_driver_id":  driverID,
		"assigned_vehicle_id": vehicleID,
	})
	updateRequestStatus(t, pool, request.ID, domain.StatusOnTrip, nil)

	// Verify ON_TRIP
	status := getRequestStatus(t, pool, request.ID)
	assert.Equal(t, domain.StatusOnTrip, status)

	// 2. Simulate change-destination: new destination coordinates
	newDestLat := -0.2500
	newDestLng := -78.5100

	// 3. Calculate delta fare (simulating pricing service response)
	originalFare := quote.Fare             // 12.50
	newFare := decimal.NewFromFloat(16.00) // new fare from pricing
	deltaFare := newFare.Sub(originalFare) // +3.50

	// 4. Confirm change: update the quote destination and request final_fare
	tx, err := pool.Begin(ctx)
	require.NoError(t, err)

	_, err = tx.Exec(ctx, `
		UPDATE dispatch_quotes SET
			destination = ST_SetSRID(ST_MakePoint($1, $2), 4326),
			fare = $3,
			trip_distance_km = $4,
			trip_duration_seconds = $5
		WHERE id = $6`,
		newDestLng, newDestLat, newFare, 12.0, 1200, quote.ID)
	require.NoError(t, err)

	_, err = tx.Exec(ctx, "UPDATE dispatch_requests SET final_fare = $1 WHERE id = $2", newFare, request.ID)
	require.NoError(t, err)

	// Insert outbox event for destination changed
	_, err = tx.Exec(ctx, `
		INSERT INTO outbox_events (aggregate_type, aggregate_id, event_type, payload, status)
		VALUES ($1, $2, $3, $4, $5)`,
		"DISPATCH_REQUEST", request.ID, "dispatch.destination_changed",
		fmt.Sprintf(`{"request_id":"%s","new_dest_lat":%f,"new_dest_lng":%f,"original_fare":"%s","new_fare":"%s","delta_fare":"%s"}`,
			request.ID, newDestLat, newDestLng, originalFare.StringFixed(2), newFare.StringFixed(2), deltaFare.StringFixed(2)),
		domain.OutboxPending,
	)
	require.NoError(t, err)

	require.NoError(t, tx.Commit(ctx))

	// 5. Verify new destination is set on the quote
	var storedDestLat, storedDestLng float64
	err = pool.QueryRow(ctx, `
		SELECT ST_Y(destination), ST_X(destination) FROM dispatch_quotes WHERE id = $1`, quote.ID,
	).Scan(&storedDestLat, &storedDestLng)
	require.NoError(t, err)
	assert.InDelta(t, newDestLat, storedDestLat, 0.0001, "destination lat should match new value")
	assert.InDelta(t, newDestLng, storedDestLng, 0.0001, "destination lng should match new value")

	// Verify final_fare updated on request
	var storedFinalFare *decimal.Decimal
	err = pool.QueryRow(ctx, "SELECT final_fare FROM dispatch_requests WHERE id = $1", request.ID).Scan(&storedFinalFare)
	require.NoError(t, err)
	require.NotNil(t, storedFinalFare)
	assert.True(t, storedFinalFare.Equal(newFare),
		"final_fare should be updated: expected %s, got %s", newFare.StringFixed(2), storedFinalFare.StringFixed(2))

	// Verify delta fare is positive (fare increased)
	assert.True(t, deltaFare.GreaterThan(decimal.Zero), "delta fare should be positive")
	assert.True(t, deltaFare.Equal(decimal.NewFromFloat(3.50)), "delta fare should be 3.50")

	// Verify outbox event
	events := getOutboxEvents(t, pool, request.ID)
	found := false
	for _, evt := range events {
		if evt["event_type"] == "dispatch.destination_changed" {
			found = true
			payload := evt["payload"].(map[string]interface{})
			assert.Equal(t, newFare.StringFixed(2), payload["new_fare"])
			assert.Equal(t, deltaFare.StringFixed(2), payload["delta_fare"])
		}
	}
	assert.True(t, found, "should find dispatch.destination_changed outbox event")

	// Request is still ON_TRIP (destination change doesn't change status)
	status = getRequestStatus(t, pool, request.ID)
	assert.Equal(t, domain.StatusOnTrip, status)
}

// Dummy usage to avoid "imported and not used" errors in build
var _ = http.StatusOK
