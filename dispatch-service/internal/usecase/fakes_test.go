package usecase

import (
	"context"
	"sort"
	"sync"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/ruky-ec/dispatch-service/internal/domain"
	"github.com/ruky-ec/dispatch-service/internal/repository"
	"github.com/shopspring/decimal"
)

// ── Tx ──────────────────────────────────────────────────────────────

type fakeTx struct {
	pgx.Tx    // nil: repos are fakes and never touch the tx
	committed bool
}

func (t *fakeTx) Commit(context.Context) error   { t.committed = true; return nil }
func (t *fakeTx) Rollback(context.Context) error { return nil }

type fakeTxMgr struct{}

func (fakeTxMgr) Begin(context.Context) (pgx.Tx, error) { return &fakeTx{}, nil }

// ── Request repo ────────────────────────────────────────────────────

type fakeRequestRepo struct {
	mu         sync.Mutex
	reqs       map[uuid.UUID]*domain.DispatchRequest
	lastFilter repository.RequestListFilter
}

func newFakeRequestRepo(reqs ...*domain.DispatchRequest) *fakeRequestRepo {
	r := &fakeRequestRepo{reqs: map[uuid.UUID]*domain.DispatchRequest{}}
	for _, req := range reqs {
		r.reqs[req.ID] = req
	}
	return r
}

func (r *fakeRequestRepo) get(id uuid.UUID) *domain.DispatchRequest {
	r.mu.Lock()
	defer r.mu.Unlock()
	req, ok := r.reqs[id]
	if !ok {
		return nil
	}
	cp := *req
	return &cp
}

func (r *fakeRequestRepo) Create(_ context.Context, _ pgx.Tx, req *domain.DispatchRequest) error {
	r.mu.Lock()
	defer r.mu.Unlock()
	req.ID = uuid.New()
	r.reqs[req.ID] = req
	return nil
}

func (r *fakeRequestRepo) GetByID(_ context.Context, id uuid.UUID) (*domain.DispatchRequest, error) {
	return r.get(id), nil
}

func (r *fakeRequestRepo) GetByIDForUpdate(_ context.Context, _ pgx.Tx, id uuid.UUID) (*domain.DispatchRequest, error) {
	return r.get(id), nil
}

func (r *fakeRequestRepo) GetByIdempotencyKey(context.Context, string) (*domain.DispatchRequest, error) {
	return nil, nil
}

func (r *fakeRequestRepo) GetActiveByDriver(_ context.Context, driverID uuid.UUID) (*domain.DispatchRequest, error) {
	r.mu.Lock()
	defer r.mu.Unlock()
	for _, req := range r.reqs {
		if req.IsAssignedTo(driverID) && req.Status.IsDriverActive() {
			cp := *req
			return &cp, nil
		}
	}
	return nil, nil
}

func (r *fakeRequestRepo) UpdateDestination(_ context.Context, _ pgx.Tx, id uuid.UUID, lat, lng float64, address string, finalFare decimal.Decimal) error {
	r.mu.Lock()
	defer r.mu.Unlock()
	req := r.reqs[id]
	req.DestLat, req.DestLng, req.DestAddress = lat, lng, address
	req.FinalFare = &finalFare
	return nil
}

func (r *fakeRequestRepo) CompareAndSetStatus(ctx context.Context, tx pgx.Tx, id uuid.UUID, from, to domain.DispatchRequestStatus, fields map[string]interface{}) (bool, error) {
	r.mu.Lock()
	req, ok := r.reqs[id]
	if !ok || req.Status != from {
		r.mu.Unlock()
		return false, nil
	}
	req.Status = to // atomic check-and-set under the lock
	r.mu.Unlock()
	if len(fields) == 0 {
		return true, nil
	}
	return true, r.UpdateStatus(ctx, tx, id, to, fields)
}

func (r *fakeRequestRepo) ListDueScheduled(_ context.Context, dueBefore time.Time, limit int) ([]uuid.UUID, error) {
	r.mu.Lock()
	defer r.mu.Unlock()
	due := make([]*domain.DispatchRequest, 0)
	for _, req := range r.reqs {
		if req.Status == domain.StatusScheduled && req.ScheduledAt != nil && !req.ScheduledAt.After(dueBefore) {
			due = append(due, req)
		}
	}
	sort.Slice(due, func(i, j int) bool { return due[i].ScheduledAt.Before(*due[j].ScheduledAt) })
	ids := make([]uuid.UUID, 0, len(due))
	for _, req := range due {
		if len(ids) == limit {
			break
		}
		ids = append(ids, req.ID)
	}
	return ids, nil
}

func (r *fakeRequestRepo) List(_ context.Context, f repository.RequestListFilter) ([]*domain.DispatchRequest, int, error) {
	r.lastFilter = f
	r.mu.Lock()
	defer r.mu.Unlock()
	out := make([]*domain.DispatchRequest, 0)
	for _, req := range r.reqs {
		if f.PassengerID != nil && req.PassengerID != *f.PassengerID {
			continue
		}
		if len(f.Statuses) > 0 {
			match := false
			for _, st := range f.Statuses {
				match = match || req.Status == st
			}
			if !match {
				continue
			}
		}
		cp := *req
		out = append(out, &cp)
	}
	return out, len(out), nil
}

func timePtr(v interface{}) *time.Time {
	if t, ok := v.(time.Time); ok {
		return &t
	}
	return nil
}

func (r *fakeRequestRepo) UpdateStatus(_ context.Context, _ pgx.Tx, id uuid.UUID, status domain.DispatchRequestStatus, fields map[string]interface{}) error {
	r.mu.Lock()
	defer r.mu.Unlock()
	req := r.reqs[id]
	req.Status = status
	for col, v := range fields {
		switch col {
		case "assigned_driver_id":
			if d, ok := v.(uuid.UUID); ok {
				req.DriverID = &d
			} else {
				req.DriverID = nil
			}
		case "assigned_at":
			req.AssignedAt = timePtr(v)
		case "arrived_at":
			req.ArrivedAt = timePtr(v)
		case "started_at":
			req.StartedAt = timePtr(v)
		case "completed_at":
			req.CompletedAt = timePtr(v)
		case "cancelled_at":
			req.CancelledAt = timePtr(v)
		case "final_fare":
			d := v.(decimal.Decimal)
			req.FinalFare = &d
		case "cancellation_fee":
			d := v.(decimal.Decimal)
			req.CancellationFee = &d
		case "promo_discount":
			req.PromoDiscount = v.(decimal.Decimal)
		case "cancel_reason":
			s := v.(string)
			req.CancelReason = &s
		case "cancelled_by":
			s := v.(string)
			req.CancelledBy = &s
		default:
			panic("fakeRequestRepo: unexpected column " + col)
		}
	}
	return nil
}

// ── Offer repo ──────────────────────────────────────────────────────

type fakeOfferRepo struct {
	mu     sync.Mutex
	offers map[uuid.UUID]*domain.DispatchOffer
}

func newFakeOfferRepo(offers ...*domain.DispatchOffer) *fakeOfferRepo {
	r := &fakeOfferRepo{offers: map[uuid.UUID]*domain.DispatchOffer{}}
	for _, o := range offers {
		r.offers[o.ID] = o
	}
	return r
}

func (r *fakeOfferRepo) Create(_ context.Context, _ pgx.Tx, o *domain.DispatchOffer) error {
	r.mu.Lock()
	defer r.mu.Unlock()
	o.ID = uuid.New()
	r.offers[o.ID] = o
	return nil
}

func (r *fakeOfferRepo) GetByID(_ context.Context, id uuid.UUID) (*domain.DispatchOffer, error) {
	r.mu.Lock()
	defer r.mu.Unlock()
	o, ok := r.offers[id]
	if !ok {
		return nil, nil
	}
	cp := *o
	return &cp, nil
}

func (r *fakeOfferRepo) UpdateStatus(_ context.Context, _ pgx.Tx, id uuid.UUID, status domain.OfferStatus) error {
	r.mu.Lock()
	defer r.mu.Unlock()
	r.offers[id].Status = status
	return nil
}

func (r *fakeOfferRepo) RespondIfPending(_ context.Context, _ pgx.Tx, id uuid.UUID, status domain.OfferStatus, reason *string) (bool, error) {
	r.mu.Lock()
	defer r.mu.Unlock()
	o := r.offers[id]
	if o == nil || o.Status != domain.OfferStatusPending {
		return false, nil
	}
	o.Status = status
	if reason != nil {
		o.RejectionReason = reason
	}
	return true, nil
}

func (r *fakeOfferRepo) SetStatusForDriver(_ context.Context, _ pgx.Tx, requestID, driverID uuid.UUID, status domain.OfferStatus, reason string) error {
	r.mu.Lock()
	defer r.mu.Unlock()
	for _, o := range r.offers {
		if o.RequestID == requestID && o.DriverID == driverID {
			o.Status = status
			rs := reason
			o.RejectionReason = &rs
		}
	}
	return nil
}

func (r *fakeOfferRepo) GetPendingByRequestID(context.Context, uuid.UUID) ([]*domain.DispatchOffer, error) {
	return nil, nil
}

func (r *fakeOfferRepo) GetByRequestAndDriver(_ context.Context, requestID, driverID uuid.UUID) (*domain.DispatchOffer, error) {
	r.mu.Lock()
	defer r.mu.Unlock()
	for _, o := range r.offers {
		if o.RequestID == requestID && o.DriverID == driverID {
			cp := *o
			return &cp, nil
		}
	}
	return nil, nil
}

func (r *fakeOfferRepo) ExpirePendingOffers(_ context.Context, requestID uuid.UUID) error {
	r.mu.Lock()
	defer r.mu.Unlock()
	for _, o := range r.offers {
		if o.RequestID == requestID && o.Status == domain.OfferStatusPending {
			o.Status = domain.OfferStatusExpired
		}
	}
	return nil
}

// ── State log / outbox / hub ────────────────────────────────────────

type fakeStateLogRepo struct {
	mu   sync.Mutex
	logs []*domain.DispatchStateLog
}

func (r *fakeStateLogRepo) Insert(_ context.Context, _ pgx.Tx, l *domain.DispatchStateLog) error {
	r.mu.Lock()
	defer r.mu.Unlock()
	r.logs = append(r.logs, l)
	return nil
}

type fakeOutboxRepo struct{ events []*domain.OutboxEvent }

func (r *fakeOutboxRepo) Insert(_ context.Context, _ pgx.Tx, e *domain.OutboxEvent) error {
	r.events = append(r.events, e)
	return nil
}
func (r *fakeOutboxRepo) ClaimBatch(context.Context, int, string) ([]*domain.OutboxEvent, error) {
	return nil, nil
}
func (r *fakeOutboxRepo) MarkProcessed(context.Context, int64) error                { return nil }
func (r *fakeOutboxRepo) MarkFailed(context.Context, int64, int, string, int) error { return nil }
func (r *fakeOutboxRepo) OldestPendingAge(context.Context) (float64, error)         { return 0, nil }
func (r *fakeOutboxRepo) CleanupProcessed(context.Context) (int64, error)           { return 0, nil }

func (r *fakeOutboxRepo) types() []string {
	out := make([]string, 0, len(r.events))
	for _, e := range r.events {
		out = append(out, e.EventType)
	}
	return out
}

type fakeHub struct {
	mu   sync.Mutex
	msgs []map[string]interface{}
}

func (h *fakeHub) Broadcast(_ string, payload interface{}) {
	h.mu.Lock()
	defer h.mu.Unlock()
	h.msgs = append(h.msgs, payload.(map[string]interface{}))
}

func (h *fakeHub) types() []string {
	h.mu.Lock()
	defer h.mu.Unlock()
	out := make([]string, 0, len(h.msgs))
	for _, m := range h.msgs {
		out = append(out, m["type"].(string))
	}
	return out
}

func (h *fakeHub) last() map[string]interface{} {
	h.mu.Lock()
	defer h.mu.Unlock()
	return h.msgs[len(h.msgs)-1]["payload"].(map[string]interface{})
}
