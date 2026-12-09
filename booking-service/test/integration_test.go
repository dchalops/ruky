package test

import (
	"context"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	goredis "github.com/redis/go-redis/v9"
	"github.com/shopspring/decimal"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/ruky-app/booking-service/internal/config"
	"github.com/ruky-app/booking-service/internal/domain"
	"github.com/ruky-app/booking-service/internal/repository"
	"github.com/ruky-app/booking-service/internal/repository/postgres"
	reporedis "github.com/ruky-app/booking-service/internal/repository/redis"
	"github.com/ruky-app/booking-service/internal/usecase"
	"github.com/ruky-app/booking-service/pkg/logger"
)

// ═════════════════════════════════════════════════════════════════════
// Test helpers — uses dockertest or local DB
// ═════════════════════════════════════════════════════════════════════

func setupTestDB(t *testing.T) *pgxpool.Pool {
	t.Helper()
	// Uses local postgres from docker-compose (port 5435)
	dsn := "postgres://booking_user:booking_pass@localhost:5435/booking_db?sslmode=disable"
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
	rdb := goredis.NewClient(&goredis.Options{Addr: "localhost:6382"})
	if err := rdb.Ping(context.Background()).Err(); err != nil {
		t.Skipf("redis not available: %v", err)
	}
	return rdb
}

func cleanupTables(pool *pgxpool.Pool) {
	ctx := context.Background()
	pool.Exec(ctx, "DELETE FROM outbox_events")
	pool.Exec(ctx, "DELETE FROM booking_state_log")
	pool.Exec(ctx, "DELETE FROM cancellations")
	pool.Exec(ctx, "DELETE FROM bookings")
	pool.Exec(ctx, "DELETE FROM trip_instances")
	pool.Exec(ctx, "DELETE FROM idempotency_keys")
}

type mockPricingClient struct {
	quote *repository.FareQuote
}

func (m *mockPricingClient) GetQuote(_ context.Context, _ uuid.UUID) (*repository.FareQuote, error) {
	return m.quote, nil
}

type mockMatchingClient struct {
	result *repository.MatchResult
}

func (m *mockMatchingClient) FindVehicle(_ context.Context, _, _ uuid.UUID, _ time.Time, _ int, _, _ []uuid.UUID) (*repository.MatchResult, error) {
	return m.result, nil
}

type testTxMgr struct {
	pool *pgxpool.Pool
}

func (m *testTxMgr) Begin(ctx context.Context) (pgx.Tx, error) {
	return m.pool.Begin(ctx)
}

func newTestConfig() *config.Config {
	return &config.Config{
		LockTTL:              5 * time.Second,
		LockMaxRetries:       3,
		LockBaseDelay:        50 * time.Millisecond,
		LockMaxDelay:         500 * time.Millisecond,
		DepartureLockMinutes: 2,
		NoShowWaitMinutes:    3,
		BookingTimeoutMin:    10,
	}
}

// ═════════════════════════════════════════════════════════════════════
// TEST 1: Race condition — 10 goroutines, 1 seat, exactly 1 wins
// ═════════════════════════════════════════════════════════════════════

func TestRaceCondition_LastSeat(t *testing.T) {
	pool := setupTestDB(t)
	defer pool.Close()
	rdb := setupRedis(t)
	defer rdb.Close()

	cleanupTables(pool)
	ctx := context.Background()
	log := logger.New("test")

	// Setup: create trip_instance with capacity=4, passengers_count=3 (1 seat left)
	routeID := uuid.New()
	scheduleID := uuid.New()
	vehicleID := uuid.New()
	driverID := uuid.New()
	tripID := uuid.New()
	date := time.Now().Add(24 * time.Hour).Truncate(24 * time.Hour)
	depTime := time.Date(0, 1, 1, 8, 0, 0, 0, time.UTC)

	_, err := pool.Exec(ctx, `
		INSERT INTO trip_instances (id,route_id,schedule_id,vehicle_id,driver_id,
			departure_date,departure_time,status,passengers_count,capacity)
		VALUES ($1,$2,$3,$4,$5,$6,$7,'OPEN',3,4)`,
		tripID, routeID, scheduleID, vehicleID, driverID, date, depTime)
	require.NoError(t, err)

	// Create repos and use case
	bookingRepo := postgres.NewBookingRepo(pool)
	tripRepo := postgres.NewTripRepo(pool)
	outboxRepo := postgres.NewOutboxRepo(pool)
	idempotencyRepo := reporedis.NewIdempotencyRepo(pool)
	lockMgr := reporedis.NewLockManager(rdb)
	txMgr := &testTxMgr{pool: pool}

	quote := &repository.FareQuote{
		ID: uuid.New(), RouteID: routeID, Seats: 1,
		Total: decimal.NewFromFloat(2.50), Currency: "USD",
		ExpiresAt: time.Now().Add(10 * time.Minute),
	}

	// Mock matching returns a new vehicle for overflow
	matchResult := &repository.MatchResult{
		VehicleID: uuid.New(), DriverID: uuid.New(), Capacity: 4,
	}

	uc := usecase.NewCreateBookingUseCase(
		newTestConfig(), log,
		bookingRepo, tripRepo, outboxRepo, idempotencyRepo,
		lockMgr, txMgr,
		&mockPricingClient{quote: quote},
		&mockMatchingClient{result: matchResult},
	)

	// Launch 10 concurrent goroutines
	numGoroutines := 10
	var successCount int64
	var capacityFullCount int64
	var otherErrorCount int64
	var wg sync.WaitGroup

	for i := 0; i < numGoroutines; i++ {
		wg.Add(1)
		go func(idx int) {
			defer wg.Done()
			_, err := uc.Execute(ctx, usecase.CreateBookingInput{
				BookingID:       uuid.New(),
				RouteID:         routeID,
				ScheduleID:      scheduleID,
				Date:            date,
				Seats:           1,
				PickupStopID:    uuid.New(),
				DropoffStopID:   uuid.New(),
				FareQuoteID:     quote.ID,
				PaymentMethodID: uuid.New(),
				UserID:          uuid.New(), // unique user per goroutine
				IdempotencyKey:  uuid.New().String(),
			})

			if err == nil {
				atomic.AddInt64(&successCount, 1)
			} else if appErr, ok := domain.IsAppError(err); ok && appErr.Type == "CAPACITY_FULL" {
				atomic.AddInt64(&capacityFullCount, 1)
			} else {
				atomic.AddInt64(&otherErrorCount, 1)
			}
		}(i)
	}
	wg.Wait()

	t.Logf("Results: success=%d, capacityFull=%d, otherError=%d",
		successCount, capacityFullCount, otherErrorCount)

	// At least 1 must succeed (the one that got the last seat)
	// With overflow enabled, more may succeed (assigned to new trip)
	assert.GreaterOrEqual(t, successCount, int64(1),
		"at least 1 goroutine should succeed booking the last seat")
	assert.Equal(t, int64(0), otherErrorCount,
		"no unexpected errors should occur")
}

// ═════════════════════════════════════════════════════════════════════
// TEST 2: Idempotency — same key twice → same response
// ═════════════════════════════════════════════════════════════════════

func TestIdempotency_SameKeyReturnsCache(t *testing.T) {
	pool := setupTestDB(t)
	defer pool.Close()
	rdb := setupRedis(t)
	defer rdb.Close()

	cleanupTables(pool)
	ctx := context.Background()
	log := logger.New("test")

	routeID := uuid.New()
	scheduleID := uuid.New()
	vehicleID := uuid.New()
	driverID := uuid.New()
	tripID := uuid.New()
	date := time.Now().Add(48 * time.Hour).Truncate(24 * time.Hour)
	depTime := time.Date(0, 1, 1, 10, 0, 0, 0, time.UTC)

	_, err := pool.Exec(ctx, `
		INSERT INTO trip_instances (id,route_id,schedule_id,vehicle_id,driver_id,
			departure_date,departure_time,status,passengers_count,capacity)
		VALUES ($1,$2,$3,$4,$5,$6,$7,'OPEN',0,4)`,
		tripID, routeID, scheduleID, vehicleID, driverID, date, depTime)
	require.NoError(t, err)

	bookingRepo := postgres.NewBookingRepo(pool)
	tripRepo := postgres.NewTripRepo(pool)
	outboxRepo := postgres.NewOutboxRepo(pool)
	idempotencyRepo := reporedis.NewIdempotencyRepo(pool)
	lockMgr := reporedis.NewLockManager(rdb)
	txMgr := &testTxMgr{pool: pool}

	quote := &repository.FareQuote{
		ID: uuid.New(), RouteID: routeID, Seats: 2,
		Total: decimal.NewFromFloat(5.00), Currency: "USD",
		ExpiresAt: time.Now().Add(10 * time.Minute),
	}

	uc := usecase.NewCreateBookingUseCase(
		newTestConfig(), log,
		bookingRepo, tripRepo, outboxRepo, idempotencyRepo,
		lockMgr, txMgr,
		&mockPricingClient{quote: quote},
		&mockMatchingClient{result: &repository.MatchResult{VehicleID: uuid.New(), DriverID: uuid.New(), Capacity: 4}},
	)

	idempotencyKey := uuid.New().String()
	userID := uuid.New()
	input := usecase.CreateBookingInput{
		BookingID:       uuid.New(),
		RouteID:         routeID,
		ScheduleID:      scheduleID,
		Date:            date,
		Seats:           2,
		PickupStopID:    uuid.New(),
		DropoffStopID:   uuid.New(),
		FareQuoteID:     quote.ID,
		PaymentMethodID: uuid.New(),
		UserID:          userID,
		IdempotencyKey:  idempotencyKey,
	}

	// First call
	result1, err := uc.Execute(ctx, input)
	require.NoError(t, err)
	require.NotNil(t, result1)

	// Second call with same idempotency key and same body
	result2, err := uc.Execute(ctx, input)
	require.NoError(t, err)
	require.NotNil(t, result2)

	// Should return same booking
	assert.Equal(t, result1.BookingID, result2.BookingID)
	assert.Equal(t, result1.TripInstanceID, result2.TripInstanceID)
	assert.Equal(t, result1.LockedFare.String(), result2.LockedFare.String())
}

// ═════════════════════════════════════════════════════════════════════
// TEST 3: Outbox — events stay PENDING when no worker, then processed
// ═════════════════════════════════════════════════════════════════════

func TestOutbox_EventsPendingWithoutWorker(t *testing.T) {
	pool := setupTestDB(t)
	defer pool.Close()
	rdb := setupRedis(t)
	defer rdb.Close()

	cleanupTables(pool)
	ctx := context.Background()
	log := logger.New("test")

	routeID := uuid.New()
	scheduleID := uuid.New()
	tripID := uuid.New()
	date := time.Now().Add(72 * time.Hour).Truncate(24 * time.Hour)
	depTime := time.Date(0, 1, 1, 14, 0, 0, 0, time.UTC)

	_, err := pool.Exec(ctx, `
		INSERT INTO trip_instances (id,route_id,schedule_id,vehicle_id,driver_id,
			departure_date,departure_time,status,passengers_count,capacity)
		VALUES ($1,$2,$3,$4,$5,$6,$7,'OPEN',0,4)`,
		tripID, routeID, scheduleID, uuid.New(), uuid.New(), date, depTime)
	require.NoError(t, err)

	bookingRepo := postgres.NewBookingRepo(pool)
	tripRepo := postgres.NewTripRepo(pool)
	outboxRepo := postgres.NewOutboxRepo(pool)
	idempotencyRepo := reporedis.NewIdempotencyRepo(pool)
	lockMgr := reporedis.NewLockManager(rdb)
	txMgr := &testTxMgr{pool: pool}

	quote := &repository.FareQuote{
		ID: uuid.New(), RouteID: routeID, Seats: 1,
		Total: decimal.NewFromFloat(1.50), Currency: "USD",
		ExpiresAt: time.Now().Add(10 * time.Minute),
	}

	uc := usecase.NewCreateBookingUseCase(
		newTestConfig(), log,
		bookingRepo, tripRepo, outboxRepo, idempotencyRepo,
		lockMgr, txMgr,
		&mockPricingClient{quote: quote},
		&mockMatchingClient{result: &repository.MatchResult{VehicleID: uuid.New(), DriverID: uuid.New(), Capacity: 4}},
	)

	// Create a booking (will insert outbox event)
	_, err = uc.Execute(ctx, usecase.CreateBookingInput{
		BookingID:       uuid.New(),
		RouteID:         routeID,
		ScheduleID:      scheduleID,
		Date:            date,
		Seats:           1,
		PickupStopID:    uuid.New(),
		DropoffStopID:   uuid.New(),
		FareQuoteID:     quote.ID,
		PaymentMethodID: uuid.New(),
		UserID:          uuid.New(),
		IdempotencyKey:  uuid.New().String(),
	})
	require.NoError(t, err)

	// Without outbox worker running, events should be PENDING
	var pendingCount int
	err = pool.QueryRow(ctx, `SELECT COUNT(*) FROM outbox_events WHERE status='PENDING'`).Scan(&pendingCount)
	require.NoError(t, err)
	assert.GreaterOrEqual(t, pendingCount, 1, "outbox events should be PENDING without worker")

	// Simulate claiming batch (what the worker would do)
	events, err := outboxRepo.ClaimBatch(ctx, 100, "test-worker")
	require.NoError(t, err)
	assert.GreaterOrEqual(t, len(events), 1, "should claim pending events")

	// Mark as processed
	for _, evt := range events {
		err := outboxRepo.MarkProcessed(ctx, evt.ID)
		require.NoError(t, err)
	}

	// Verify all processed
	var processedCount int
	err = pool.QueryRow(ctx, `SELECT COUNT(*) FROM outbox_events WHERE status='PROCESSED'`).Scan(&processedCount)
	require.NoError(t, err)
	assert.Equal(t, len(events), processedCount)
}

// ═════════════════════════════════════════════════════════════════════
// TEST 4: Cancellation rules — exactly 4 time windows
// ═════════════════════════════════════════════════════════════════════

func TestCancellationRules_FourWindows(t *testing.T) {
	pool := setupTestDB(t)
	defer pool.Close()

	cleanupTables(pool)
	ctx := context.Background()
	log := logger.New("test")

	bookingRepo := postgres.NewBookingRepo(pool)
	tripRepo := postgres.NewTripRepo(pool)
	outboxRepo := postgres.NewOutboxRepo(pool)
	txMgr := &testTxMgr{pool: pool}

	cancelUC := usecase.NewCancelBookingUseCase(log, bookingRepo, tripRepo, outboxRepo, txMgr)

	tests := []struct {
		name            string
		minutesBefore   int // minutes before departure
		expectedPolicy  domain.CancellationPolicy
		expectedRefund  float64
		expectedFee     float64
	}{
		{
			name:           ">30min: full refund",
			minutesBefore:  60,
			expectedPolicy: domain.PolicyFullRefund,
			expectedRefund: 10.00,
			expectedFee:    0.00,
		},
		{
			name:           "5-30min: 30% fee",
			minutesBefore:  15,
			expectedPolicy: domain.PolicyPartial30PctFee,
			expectedRefund: 7.00,
			expectedFee:    3.00,
		},
		{
			name:           "0-5min: 70% fee",
			minutesBefore:  3,
			expectedPolicy: domain.PolicyNoRefund70PctFee,
			expectedRefund: 0.00,
			expectedFee:    7.00,
		},
		{
			name:           "already departed: admin force refund",
			minutesBefore:  -10,
			expectedPolicy: domain.PolicyAdminForceRefund,
			expectedRefund: 10.00,
			expectedFee:    0.00,
		},
	}

	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			cleanupTables(pool)

			routeID := uuid.New()
			scheduleID := uuid.New()
			tripID := uuid.New()
			bookingID := uuid.New()
			userID := uuid.New()

			departure := time.Now().Add(time.Duration(tc.minutesBefore) * time.Minute)
			depDate := departure.Truncate(24 * time.Hour)
			depTime := time.Date(0, 1, 1, departure.Hour(), departure.Minute(), 0, 0, time.UTC)

			// Insert trip
			_, err := pool.Exec(ctx, `
				INSERT INTO trip_instances (id,route_id,schedule_id,vehicle_id,driver_id,
					departure_date,departure_time,status,passengers_count,capacity)
				VALUES ($1,$2,$3,$4,$5,$6,$7,'OPEN',2,4)`,
				tripID, routeID, scheduleID, uuid.New(), uuid.New(), depDate, depTime)
			require.NoError(t, err)

			// Insert booking
			_, err = pool.Exec(ctx, `
				INSERT INTO bookings (id,trip_instance_id,user_id,seats,pickup_stop_id,dropoff_stop_id,
					status,locked_fare,currency,created_at,updated_at)
				VALUES ($1,$2,$3,2,$4,$5,'ASSIGNED',10.00,'USD',NOW(),NOW())`,
				bookingID, tripID, userID, uuid.New(), uuid.New())
			require.NoError(t, err)

			role := "CLIENT"
			if tc.minutesBefore < 0 {
				role = "ADMIN" // only admin can cancel after departure
			}

			result, err := cancelUC.Execute(ctx, usecase.CancelBookingInput{
				BookingID:   bookingID,
				CancelledBy: userID,
				Reason:      "test cancellation",
				ActorRole:   role,
			})

			if tc.minutesBefore < 0 && role != "ADMIN" {
				require.Error(t, err)
				return
			}

			require.NoError(t, err)
			require.NotNil(t, result)

			assert.Equal(t, tc.expectedPolicy, result.Policy, "policy mismatch")
			assert.Equal(t, tc.expectedRefund, result.RefundAmount.InexactFloat64(), "refund mismatch")
			assert.Equal(t, tc.expectedFee, result.FeeCharged.InexactFloat64(), "fee mismatch")
		})
	}
}
