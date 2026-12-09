-- ============================================================
-- RUKY — location-service — Migración inicial V001
-- Base de datos: location_db  |  PostgreSQL 16 + TimescaleDB
-- ============================================================

SET client_encoding = 'UTF8';

CREATE EXTENSION IF NOT EXISTS "uuid-ossp";
CREATE EXTENSION IF NOT EXISTS "pgcrypto";
CREATE EXTENSION IF NOT EXISTS "timescaledb";

-- ============================================================
-- Tipos enumerados
-- ============================================================
CREATE TYPE geofence_event_type AS ENUM ('ENTERED','EXITED');

-- ============================================================
-- Tabla: location_pings
-- Señales GPS enviadas por los conductores vía WebSocket.
-- Hypertable particionada por tiempo para rendimiento a escala.
-- ============================================================
CREATE TABLE location_pings (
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

COMMENT ON TABLE  location_pings IS 'Señales GPS de conductores — hypertable TimescaleDB particionada por ts';
COMMENT ON COLUMN location_pings.id               IS 'PK BIGSERIAL (partitioned con ts)';
COMMENT ON COLUMN location_pings.driver_id        IS 'user_id del conductor (auth-service)';
COMMENT ON COLUMN location_pings.lat              IS 'Latitud WGS84';
COMMENT ON COLUMN location_pings.lng              IS 'Longitud WGS84';
COMMENT ON COLUMN location_pings.speed            IS 'Velocidad en km/h';
COMMENT ON COLUMN location_pings.heading          IS 'Dirección en grados (0-359, 0=Norte)';
COMMENT ON COLUMN location_pings.accuracy         IS 'Precisión GPS en metros';
COMMENT ON COLUMN location_pings.trip_instance_id IS 'Trip en curso (null si conductor en espera)';
COMMENT ON COLUMN location_pings.ts               IS 'Timestamp del dispositivo GPS';

-- Convertir a hypertable particionada por ts (chunks de 1 día)
SELECT create_hypertable('location_pings', 'ts',
    chunk_time_interval => INTERVAL '1 day'
);

-- Política de compresión: comprimir chunks > 7 días
ALTER TABLE location_pings SET (
    timescaledb.compress,
    timescaledb.compress_segmentby = 'driver_id',
    timescaledb.compress_orderby = 'ts DESC'
);
SELECT add_compression_policy('location_pings', INTERVAL '7 days');

-- Política de retención: eliminar datos > 90 días (detalle raw)
SELECT add_retention_policy('location_pings', INTERVAL '90 days');

-- ============================================================
-- Vista continua: agregado horario para retención a largo plazo.
-- Retiene 2 años de datos agregados por conductor y hora.
-- ============================================================
CREATE MATERIALIZED VIEW location_hourly
WITH (timescaledb.continuous) AS
SELECT
    driver_id,
    time_bucket('1 hour', ts)   AS bucket,
    AVG(lat)                    AS avg_lat,
    AVG(lng)                    AS avg_lng,
    AVG(speed)                  AS avg_speed,
    COUNT(*)                    AS ping_count,
    MAX(accuracy)               AS max_accuracy
FROM location_pings
GROUP BY driver_id, time_bucket('1 hour', ts)
WITH NO DATA;

SELECT add_continuous_aggregate_policy('location_hourly',
    start_offset  => INTERVAL '2 hours',
    end_offset    => INTERVAL '1 hour',
    schedule_interval => INTERVAL '1 hour'
);

-- Retención de 2 años para el agregado horario
SELECT add_retention_policy('location_hourly', INTERVAL '730 days');

COMMENT ON MATERIALIZED VIEW location_hourly IS 'Agregado horario de posiciones — retención 2 años';

-- ============================================================
-- Tabla: driver_status_log
-- Log de cambios de estado operativo del conductor.
-- Hypertable particionada por ts.
-- ============================================================
CREATE TABLE driver_status_log (
    id          BIGSERIAL,
    driver_id   UUID        NOT NULL,
    from_status VARCHAR(20),
    to_status   VARCHAR(20) NOT NULL,
    reason      VARCHAR(50),
    ts          TIMESTAMPTZ NOT NULL,
    PRIMARY KEY (id, ts)
);

COMMENT ON TABLE  driver_status_log IS 'Log de transiciones de estado operativo del conductor — hypertable';
COMMENT ON COLUMN driver_status_log.id          IS 'PK BIGSERIAL (partitioned con ts)';
COMMENT ON COLUMN driver_status_log.driver_id   IS 'user_id del conductor (auth-service)';
COMMENT ON COLUMN driver_status_log.from_status IS 'Estado anterior (null para primera conexión)';
COMMENT ON COLUMN driver_status_log.to_status   IS 'Estado nuevo: OFFLINE, ONLINE, ON_TRIP, ON_BREAK';
COMMENT ON COLUMN driver_status_log.reason      IS 'Motivo: APP_OPEN, TRIP_ASSIGNED, MANUAL, TIMEOUT, etc.';
COMMENT ON COLUMN driver_status_log.ts          IS 'Timestamp del cambio de estado';

SELECT create_hypertable('driver_status_log', 'ts',
    chunk_time_interval => INTERVAL '7 days'
);

-- ============================================================
-- Tabla: geofence_events
-- Eventos de entrada/salida de geovallas (paradas de ruta).
-- Hypertable particionada por ts.
-- ============================================================
CREATE TABLE geofence_events (
    id               BIGSERIAL,
    driver_id        UUID               NOT NULL,
    trip_instance_id UUID,
    stop_id          UUID,
    event_type       geofence_event_type NOT NULL,
    ts               TIMESTAMPTZ         NOT NULL,
    PRIMARY KEY (id, ts)
);

COMMENT ON TABLE  geofence_events IS 'Eventos de entrada/salida en geovallas de paradas — hypertable';
COMMENT ON COLUMN geofence_events.id               IS 'PK BIGSERIAL (partitioned con ts)';
COMMENT ON COLUMN geofence_events.driver_id        IS 'user_id del conductor (auth-service)';
COMMENT ON COLUMN geofence_events.trip_instance_id IS 'Trip en curso (booking-service)';
COMMENT ON COLUMN geofence_events.stop_id          IS 'Parada cuya geovalla se cruzó (catalog-service)';
COMMENT ON COLUMN geofence_events.event_type       IS 'Tipo: ENTERED o EXITED';
COMMENT ON COLUMN geofence_events.ts               IS 'Timestamp del evento';

SELECT create_hypertable('geofence_events', 'ts',
    chunk_time_interval => INTERVAL '7 days'
);

-- ============================================================
-- ÍNDICES
-- ============================================================

-- location_pings: consulta por conductor + rango temporal
CREATE INDEX idx_lp_driver_ts ON location_pings (driver_id, ts DESC);
COMMENT ON INDEX idx_lp_driver_ts IS 'Posiciones recientes de un conductor';

CREATE INDEX idx_lp_trip ON location_pings (trip_instance_id, ts ASC)
    WHERE trip_instance_id IS NOT NULL;
COMMENT ON INDEX idx_lp_trip IS 'Traza GPS de un viaje específico';

-- driver_status_log
CREATE INDEX idx_dsl_driver_ts ON driver_status_log (driver_id, ts DESC);
COMMENT ON INDEX idx_dsl_driver_ts IS 'Historial de estados de un conductor';

-- geofence_events
CREATE INDEX idx_gfe_driver_ts ON geofence_events (driver_id, ts DESC);
COMMENT ON INDEX idx_gfe_driver_ts IS 'Eventos de geovalla por conductor';

CREATE INDEX idx_gfe_trip ON geofence_events (trip_instance_id, ts ASC)
    WHERE trip_instance_id IS NOT NULL;
COMMENT ON INDEX idx_gfe_trip IS 'Eventos de geovalla de un viaje';

CREATE INDEX idx_gfe_stop ON geofence_events (stop_id, ts DESC)
    WHERE stop_id IS NOT NULL;
COMMENT ON INDEX idx_gfe_stop IS 'Eventos por parada (ETA histórico)';
