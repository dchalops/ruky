-- ============================================================
-- RUKY — location-service — Migration 000002_outbox_events
-- Transactional outbox (location.driver_went_offline, driver.gps_timeout,
-- location.geofence_enter/exit). Plain table: rows are short-lived.
-- ============================================================

CREATE TABLE IF NOT EXISTS outbox_events (
    id              BIGSERIAL       PRIMARY KEY,
    aggregate_type  VARCHAR(50)     NOT NULL,
    aggregate_id    UUID            NOT NULL,
    event_type      VARCHAR(100)    NOT NULL,
    payload         JSONB           NOT NULL DEFAULT '{}',
    status          VARCHAR(20)     NOT NULL DEFAULT 'PENDING',
    attempts        INT             NOT NULL DEFAULT 0,
    last_error      TEXT,
    scheduled_at    TIMESTAMPTZ,
    created_at      TIMESTAMPTZ     NOT NULL DEFAULT NOW(),
    processed_at    TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_outbox_pending
    ON outbox_events (created_at ASC)
    WHERE status = 'PENDING';

CREATE INDEX IF NOT EXISTS idx_outbox_processed
    ON outbox_events (processed_at)
    WHERE status = 'PROCESSED';
