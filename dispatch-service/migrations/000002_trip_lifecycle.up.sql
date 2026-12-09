-- ============================================================
-- RUKY — dispatch-service — Migration 000002_trip_lifecycle (UP)
-- Driver trip lifecycle (arrive/start/complete/cancel), persisted
-- addresses, destination changes and cancellation details.
-- Idempotent (IF NOT EXISTS) so it is safe with the psql fallback
-- in scripts/run-migrations.sh.
-- ============================================================

-- Outbox retry scheduling (used by OutboxRepo.ClaimBatch / MarkFailed).
ALTER TABLE outbox_events
    ADD COLUMN IF NOT EXISTS scheduled_at TIMESTAMPTZ;

ALTER TABLE dispatch_requests
    ADD COLUMN IF NOT EXISTS origin_address   TEXT,
    ADD COLUMN IF NOT EXISTS dest_address     TEXT,
    -- Set when the passenger confirms a destination change; overrides quote destination.
    ADD COLUMN IF NOT EXISTS dest_override    GEOMETRY(Point,4326),
    ADD COLUMN IF NOT EXISTS cancel_reason    VARCHAR(500),
    ADD COLUMN IF NOT EXISTS cancelled_by     VARCHAR(20),
    ADD COLUMN IF NOT EXISTS cancellation_fee NUMERIC(14,4),
    ADD COLUMN IF NOT EXISTS assigned_at      TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS arrived_at       TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS started_at       TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS completed_at     TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS cancelled_at     TIMESTAMPTZ;

ALTER TABLE dispatch_offers
    ADD COLUMN IF NOT EXISTS pickup_eta_seconds INT;

-- Active-status index now covers DRIVER_ARRIVED (driver busy checks).
DROP INDEX IF EXISTS idx_dr_status;
CREATE INDEX IF NOT EXISTS idx_dr_status ON dispatch_requests (status)
    WHERE status IN ('SEARCHING','ASSIGNED','DRIVER_ARRIVED','ON_TRIP');

CREATE INDEX IF NOT EXISTS idx_ob_scheduled ON outbox_events (scheduled_at)
    WHERE status = 'PENDING' AND scheduled_at IS NOT NULL;
