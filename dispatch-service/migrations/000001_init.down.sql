-- ============================================================
-- RUKY — dispatch-service — Migration 000001_init (DOWN)
-- Drop tables in reverse dependency order
-- ============================================================

DROP TABLE IF EXISTS outbox_events;
DROP TABLE IF EXISTS dispatch_state_log;
DROP TABLE IF EXISTS dispatch_offers;
DROP TABLE IF EXISTS dispatch_requests;
DROP TABLE IF EXISTS dispatch_quotes;

DROP TYPE IF EXISTS outbox_status;
DROP TYPE IF EXISTS dispatch_offer_status;
DROP TYPE IF EXISTS dispatch_request_status;

DROP FUNCTION IF EXISTS set_updated_at();
