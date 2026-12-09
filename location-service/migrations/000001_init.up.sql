-- ============================================================
-- RUKY — location-service — Migration 000001_init
-- TimescaleDB hypertables for location pings + geofence events.
--
-- Mirrors database/location-service/001_initial_schema.sql (the schema the
-- running location_db was created with) and is fully idempotent, so it is a
-- no-op on a database initialised from that script. The continuous aggregate
-- `location_hourly` is intentionally left to that script: continuous
-- aggregates cannot be created inside a transaction (golang-migrate runs
-- each file as one multi-statement exec).
-- ============================================================

CREATE EXTENSION IF NOT EXISTS "uuid-ossp";
CREATE EXTENSION IF NOT EXISTS "pgcrypto";
CREATE EXTENSION IF NOT EXISTS timescaledb;

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'geofence_event_type') THEN
        CREATE TYPE geofence_event_type AS ENUM ('ENTERED', 'EXITED');
    END IF;
END$$;

-- ── Location Pings (hypertable, 1-day chunks) ───────────────
CREATE TABLE IF NOT EXISTS location_pings (
    id               BIGSERIAL,
    driver_id        UUID             NOT NULL,
    lat              DOUBLE PRECISION NOT NULL,
    lng              DOUBLE PRECISION NOT NULL,
    speed            NUMERIC(6,2),
    heading          SMALLINT,
    accuracy         NUMERIC(6,2),
    trip_instance_id UUID,
    ts               TIMESTAMPTZ      NOT NULL,
    PRIMARY KEY (id, ts)
);

SELECT create_hypertable('location_pings', 'ts',
    chunk_time_interval => INTERVAL '1 day',
    if_not_exists => TRUE
);

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM timescaledb_information.hypertables
        WHERE hypertable_name = 'location_pings' AND compression_enabled
    ) THEN
        ALTER TABLE location_pings SET (
            timescaledb.compress,
            timescaledb.compress_segmentby = 'driver_id',
            timescaledb.compress_orderby = 'ts DESC'
        );
    END IF;
END$$;

SELECT add_compression_policy('location_pings', INTERVAL '7 days', if_not_exists => TRUE);
SELECT add_retention_policy('location_pings', INTERVAL '90 days', if_not_exists => TRUE);

CREATE INDEX IF NOT EXISTS idx_lp_driver_ts ON location_pings (driver_id, ts DESC);
CREATE INDEX IF NOT EXISTS idx_lp_trip ON location_pings (trip_instance_id, ts ASC)
    WHERE trip_instance_id IS NOT NULL;

-- ── Driver Status Log (hypertable) ──────────────────────────
CREATE TABLE IF NOT EXISTS driver_status_log (
    id          BIGSERIAL,
    driver_id   UUID        NOT NULL,
    from_status VARCHAR(20),
    to_status   VARCHAR(20) NOT NULL,
    reason      VARCHAR(50),
    ts          TIMESTAMPTZ NOT NULL,
    PRIMARY KEY (id, ts)
);

SELECT create_hypertable('driver_status_log', 'ts',
    chunk_time_interval => INTERVAL '7 days',
    if_not_exists => TRUE
);

CREATE INDEX IF NOT EXISTS idx_dsl_driver_ts ON driver_status_log (driver_id, ts DESC);

-- ── Geofence Events (hypertable) ────────────────────────────
CREATE TABLE IF NOT EXISTS geofence_events (
    id               BIGSERIAL,
    driver_id        UUID                NOT NULL,
    trip_instance_id UUID,
    stop_id          UUID,
    event_type       geofence_event_type NOT NULL,
    ts               TIMESTAMPTZ         NOT NULL,
    PRIMARY KEY (id, ts)
);

SELECT create_hypertable('geofence_events', 'ts',
    chunk_time_interval => INTERVAL '7 days',
    if_not_exists => TRUE
);

CREATE INDEX IF NOT EXISTS idx_gfe_driver_ts ON geofence_events (driver_id, ts DESC);
CREATE INDEX IF NOT EXISTS idx_gfe_trip ON geofence_events (trip_instance_id, ts ASC)
    WHERE trip_instance_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_gfe_stop ON geofence_events (stop_id, ts DESC)
    WHERE stop_id IS NOT NULL;
