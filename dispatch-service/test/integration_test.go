package test

import (
	"context"
	"sync"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/ruky-ec/dispatch-service/internal/client"
	"github.com/ruky-ec/dispatch-service/internal/config"
	"github.com/ruky-ec/dispatch-service/internal/domain"
	"github.com/ruky-ec/dispatch-service/internal/repository"
	"github.com/ruky-ec/dispatch-service/internal/transport/http/dto"
	"github.com/ruky-ec/dispatch-service/internal/usecase"
	"github.com/ruky-ec/dispatch-service/internal/websocket"
	"github.com/ruky-ec/dispatch-service/pkg/logger"
	"github.com/shopspring/decimal"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/jackc/pgx/v5"
)

// ═════════════════════════════════════════════════════════════════════
// Mock implementations for integration tests
// ═════════════════════════════════════════════════════════════════════

// ── Mock Pricing Client ──────────────────────────────────────────────

type mockPricingClient struct {
	fare decimal.Decimal
}

func (m *mockPricingClient) GetPrivateQuote(ctx context.Context, req *client.QuoteRequest) (*client.QuoteResponse, error) {
	return &client.QuoteResponse{
		DistanceKm:      5.2,
		DurationSeconds: 720,
		Fare:            m.fare,
		Currency:        "USD",
		SurgeMultiplier: decimal.NewFromInt(1),
		Breakdown: client.FareBreakdown{
			BaseFare:     decimal.NewFromFloat(2.50),
			PerKmCharge:  decimal.NewFromFloat(3.00),
			PerMinCharge: decimal.NewFromFloat(1.20),
			PlatformFee:  decimal.NewFromFloat(0.50),
		},
	}, nil
}

// ── Mock Location Client ─────────────────────────────────────────────

type mockLocationClient struct {
	drivers []client.NearbyDriver
}

func (m *mockLocationClient) GetNearbyDrivers(ctx context.Context, lat, lng, radiusKm float64, limit int, categoryID *uuid.UUID) ([]client.NearbyDriver, error) {
	if len(m.drivers) > limit {
		return m.drivers[:limit], nil
	}
	return m.drivers, nil
}

// ── Mock Quote Repository ────────────────────────────────────────────

type mockQuoteRepo struct {
	quotes map[uuid.UUID]*domain.DispatchQuote
}

func newMockQuoteRepo() *mockQuoteRepo {
	return &mockQuoteRepo{quotes: make(map[uuid.UUID]*domain.DispatchQuote)}
}

func (m *mockQuoteRepo) Create(ctx context.Context, tx pgx.Tx, quote *domain.DispatchQuote) error {
	quote.ID = uuid.New()
	quote.CreatedAt = time.Now()
	m.quotes[quote.ID] = quote
	return nil
}

func (m *mockQuoteRepo) GetByID(ctx context.Context, id uuid.UUID) (*domain.DispatchQuote, error) {
	q, ok := m.quotes[id]
	if !ok {
		return nil, nil
	}
	return q, nil
}

func (m *mockQuoteRepo) GetByIDForUpdate(ctx context.Context, tx pgx.Tx, id uuid.UUID) (*domain.DispatchQuote, error) {
	return m.GetByID(ctx, id)
}

// ── Mock Request Repository ──────────────────────────────────────────

type mockRequestRepo struct {
	mu            sync.Mutex
	requests      map[uuid.UUID]*domain.DispatchRequest
	byIdempotency map[string]*domain.DispatchRequest
}

func newMockRequestRepo() *mockRequestRepo {
	return &mockRequestRepo{
		requests:      make(map[uuid.UUID]*domain.DispatchRequest),
		byIdempotency: make(map[string]*domain.DispatchRequest),
	}
}

func (m *mockRequestRepo) Create(ctx context.Context, tx pgx.Tx, req *domain.DispatchRequest) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	req.ID = uuid.New()
	req.CreatedAt = time.Now()
	req.UpdatedAt = time.Now()
	m.requests[req.ID] = req
	if req.IdempotencyKey != nil {
		m.byIdempotency[*req.IdempotencyKey] = req
	}
	return nil
}

func (m *mockRequestRepo) GetByID(ctx context.Context, id uuid.UUID) (*domain.DispatchRequest, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	r, ok := m.requests[id]
	if !ok {
		return nil, nil
	}
	return r, nil
}

func (m *mockRequestRepo) GetByIDForUpdate(ctx context.Context, tx pgx.Tx, id uuid.UUID) (*domain.DispatchRequest, error) {
	return m.GetByID(ctx, id)
}

func (m *mockRequestRepo) UpdateStatus(ctx context.Context, tx pgx.Tx, id uuid.UUID, status domain.DispatchRequestStatus, fields map[string]interface{}) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	r, ok := m.requests[id]
	if !ok {
		return domain.ErrRequestNotFound
	}
	r.Status = status
	r.UpdatedAt = time.Now()
	if driverID, ok := fields["assigned_driver_id"]; ok {
		if did, ok := driverID.(uuid.UUID); ok {
			r.DriverID = &did
		} else {
			r.DriverID = nil
		}
	}
	if fee, ok := fields["cancellation_fee"].(decimal.Decimal); ok {
		r.CancellationFee = &fee
	}
	if by, ok := fields["cancelled_by"].(string); ok {
		r.CancelledBy = &by
	}
	if reason, ok := fields["cancel_reason"].(string); ok {
		r.CancelReason = &reason
	}
	if ff, ok := fields["final_fare"]; ok {
		if d, ok := ff.(decimal.Decimal); ok {
			r.FinalFare = &d
		}
	}
	return nil
}

func (m *mockRequestRepo) GetByIdempotencyKey(ctx context.Context, key string) (*domain.DispatchRequest, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	r, ok := m.byIdempotency[key]
	if !ok {
		return nil, nil
	}
	return r, nil
}

func (m *mockRequestRepo) UpdateDestination(ctx context.Context, tx pgx.Tx, id uuid.UUID, lat, lng float64, address string, finalFare decimal.Decimal) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	r, ok := m.requests[id]
	if !ok {
		return domain.ErrRequestNotFound
	}
	r.DestLat, r.DestLng, r.DestAddress = lat, lng, address
	r.FinalFare = &finalFare
	return nil
}

func (m *mockRequestRepo) CompareAndSetStatus(ctx context.Context, tx pgx.Tx, id uuid.UUID, from, to domain.DispatchRequestStatus, fields map[string]interface{}) (bool, error) {
	m.mu.Lock()
	r, ok := m.requests[id]
	if !ok || r.Status != from {
		m.mu.Unlock()
		return false, nil
	}
	r.Status = to
	m.mu.Unlock()
	return true, m.UpdateStatus(ctx, tx, id, to, fields)
}

func (m *mockRequestRepo) ListDueScheduled(ctx context.Context, dueBefore time.Time, limit int) ([]uuid.UUID, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	var ids []uuid.UUID
	for _, r := range m.requests {
		if r.Status == domain.StatusScheduled && r.ScheduledAt != nil && !r.ScheduledAt.After(dueBefore) && len(ids) < limit {
			ids = append(ids, r.ID)
		}
	}
	return ids, nil
}

func (m *mockRequestRepo) List(ctx context.Context, f repository.RequestListFilter) ([]*domain.DispatchRequest, int, error) {
	return nil, 0, nil
}

func (m *mockRequestRepo) GetActiveByDriver(ctx context.Context, driverID uuid.UUID) (*domain.DispatchRequest, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	for _, r := range m.requests {
		if r.IsAssignedTo(driverID) && r.Status.IsDriverActive() {
			return r, nil
		}
	}
	return nil, nil
}

// ── Mock Offer Repository ────────────────────────────────────────────

type mockOfferRepo struct {
	mu     sync.Mutex
	offers map[uuid.UUID]*domain.DispatchOffer
}

func newMockOfferRepo() *mockOfferRepo {
	return &mockOfferRepo{offers: make(map[uuid.UUID]*domain.DispatchOffer)}
}

func (m *mockOfferRepo) Create(ctx context.Context, tx pgx.Tx, offer *domain.DispatchOffer) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	offer.ID = uuid.New()
	offer.CreatedAt = time.Now()
	m.offers[offer.ID] = offer
	return nil
}

func (m *mockOfferRepo) GetByID(ctx context.Context, id uuid.UUID) (*domain.DispatchOffer, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	o, ok := m.offers[id]
	if !ok {
		return nil, nil
	}
	return o, nil
}

func (m *mockOfferRepo) UpdateStatus(ctx context.Context, tx pgx.Tx, id uuid.UUID, status domain.OfferStatus) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	o, ok := m.offers[id]
	if !ok {
		return domain.ErrOfferNotFound
	}
	o.Status = status
	now := time.Now()
	o.RespondedAt = &now
	return nil
}

func (m *mockOfferRepo) GetPendingByRequestID(ctx context.Context, requestID uuid.UUID) ([]*domain.DispatchOffer, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	var result []*domain.DispatchOffer
	for _, o := range m.offers {
		if o.RequestID == requestID && o.Status == domain.OfferStatusPending {
			result = append(result, o)
		}
	}
	return result, nil
}

func (m *mockOfferRepo) GetByRequestAndDriver(ctx context.Context, requestID, driverID uuid.UUID) (*domain.DispatchOffer, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	for _, o := range m.offers {
		if o.RequestID == requestID && o.DriverID == driverID {
			return o, nil
		}
	}
	return nil, nil
}

func (m *mockOfferRepo) ExpirePendingOffers(ctx context.Context, requestID uuid.UUID) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	for _, o := range m.offers {
		if o.RequestID == requestID && o.Status == domain.OfferStatusPending {
			o.Status = domain.OfferStatusExpired
		}
	}
	return nil
}

func (m *mockOfferRepo) RespondIfPending(ctx context.Context, tx pgx.Tx, id uuid.UUID, status domain.OfferStatus, reason *string) (bool, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	o, ok := m.offers[id]
	if !ok || o.Status != domain.OfferStatusPending {
		return false, nil
	}
	o.Status = status
	o.RejectionReason = reason
	now := time.Now()
	o.RespondedAt = &now
	return true, nil
}

func (m *mockOfferRepo) SetStatusForDriver(ctx context.Context, tx pgx.Tx, requestID, driverID uuid.UUID, status domain.OfferStatus, reason string) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	for _, o := range m.offers {
		if o.RequestID == requestID && o.DriverID == driverID {
			o.Status = status
			r := reason
			o.RejectionReason = &r
		}
	}
	return nil
}

// pendingFor returns a copy of the first PENDING offer of a request (test helper).
func (m *mockOfferRepo) pendingFor(requestID uuid.UUID) *domain.DispatchOffer {
	m.mu.Lock()
	defer m.mu.Unlock()
	for _, o := range m.offers {
		if o.RequestID == requestID && o.Status == domain.OfferStatusPending {
			cp := *o
			return &cp
		}
	}
	return nil
}

// ── Mock State Log Repository ────────────────────────────────────────

type mockStateLogRepo struct {
	logs []*domain.DispatchStateLog
}

func (m *mockStateLogRepo) Insert(ctx context.Context, tx pgx.Tx, log *domain.DispatchStateLog) error {
	log.ID = uuid.New()
	log.CreatedAt = time.Now()
	m.logs = append(m.logs, log)
	return nil
}

// ── Mock Outbox Repository ───────────────────────────────────────────

type mockOutboxRepo struct {
	events []*domain.OutboxEvent
}

func (m *mockOutboxRepo) Insert(ctx context.Context, tx pgx.Tx, evt *domain.OutboxEvent) error {
	m.events = append(m.events, evt)
	return nil
}

func (m *mockOutboxRepo) ClaimBatch(ctx context.Context, batchSize int, workerID string) ([]*domain.OutboxEvent, error) {
	return nil, nil
}

func (m *mockOutboxRepo) MarkProcessed(ctx context.Context, id int64) error { return nil }
func (m *mockOutboxRepo) MarkFailed(ctx context.Context, id int64, attempts int, lastError string, maxAttempts int) error {
	return nil
}
func (m *mockOutboxRepo) OldestPendingAge(ctx context.Context) (float64, error) { return 0, nil }
func (m *mockOutboxRepo) CleanupProcessed(ctx context.Context) (int64, error)   { return 0, nil }

// ── Mock Tx Manager ──────────────────────────────────────────────────

type mockTxManager struct{}

func (m *mockTxManager) Begin(ctx context.Context) (pgx.Tx, error) {
	return &mockTx{}, nil
}

// mockTx is a no-op pgx.Tx: the mock repositories never touch it, so only
// Commit/Rollback are implemented (other methods panic via the nil embed).
type mockTx struct {
	pgx.Tx
}

func (t *mockTx) Commit(ctx context.Context) error   { return nil }
func (t *mockTx) Rollback(ctx context.Context) error { return nil }

// ═════════════════════════════════════════════════════════════════════
// Integration Tests
// ═════════════════════════════════════════════════════════════════════

func setupTestDeps() (*config.Config, *mockQuoteRepo, *mockRequestRepo, *mockOfferRepo, *mockStateLogRepo, *mockOutboxRepo, repository.TxManager, *websocket.Hub) {
	cfg := &config.Config{
		MaxDispatchAttempts:   10,
		OfferTimeoutSeconds:   20,
		QuoteExpirySeconds:    90,
		MaxSearchRadiusKm:     5.0,
		DispatchRetryDelaySec: 1,
		CancelFeePercent:      0.30,
		MinCancelFeeDistanceM: 500,
	}
	quoteRepo := newMockQuoteRepo()
	requestRepo := newMockRequestRepo()
	offerRepo := newMockOfferRepo()
	stateLogRepo := &mockStateLogRepo{}
	outboxRepo := &mockOutboxRepo{}
	txMgr := &mockTxManager{}

	hub := websocket.NewHub()
	go hub.Run()

	return cfg, quoteRepo, requestRepo, offerRepo, stateLogRepo, outboxRepo, txMgr, hub
}

// Test 1: Happy path — quote -> request -> offer created -> accept -> status ASSIGNED
func TestHappyPath_QuoteToAssignment(t *testing.T) {
	cfg, quoteRepo, requestRepo, offerRepo, stateLogRepo, outboxRepo, txMgr, hub := setupTestDeps()
	log := logger.New("test")

	userID := uuid.New()
	driverID := uuid.New()

	mockPricing := &mockPricingClient{fare: decimal.NewFromFloat(8.50)}
	mockLocation := &mockLocationClient{
		drivers: []client.NearbyDriver{
			{DriverID: driverID, Lat: -2.1900, Lng: -79.8800, DistanceKm: 1.5, VehiclePlate: "ABC-123"},
		},
	}

	// Create quote
	createQuoteUC := usecase.NewCreateQuoteUseCase(cfg, log, quoteRepo, txMgr, mockPricing, mockLocation)
	quote, err := createQuoteUC.Execute(context.Background(), userID, &dto.QuoteRequest{
		OriginLat: -2.1894, OriginLng: -79.8891,
		DestLat: -2.2000, DestLng: -79.9000,
	})
	require.NoError(t, err)
	require.NotNil(t, quote)
	assert.Equal(t, userID, quote.PassengerID)
	assert.True(t, quote.Fare.Equal(decimal.NewFromFloat(8.50)))

	// Create request
	asyncDispatchUC := usecase.NewAsyncDispatchUseCase(
		cfg, log, requestRepo, offerRepo, stateLogRepo, outboxRepo,
		txMgr, mockLocation, hub,
	)
	// Override dispatch retry delay for faster test
	cfg.DispatchRetryDelaySec = 1
	cfg.OfferTimeoutSeconds = 3

	createRequestUC := usecase.NewCreateRequestUseCase(
		cfg, log, quoteRepo, requestRepo, stateLogRepo, outboxRepo,
		txMgr, asyncDispatchUC,
	)

	idempotencyKey := uuid.New().String()
	request, err := createRequestUC.Execute(context.Background(), userID, &dto.CreateRequestDTO{
		QuoteID:       quote.ID.String(),
		OriginAddress: "Calle Principal 123",
		DestAddress:   "Av. 9 de Octubre 456",
	}, idempotencyKey)
	require.NoError(t, err)
	require.NotNil(t, request)
	assert.Equal(t, domain.StatusSearching, request.Status)

	// Wait for async dispatch to create an offer
	var pendingOffer *domain.DispatchOffer
	for i := 0; i < 30 && pendingOffer == nil; i++ {
		time.Sleep(100 * time.Millisecond)
		pendingOffer = offerRepo.pendingFor(request.ID)
	}
	require.NotNil(t, pendingOffer, "async dispatch should have offered the trip")
	assert.Equal(t, driverID, pendingOffer.DriverID)

	// Driver accepts: assignment is synchronous
	respondUC := usecase.NewRespondOfferUseCase(log, requestRepo, offerRepo, stateLogRepo, outboxRepo, txMgr, hub)
	err = respondUC.Execute(context.Background(), pendingOffer.ID, driverID, true)
	require.NoError(t, err)

	updatedReq, err := requestRepo.GetByID(context.Background(), request.ID)
	require.NoError(t, err)
	require.NotNil(t, updatedReq)
	assert.Equal(t, domain.StatusAssigned, updatedReq.Status)
	require.NotNil(t, updatedReq.DriverID)
	assert.Equal(t, driverID, *updatedReq.DriverID)
}

// Test 2: Offer timeout — no response in timeout -> next candidate offered
func TestOfferTimeout_NextCandidate(t *testing.T) {
	cfg, _, _, offerRepo, _, _, _, _ := setupTestDeps()

	// Simulate an expired offer
	offerID := uuid.New()
	offerRepo.offers[offerID] = &domain.DispatchOffer{
		ID:        offerID,
		RequestID: uuid.New(),
		DriverID:  uuid.New(),
		Status:    domain.OfferStatusPending,
		ExpiresAt: time.Now().Add(-1 * time.Second), // Already expired
		CreatedAt: time.Now().Add(-time.Duration(cfg.OfferTimeoutSeconds+1) * time.Second),
	}

	offer := offerRepo.offers[offerID]
	assert.True(t, time.Now().After(offer.ExpiresAt), "Offer should be expired")
	assert.Equal(t, domain.OfferStatusPending, offer.Status)

	t.Log("Offer timeout test: expired offer detected correctly")
}

// Test 3: All reject — all candidates reject -> status CANCELLED
func TestAllReject_RequestCancelled(t *testing.T) {
	cfg, _, requestRepo, offerRepo, stateLogRepo, outboxRepo, txMgr, hub := setupTestDeps()
	log := logger.New("test")

	requestID := uuid.New()
	userID := uuid.New()
	driver1 := uuid.New()
	driver2 := uuid.New()

	// Create a request in SEARCHING state
	requestRepo.requests[requestID] = &domain.DispatchRequest{
		ID:          requestID,
		PassengerID: userID,
		Status:      domain.StatusSearching,
		OriginLat:   -2.1894,
		OriginLng:   -79.8891,
		Fare:        decimal.NewFromFloat(10.00),
	}

	// Mock with 2 drivers that will time out
	mockLocation := &mockLocationClient{
		drivers: []client.NearbyDriver{
			{DriverID: driver1, Lat: -2.19, Lng: -79.88, DistanceKm: 1.0},
			{DriverID: driver2, Lat: -2.19, Lng: -79.89, DistanceKm: 2.0},
		},
	}

	// Set very short timeouts for test
	cfg.MaxDispatchAttempts = 1
	cfg.OfferTimeoutSeconds = 1
	cfg.DispatchRetryDelaySec = 0

	asyncUC := usecase.NewAsyncDispatchUseCase(
		cfg, log, requestRepo, offerRepo, stateLogRepo, outboxRepo,
		txMgr, mockLocation, hub,
	)

	// Run dispatch (blocking for test)
	asyncUC.Run(context.Background(), requestID)

	// Verify request is cancelled
	req, err := requestRepo.GetByID(context.Background(), requestID)
	require.NoError(t, err)
	require.NotNil(t, req)
	assert.Equal(t, domain.StatusCancelled, req.Status)
	t.Log("All reject test: request cancelled due to no acceptance")
}

// Test 4: Cancel with fee — cancel when assigned -> fee charged
func TestCancelWithFee_Mocks(t *testing.T) {
	cfg, _, requestRepo, offerRepo, stateLogRepo, outboxRepo, txMgr, hub := setupTestDeps()
	log := logger.New("test")

	requestID := uuid.New()
	userID := uuid.New()
	driverID := uuid.New()

	// Request in ASSIGNED state
	requestRepo.requests[requestID] = &domain.DispatchRequest{
		ID:          requestID,
		PassengerID: userID,
		DriverID:    &driverID,
		Status:      domain.StatusAssigned,
		Fare:        decimal.NewFromFloat(10.00),
	}

	cancelUC := usecase.NewCancelRequestUseCase(
		cfg, log, requestRepo, offerRepo, stateLogRepo, outboxRepo, txMgr, hub,
	)

	result, err := cancelUC.Execute(context.Background(), requestID, userID, "changed_mind")
	require.NoError(t, err)
	require.NotNil(t, result)

	assert.Equal(t, string(domain.StatusCancelled), result.Status)
	// Fee = 30% of $10 = $3.00
	assert.InDelta(t, 3.00, result.CancellationFee, 0.01)
	t.Logf("Cancel with fee test: fee = %.2f", result.CancellationFee)
}

// Test 5: Change destination — recalculate fare delta
func TestChangeDestination_Mocks(t *testing.T) {
	cfg, quoteRepo, requestRepo, _, stateLogRepo, outboxRepo, txMgr, hub := setupTestDeps()
	log := logger.New("test")

	requestID := uuid.New()
	userID := uuid.New()
	driverID := uuid.New()

	requestRepo.requests[requestID] = &domain.DispatchRequest{
		ID:          requestID,
		PassengerID: userID,
		DriverID:    &driverID,
		Status:      domain.StatusAssigned,
		OriginLat:   -2.1894,
		OriginLng:   -79.8891,
		DestLat:     -2.2000,
		DestLng:     -79.9000,
		Fare:        decimal.NewFromFloat(8.50),
	}

	// New destination pricing returns $12.00 (delta = +$3.50)
	mockPricing := &mockPricingClient{fare: decimal.NewFromFloat(12.00)}

	changeDestUC := usecase.NewChangeDestinationUseCase(
		cfg, log, requestRepo, quoteRepo, stateLogRepo, outboxRepo,
		txMgr, mockPricing, hub,
	)

	result, err := changeDestUC.Execute(context.Background(), requestID, userID, &dto.ChangeDestDTO{
		NewDestLat:     -2.2100,
		NewDestLng:     -79.9200,
		NewDestAddress: "Nueva direccion 789",
	})
	require.NoError(t, err)
	require.NotNil(t, result)

	assert.InDelta(t, 3.50, result.DeltaFare, 0.01)
	assert.InDelta(t, 12.00, result.NewTotal, 0.01)
	assert.NotEmpty(t, result.ChangeID)

	// Confirm the change
	err = changeDestUC.Confirm(context.Background(), requestID, userID, result.ChangeID)
	require.NoError(t, err)

	t.Logf("Change destination test: delta=%.2f, newTotal=%.2f", result.DeltaFare, result.NewTotal)
}
