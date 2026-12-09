-- ============================================================
-- RUKY — dispatch-service — Migration 000004_driver_board (UP)
-- A driver can take ("reservar") a scheduled private ride in advance.
-- At activation time the ride goes straight to that driver (ASSIGNED);
-- if they are not available it falls back to the normal search.
-- One reservation per request (PK). Idempotent.
-- ============================================================

CREATE TABLE IF NOT EXISTS dispatch_scheduled_reservations (
    request_id  UUID        PRIMARY KEY REFERENCES dispatch_requests(id) ON DELETE CASCADE,
    driver_id   UUID        NOT NULL,
    reserved_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_dsr_driver ON dispatch_scheduled_reservations (driver_id);

-- Driver polling of their pending offers.
CREATE INDEX IF NOT EXISTS idx_do_driver_pending ON dispatch_offers (driver_id, expires_at)
    WHERE status = 'PENDING';
