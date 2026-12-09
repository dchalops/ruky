-- ============================================================
-- RUKY — matching-service — Migration 000001_init
-- Adds trip_instances table + idempotency support
-- Original schema is in database/matching-service/001_initial_schema.sql
-- ============================================================

-- Add trip_instances table for FOR UPDATE NOWAIT support
CREATE TABLE IF NOT EXISTS trip_instances (
    id               UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
    route_id         UUID        NOT NULL,
    schedule_id      UUID        NOT NULL,
    vehicle_id       UUID,
    driver_id        UUID,
    departure_date   DATE        NOT NULL,
    departure_time   TIME        NOT NULL,
    status           VARCHAR(20) NOT NULL DEFAULT 'SCHEDULED',
    passengers_count SMALLINT    NOT NULL DEFAULT 0,
    capacity         SMALLINT    NOT NULL DEFAULT 4,
    created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at       TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_ti_schedule_date ON trip_instances (schedule_id, departure_date)
    WHERE status IN ('SCHEDULED', 'OPEN');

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
