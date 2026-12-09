-- ============================================================
-- RUKY — dispatch-service — Migration 000003_scheduled_rides (UP)
-- Scheduled private rides: requests booked for later stay in
-- SCHEDULED until the activation job moves them to SEARCHING.
-- Idempotent (IF NOT EXISTS) so it is safe to re-run.
-- ============================================================

-- New status. ADD VALUE cannot be used in the same transaction that adds it,
-- so nothing below references the 'SCHEDULED' literal.
ALTER TYPE dispatch_request_status ADD VALUE IF NOT EXISTS 'SCHEDULED' BEFORE 'SEARCHING';

-- Requested pickup time; NULL = on-demand. Kept after activation for history.
ALTER TABLE dispatch_requests
    ADD COLUMN IF NOT EXISTS scheduled_at TIMESTAMPTZ;

-- Pickup time a quote was priced for (NULL = priced for "now").
ALTER TABLE dispatch_quotes
    ADD COLUMN IF NOT EXISTS scheduled_at TIMESTAMPTZ;

-- Activation job: WHERE status = 'SCHEDULED' AND scheduled_at <= now + lead.
CREATE INDEX IF NOT EXISTS idx_dr_scheduled ON dispatch_requests (status, scheduled_at)
    WHERE scheduled_at IS NOT NULL;
