-- ============================================================
-- RUKY — booking-service — Migration 000001_init
-- Adds request_hash and status columns to idempotency_keys
-- for full §8B idempotency support.
-- Original schema is in database/booking-service/001_initial_schema.sql
-- ============================================================

-- Add columns needed for full idempotency middleware support
ALTER TABLE idempotency_keys
    ADD COLUMN IF NOT EXISTS request_hash VARCHAR(64) NOT NULL DEFAULT '',
    ADD COLUMN IF NOT EXISTS status VARCHAR(20) NOT NULL DEFAULT 'COMPLETED';

-- Add scheduled_at to outbox_events for retry backoff
ALTER TABLE outbox_events
    ADD COLUMN IF NOT EXISTS scheduled_at TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS processed_by VARCHAR(100);

-- Make user_id nullable in idempotency_keys for system-generated entries
-- (original schema has it NOT NULL, but PROCESSING entries may not have response yet)
ALTER TABLE idempotency_keys
    ALTER COLUMN response_status SET DEFAULT 0;
