-- ============================================================
-- RUKY — pricing-service — Migration 000001_init
-- Adds idempotency_keys table + outbox columns
-- Original schema is in database/pricing-service/001_initial_schema.sql
-- ============================================================

-- Add idempotency_keys table
CREATE TABLE IF NOT EXISTS idempotency_keys (
    key             VARCHAR(100) PRIMARY KEY,
    user_id         UUID         NOT NULL,
    request_hash    VARCHAR(64)  NOT NULL DEFAULT '',
    status          VARCHAR(20)  NOT NULL DEFAULT 'PROCESSING',
    response_status INT          NOT NULL DEFAULT 0,
    response_body   BYTEA,
    created_at      TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
    expires_at      TIMESTAMPTZ  NOT NULL DEFAULT NOW() + INTERVAL '24 hours'
);

CREATE INDEX IF NOT EXISTS idx_idem_expires ON idempotency_keys (expires_at);

-- Add scheduled_at and processed_by to outbox_events
ALTER TABLE outbox_events
    ADD COLUMN IF NOT EXISTS scheduled_at TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS processed_by VARCHAR(100);
