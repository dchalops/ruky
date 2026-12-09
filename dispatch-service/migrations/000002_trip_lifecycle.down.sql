-- ============================================================
-- RUKY — dispatch-service — Migration 000002_trip_lifecycle (DOWN)
-- ============================================================

DROP INDEX IF EXISTS idx_ob_scheduled;

DROP INDEX IF EXISTS idx_dr_status;
CREATE INDEX IF NOT EXISTS idx_dr_status ON dispatch_requests (status)
    WHERE status IN ('SEARCHING','ASSIGNED','ON_TRIP');

ALTER TABLE dispatch_offers
    DROP COLUMN IF EXISTS pickup_eta_seconds;

ALTER TABLE dispatch_requests
    DROP COLUMN IF EXISTS cancelled_at,
    DROP COLUMN IF EXISTS completed_at,
    DROP COLUMN IF EXISTS started_at,
    DROP COLUMN IF EXISTS arrived_at,
    DROP COLUMN IF EXISTS assigned_at,
    DROP COLUMN IF EXISTS cancellation_fee,
    DROP COLUMN IF EXISTS cancelled_by,
    DROP COLUMN IF EXISTS cancel_reason,
    DROP COLUMN IF EXISTS dest_override,
    DROP COLUMN IF EXISTS dest_address,
    DROP COLUMN IF EXISTS origin_address;

ALTER TABLE outbox_events
    DROP COLUMN IF EXISTS scheduled_at;
