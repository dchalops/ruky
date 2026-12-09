-- ============================================================
-- RUKY — dispatch-service — Migration 000003_scheduled_rides (DOWN)
-- PostgreSQL cannot drop an enum value: 'SCHEDULED' stays in
-- dispatch_request_status; pending scheduled rides are cancelled.
-- ============================================================

UPDATE dispatch_requests
SET status = 'CANCELLED',
    cancel_reason = 'SCHEDULE_ROLLBACK',
    cancelled_by = 'SYSTEM',
    cancellation_fee = 0,
    cancelled_at = NOW()
WHERE status::text = 'SCHEDULED';

DROP INDEX IF EXISTS idx_dr_scheduled;

ALTER TABLE dispatch_requests
    DROP COLUMN IF EXISTS scheduled_at;

ALTER TABLE dispatch_quotes
    DROP COLUMN IF EXISTS scheduled_at;
