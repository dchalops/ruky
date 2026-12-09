-- ============================================================
-- RUKY — dispatch-service — Migration 000001_init (UP)
-- PostgreSQL 16 + PostGIS — golang-migrate format
-- ============================================================

SET client_encoding = 'UTF8';

CREATE EXTENSION IF NOT EXISTS "uuid-ossp";
CREATE EXTENSION IF NOT EXISTS "pgcrypto";
CREATE EXTENSION IF NOT EXISTS "postgis";

-- ============================================================
-- Reusable function
-- ============================================================
CREATE OR REPLACE FUNCTION set_updated_at()
RETURNS TRIGGER AS $$
BEGIN
    NEW.updated_at = NOW();
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- ============================================================
-- Enum types (guarded: the migration is idempotent so `make migrate` can re-run it)
-- ============================================================
DO $$ BEGIN
    CREATE TYPE dispatch_request_status AS ENUM (
    'SEARCHING','ASSIGNED','DRIVER_ARRIVED','ON_TRIP','COMPLETED','CANCELLED'
);
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
DO $$ BEGIN
    CREATE TYPE dispatch_offer_status AS ENUM ('PENDING','ACCEPTED','REJECTED','EXPIRED');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
DO $$ BEGIN
    CREATE TYPE outbox_status AS ENUM ('PENDING','PROCESSING','PROCESSED','DEAD_LETTER');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

-- ============================================================
-- Table: dispatch_quotes
-- ============================================================
CREATE TABLE IF NOT EXISTS dispatch_quotes (
    id                    UUID                 PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id               UUID                 NOT NULL,
    category_id           UUID,
    origin                GEOMETRY(Point,4326) NOT NULL,
    destination           GEOMETRY(Point,4326) NOT NULL,
    pickup_eta_seconds    INT                  NOT NULL,
    trip_duration_seconds INT                  NOT NULL,
    trip_distance_km      NUMERIC(8,3)         NOT NULL,
    fare                  NUMERIC(14,4)        NOT NULL,
    currency              VARCHAR(3)           NOT NULL DEFAULT 'USD',
    surge_multiplier      NUMERIC(5,4)         NOT NULL DEFAULT 1.0000,
    breakdown             JSONB                NOT NULL,
    expires_at            TIMESTAMPTZ          NOT NULL,
    created_at            TIMESTAMPTZ          NOT NULL DEFAULT NOW()
);

-- ============================================================
-- Table: dispatch_requests
-- ============================================================
CREATE TABLE IF NOT EXISTS dispatch_requests (
    id                  UUID                    PRIMARY KEY DEFAULT gen_random_uuid(),
    quote_id            UUID                    UNIQUE NOT NULL REFERENCES dispatch_quotes(id),
    user_id             UUID                    NOT NULL,
    status              dispatch_request_status NOT NULL DEFAULT 'SEARCHING',
    payment_method_id   UUID,
    assigned_driver_id  UUID,
    assigned_vehicle_id UUID,
    polyline_actual     GEOMETRY(LineString,4326),
    final_fare          NUMERIC(14,4),
    idempotency_key     VARCHAR(100)            UNIQUE,
    created_at          TIMESTAMPTZ             NOT NULL DEFAULT NOW(),
    updated_at          TIMESTAMPTZ             NOT NULL DEFAULT NOW()
);

DROP TRIGGER IF EXISTS trg_dispatch_requests_updated_at ON dispatch_requests;
CREATE TRIGGER trg_dispatch_requests_updated_at
    BEFORE UPDATE ON dispatch_requests
    FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- ============================================================
-- Table: dispatch_offers
-- ============================================================
CREATE TABLE IF NOT EXISTS dispatch_offers (
    id               UUID                  PRIMARY KEY DEFAULT gen_random_uuid(),
    request_id       UUID                  NOT NULL REFERENCES dispatch_requests(id) ON DELETE CASCADE,
    driver_id        UUID                  NOT NULL,
    status           dispatch_offer_status NOT NULL DEFAULT 'PENDING',
    score            NUMERIC(6,2),
    offered_at       TIMESTAMPTZ           NOT NULL DEFAULT NOW(),
    responded_at     TIMESTAMPTZ,
    rejection_reason VARCHAR(200),
    expires_at       TIMESTAMPTZ           NOT NULL
);

-- ============================================================
-- Table: dispatch_state_log
-- ============================================================
CREATE TABLE IF NOT EXISTS dispatch_state_log (
    id           UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
    request_id   UUID        NOT NULL REFERENCES dispatch_requests(id) ON DELETE CASCADE,
    from_status  VARCHAR(30),
    to_status    VARCHAR(30) NOT NULL,
    triggered_by VARCHAR(50) NOT NULL,
    actor_id     UUID,
    metadata     JSONB,
    created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ============================================================
-- Table: outbox_events
-- ============================================================
CREATE TABLE IF NOT EXISTS outbox_events (
    id             BIGSERIAL     PRIMARY KEY,
    aggregate_type VARCHAR(50)   NOT NULL,
    aggregate_id   UUID          NOT NULL,
    event_type     VARCHAR(100)  NOT NULL,
    payload        JSONB         NOT NULL,
    status         outbox_status NOT NULL DEFAULT 'PENDING',
    attempts       SMALLINT      NOT NULL DEFAULT 0,
    last_error     TEXT,
    created_at     TIMESTAMPTZ   NOT NULL DEFAULT NOW(),
    processed_at   TIMESTAMPTZ
);

-- ============================================================
-- Indexes
-- ============================================================

-- dispatch_quotes
CREATE INDEX IF NOT EXISTS idx_dq_user_id ON dispatch_quotes (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_dq_origin ON dispatch_quotes USING GIST (origin);
CREATE INDEX IF NOT EXISTS idx_dq_destination ON dispatch_quotes USING GIST (destination);
CREATE INDEX IF NOT EXISTS idx_dq_expires ON dispatch_quotes (expires_at);

-- dispatch_requests
CREATE INDEX IF NOT EXISTS idx_dr_user_id ON dispatch_requests (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_dr_driver_id ON dispatch_requests (assigned_driver_id) WHERE assigned_driver_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_dr_status ON dispatch_requests (status) WHERE status IN ('SEARCHING','ASSIGNED','ON_TRIP');

-- dispatch_offers
CREATE INDEX IF NOT EXISTS idx_do_request_id ON dispatch_offers (request_id);
CREATE INDEX IF NOT EXISTS idx_do_driver_id ON dispatch_offers (driver_id, offered_at DESC);
CREATE INDEX IF NOT EXISTS idx_do_pending ON dispatch_offers (status, expires_at) WHERE status = 'PENDING';

-- dispatch_state_log
CREATE INDEX IF NOT EXISTS idx_dsl_request_id ON dispatch_state_log (request_id, created_at);

-- outbox_events
CREATE INDEX IF NOT EXISTS idx_ob_pending ON outbox_events (status, created_at) WHERE status IN ('PENDING','PROCESSING');
