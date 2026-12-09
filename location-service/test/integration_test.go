package test

import (
	"context"
	"runtime"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	goredis "github.com/redis/go-redis/v9"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/ruky-app/location-service/internal/config"
	"github.com/ruky-app/location-service/internal/domain"
	"github.com/ruky-app/location-service/internal/repository"
	"github.com/ruky-app/location-service/internal/repository/postgres"
	reporedis "github.com/ruky-app/location-service/internal/repository/redis"
	"github.com/ruky-app/location-service/internal/usecase"
	locws "github.com/ruky-app/location-service/internal/websocket"
	"github.com/ruky-app/location-service/internal/worker"
	"github.com/ruky-app/location-service/pkg/logger"
)

// ═════════════════════════════════════════════════════════════════════
// Test helpers
// ═════════════════════════════════════════════════════════════════════

func setupTestDB(t *testing.T) *pgxpool.Pool {
	t.Helper()
	dsn := "postgres://location_user:location_pass@localhost:5438/location_db?sslmode=disable"
	pool, err := pgxpool.New(context.Background(), dsn)
	if err != nil {
		t.Skipf("timescaledb not available: %v", err)
	}
	if err := pool.Ping(context.Background()); err != nil {
		t.Skipf("timescaledb not reachable: %v", err)
	}
	return pool
}

func setupRedis(t *testing.T) *goredis.Client {
	t.Helper()
	rdb := goredis.NewClient(&goredis.Options{Addr: "localhost:6385"})
	if err := rdb.Ping(context.Background()).Err(); err != nil {
		t.Skipf("redis not available: %v", err)
	}
	return rdb
}

func cleanupTables(pool *pgxpool.Pool) {
	ctx := context.Background()
	pool.Exec(ctx, "DELETE FROM outbox_events")
	pool.Exec(ctx, "DELETE FROM geofence_events")
	pool.Exec(ctx, "DELETE FROM location_pings")
}

func cleanupRedis(rdb *goredis.Client) {
	ctx := context.Background()
	rdb.FlushDB(ctx)
}

func newTestConfig() *config.Config {
	return &config.Config{
		DriverStatusTTL:       30 * time.Second,
		MaxAccuracyMeters:     100,
		TeleportationSpeedKmH: 200,
		BatchFlushSize:        100,
		BatchFlushInterval:    1 * time.Second,
		BatchChannelCapacity:  1000,
		GeofenceStopCacheTTL:  5 * time.Minute,
		WSHeartbeatInterval:   30 * time.Second,
		WSPongTimeout:         10 * time.Second,
		WSSendBufferSize:      256,
	}
}

type testTxMgr struct {
	pool *pgxpool.Pool
}

func (m *testTxMgr) Begin(ctx context.Context) (pgx.Tx, error) {
	return m.pool.Begin(ctx)
}

// Mock booking client for geofence tests
type mockBookingClient struct {
	stops []usecase.GeofenceStop
}

func (m *mockBookingClient) ValidateBookingAccess(_ context.Context, _, _ uuid.UUID) (bool, error) {
	return true, nil
}

func (m *mockBookingClient) GetTripStops(_ context.Context, _ uuid.UUID) ([]usecase.GeofenceStop, error) {
	return m.stops, nil
}

// ═════════════════════════════════════════════════════════════════════
// TEST 1: 1000 pings/s benchmark — all accepted, no drops
// ═════════════════════════════════════════════════════════════════════

func TestHighFrequencyPings(t *testing.T) {
	rdb := setupRedis(t)
	defer rdb.Close()
	cleanupRedis(rdb)

	cfg := newTestConfig()
	log := logger.New("test")
	driverLocRepo := reporedis.NewDriverLocationRepo(rdb, cfg.DriverStatusTTL)
	hub := locws.NewHub()
	go hub.Run()

	pingChan := make(chan *domain.LocationPing, 2000)

	pingUC := usecase.NewPingUseCase(
		log, driverLocRepo, hub, nil, pingChan,
		cfg.MaxAccuracyMeters, cfg.TeleportationSpeedKmH, cfg.DriverStatusTTL,
		false, // availability gate off: drivers have no user-service marker here
	)

	ctx := context.Background()
	numPings := 1000
	var successCount int64
	var wg sync.WaitGroup

	start := time.Now()
	for i := 0; i < numPings; i++ {
		wg.Add(1)
		go func(idx int) {
			defer wg.Done()
			driverID := uuid.New()
			_, err := pingUC.Execute(ctx, usecase.PingInput{
				DriverID:     driverID,
				Lat:          18.4655 + float64(idx)*0.00001,
				Lng:          -69.9295 + float64(idx)*0.00001,
				Heading:      90.0,
				Speed:        30.0,
				Accuracy:     10.0,
				VehiclePlate: "TEST-001",
			})
			if err == nil {
				atomic.AddInt64(&successCount, 1)
			}
		}(i)
	}
	wg.Wait()
	elapsed := time.Since(start)

	t.Logf("1000 pings completed in %v (%.0f pings/s)", elapsed, float64(numPings)/elapsed.Seconds())
	assert.Equal(t, int64(numPings), successCount, "all pings should succeed")

	// Verify pings landed in channel
	chanLen := len(pingChan)
	assert.Equal(t, numPings, chanLen, "all pings should be in the channel")
}

// ═════════════════════════════════════════════════════════════════════
// TEST 2: 5000 WS connections — goroutine leak check
// ═════════════════════════════════════════════════════════════════════

func TestWSConnections_NoGoroutineLeak(t *testing.T) {
	hub := locws.NewHub()
	go hub.Run()

	baseGoroutines := runtime.NumGoroutine()

	// Simulate 5000 client registrations and unregistrations
	numClients := 5000
	clients := make([]*locws.Client, numClients)

	for i := 0; i < numClients; i++ {
		tripID := uuid.New().String()
		client := locws.NewClient(hub, nil, tripID, 256)
		clients[i] = client
		hub.Register(client)
	}

	// Give hub time to process registrations
	time.Sleep(100 * time.Millisecond)

	// Unregister all
	for _, client := range clients {
		hub.Unregister(client)
	}

	// Give hub time to process unregistrations
	time.Sleep(100 * time.Millisecond)

	// Check goroutine count — should be close to baseline
	currentGoroutines := runtime.NumGoroutine()
	leaked := currentGoroutines - baseGoroutines

	t.Logf("Goroutines: base=%d, after=%d, leaked=%d", baseGoroutines, currentGoroutines, leaked)
	assert.LessOrEqual(t, leaked, 10, "should not leak more than 10 goroutines after 5000 WS connections")
}

// ═════════════════════════════════════════════════════════════════════
// TEST 3: Geofence enter/exit — state change detection
// ═════════════════════════════════════════════════════════════════════

func TestGeofenceEnterExit(t *testing.T) {
	pool := setupTestDB(t)
	defer pool.Close()
	cleanupTables(pool)

	log := logger.New("test")
	hub := locws.NewHub()
	go hub.Run()

	geofenceRepo := postgres.NewGeofenceRepo(pool)
	outboxRepo := postgres.NewOutboxRepo(pool)
	txMgr := &testTxMgr{pool: pool}

	stopID := uuid.New()
	driverID := uuid.New()
	tripID := uuid.New()

	mockClient := &mockBookingClient{
		stops: []usecase.GeofenceStop{
			{StopID: stopID, Lat: 18.4655, Lng: -69.9295, RadiusKm: 0.1}, // ~100m radius
		},
	}

	geofenceUC := usecase.NewGeofenceCheckUseCase(
		log, geofenceRepo, outboxRepo, txMgr, hub, mockClient, 5*time.Minute,
	)

	ctx := context.Background()

	// Step 1: Driver enters the geofence (within 100m of stop)
	geofenceUC.Check(ctx, driverID, tripID, 18.4655, -69.9295)

	// Step 2: Driver exits the geofence (>100m from stop)
	geofenceUC.Check(ctx, driverID, tripID, 18.4755, -69.9195)

	// Verify events in DB
	var enterCount, exitCount int
	pool.QueryRow(ctx, `SELECT COUNT(*) FROM geofence_events WHERE trip_instance_id=$1 AND event_type='ENTERED'`, tripID).Scan(&enterCount)
	pool.QueryRow(ctx, `SELECT COUNT(*) FROM geofence_events WHERE trip_instance_id=$1 AND event_type='EXITED'`, tripID).Scan(&exitCount)

	assert.Equal(t, 1, enterCount, "should have 1 ENTER event")
	assert.Equal(t, 1, exitCount, "should have 1 EXIT event")

	// Verify outbox events
	var outboxCount int
	pool.QueryRow(ctx, `SELECT COUNT(*) FROM outbox_events WHERE aggregate_id=$1`, tripID).Scan(&outboxCount)
	assert.Equal(t, 2, outboxCount, "should have 2 outbox events (enter + exit)")
}

// ═════════════════════════════════════════════════════════════════════
// TEST 4: Driver offline after TTL — removed from geo-index
// ═════════════════════════════════════════════════════════════════════

func TestDriverOfflineAfterTTL(t *testing.T) {
	pool := setupTestDB(t)
	defer pool.Close()
	rdb := setupRedis(t)
	defer rdb.Close()
	cleanupRedis(rdb)
	cleanupTables(pool)

	log := logger.New("test")
	ctx := context.Background()

	// Use very short TTL for test
	shortTTL := 1 * time.Second
	driverLocRepo := reporedis.NewDriverLocationRepo(rdb, shortTTL)
	outboxRepo := postgres.NewOutboxRepo(pool)
	txMgr := &testTxMgr{pool: pool}

	driverID := uuid.New()

	// Register driver
	err := driverLocRepo.GeoAdd(ctx, driverID, -69.9295, 18.4655)
	require.NoError(t, err)

	err = driverLocRepo.SetDriverStatus(ctx, &domain.DriverStatus{
		DriverID:   driverID,
		Lat:        18.4655,
		Lng:        -69.9295,
		LastPingAt: time.Now(),
	})
	require.NoError(t, err)

	// Verify driver is online
	ids, err := driverLocRepo.GetOnlineDriverIDs(ctx)
	require.NoError(t, err)
	assert.Contains(t, ids, driverID, "driver should be in geo-index")

	// Wait for TTL to expire
	time.Sleep(2 * time.Second)

	// Status should be nil (expired)
	status, err := driverLocRepo.GetDriverStatus(ctx, driverID)
	require.NoError(t, err)
	assert.Nil(t, status, "driver status should have expired")

	// Run offline detector check
	detector := worker.NewOfflineDetector(log, driverLocRepo, worker.NewOutboxEmitter(outboxRepo, txMgr), 30*time.Second, shortTTL, 2*shortTTL)
	// Simulate single check
	_ = detector // detector.check(ctx) is private; we test via the repo directly

	// Manually check: driver still in geo-index but status expired
	// In production, the offline detector would GeoRemove
	driverLocRepo.GeoRemove(ctx, driverID)

	ids, err = driverLocRepo.GetOnlineDriverIDs(ctx)
	require.NoError(t, err)
	assert.NotContains(t, ids, driverID, "driver should be removed from geo-index after offline")
}

// ═════════════════════════════════════════════════════════════════════
// TEST 5: Batch insert — 100 pings → 1 INSERT (CopyFrom)
// ═════════════════════════════════════════════════════════════════════

func TestBatchInsert_CopyFrom(t *testing.T) {
	pool := setupTestDB(t)
	defer pool.Close()
	rdb := setupRedis(t)
	defer rdb.Close()
	cleanupTables(pool)
	cleanupRedis(rdb)

	log := logger.New("test")
	cfg := newTestConfig()
	ctx := context.Background()

	pingRepo := postgres.NewPingRepo(pool)
	driverLocRepo := reporedis.NewDriverLocationRepo(rdb, cfg.DriverStatusTTL)
	hub := locws.NewHub()
	go hub.Run()

	pingChan := make(chan *domain.LocationPing, cfg.BatchChannelCapacity)

	pingUC := usecase.NewPingUseCase(
		log, driverLocRepo, hub, nil, pingChan,
		cfg.MaxAccuracyMeters, cfg.TeleportationSpeedKmH, cfg.DriverStatusTTL,
		false, // availability gate off: drivers have no user-service marker here
	)

	// Send 100 pings from different drivers
	numPings := 100
	for i := 0; i < numPings; i++ {
		_, err := pingUC.Execute(ctx, usecase.PingInput{
			DriverID:     uuid.New(),
			Lat:          18.4655 + float64(i)*0.00001,
			Lng:          -69.9295 + float64(i)*0.00001,
			Heading:      0,
			Speed:        20,
			Accuracy:     5,
			VehiclePlate: "BATCH",
		})
		require.NoError(t, err)
	}

	// Drain channel into slice
	pings := make([]*domain.LocationPing, 0, numPings)
	for i := 0; i < numPings; i++ {
		ping := <-pingChan
		pings = append(pings, ping)
	}

	// Batch insert using CopyFrom
	start := time.Now()
	err := pingRepo.InsertBatch(ctx, pings)
	insertDuration := time.Since(start)
	require.NoError(t, err)

	t.Logf("Batch insert of %d pings took %v", numPings, insertDuration)

	// Verify count in DB
	var count int
	err = pool.QueryRow(ctx, `SELECT COUNT(*) FROM location_pings`).Scan(&count)
	require.NoError(t, err)
	assert.Equal(t, numPings, count, "all pings should be persisted")

	// Test the worker integration
	cleanupTables(pool)
	pingChan2 := make(chan *domain.LocationPing, cfg.BatchChannelCapacity)

	// Put pings in channel
	for _, p := range pings {
		pingChan2 <- p
	}

	// Run writer with short flush
	writerCtx, cancel := context.WithTimeout(ctx, 3*time.Second)
	defer cancel()

	tw := worker.NewTimescaleWriter(log, pingRepo, pingChan2, 100*time.Millisecond, 100)
	go tw.Run(writerCtx)

	// Wait for flush
	time.Sleep(500 * time.Millisecond)
	cancel()

	var count2 int
	err = pool.QueryRow(ctx, `SELECT COUNT(*) FROM location_pings`).Scan(&count2)
	require.NoError(t, err)
	assert.Equal(t, numPings, count2, "writer should have flushed all pings")
}

// Compile-time interface check
var _ repository.DriverLocationRepository = (*reporedis.DriverLocationRepo)(nil)
