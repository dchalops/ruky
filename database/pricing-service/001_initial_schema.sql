-- ============================================================
-- RUKY — pricing-service — Migración inicial V001
-- Base de datos: pricing_db  |  PostgreSQL 16 + PostGIS
-- ============================================================

SET client_encoding = 'UTF8';

CREATE EXTENSION IF NOT EXISTS "uuid-ossp";
CREATE EXTENSION IF NOT EXISTS "pgcrypto";
CREATE EXTENSION IF NOT EXISTS "postgis";

-- ============================================================
-- Función reutilizable
-- ============================================================
CREATE OR REPLACE FUNCTION set_updated_at()
RETURNS TRIGGER AS $$
BEGIN
    NEW.updated_at = NOW();
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- ============================================================
-- Tipos enumerados
-- ============================================================
CREATE TYPE quote_type    AS ENUM ('SHARED','PRIVATE');
CREATE TYPE outbox_status AS ENUM ('PENDING','PROCESSING','PROCESSED','DEAD_LETTER');

-- ============================================================
-- Tabla: fare_quotes
-- Cotización de tarifa generada para un viaje.
-- ============================================================
CREATE TABLE fare_quotes (
    id                  UUID                 PRIMARY KEY DEFAULT gen_random_uuid(),
    quote_type          quote_type           NOT NULL,
    input_hash          VARCHAR(64)          NOT NULL,
    route_id            UUID,
    pickup_stop_id      UUID,
    dropoff_stop_id     UUID,
    origin_geo          GEOMETRY(Point,4326),
    destination_geo     GEOMETRY(Point,4326),
    seats               SMALLINT             NOT NULL DEFAULT 1,
    expected_passengers SMALLINT,
    fare_per_seat       NUMERIC(14,4)        NOT NULL,
    total_fare          NUMERIC(14,4)        NOT NULL,
    currency            VARCHAR(3)           NOT NULL DEFAULT 'USD',
    breakdown           JSONB                NOT NULL,
    expires_at          TIMESTAMPTZ          NOT NULL,
    created_at          TIMESTAMPTZ          NOT NULL DEFAULT NOW()
);

COMMENT ON TABLE  fare_quotes IS 'Cotización de tarifa calculada antes de confirmar booking';
COMMENT ON COLUMN fare_quotes.id                  IS 'PK UUID v4';
COMMENT ON COLUMN fare_quotes.quote_type          IS 'Tipo: SHARED (ruta compartida), PRIVATE (on-demand)';
COMMENT ON COLUMN fare_quotes.input_hash          IS 'SHA-256 de los parámetros de entrada (cache de cotización)';
COMMENT ON COLUMN fare_quotes.route_id            IS 'Referencia a ruta (catalog-service) — solo SHARED';
COMMENT ON COLUMN fare_quotes.pickup_stop_id      IS 'Referencia a parada de recogida (catalog-service) — solo SHARED';
COMMENT ON COLUMN fare_quotes.dropoff_stop_id     IS 'Referencia a parada de destino (catalog-service) — solo SHARED';
COMMENT ON COLUMN fare_quotes.origin_geo          IS 'Punto de origen libre (SRID 4326) — solo PRIVATE';
COMMENT ON COLUMN fare_quotes.destination_geo     IS 'Punto de destino libre (SRID 4326) — solo PRIVATE';
COMMENT ON COLUMN fare_quotes.seats               IS 'Número de asientos cotizados';
COMMENT ON COLUMN fare_quotes.expected_passengers IS 'Pasajeros esperados en el trip al momento de cotizar';
COMMENT ON COLUMN fare_quotes.fare_per_seat       IS 'Tarifa por asiento en USD';
COMMENT ON COLUMN fare_quotes.total_fare          IS 'Tarifa total en USD (fare_per_seat × seats)';
COMMENT ON COLUMN fare_quotes.currency            IS 'Moneda ISO 4217';
COMMENT ON COLUMN fare_quotes.breakdown           IS 'Desglose: {base, per_km, multiplier, surge, discount, etc.}';
COMMENT ON COLUMN fare_quotes.expires_at          IS 'Expiración de la cotización (5 min)';
COMMENT ON COLUMN fare_quotes.created_at          IS 'Fecha de generación de la cotización';

-- ============================================================
-- Tabla: fare_reconciliations
-- Reconciliación de tarifa al completar un trip compartido.
-- ============================================================
CREATE TABLE fare_reconciliations (
    id                UUID          PRIMARY KEY DEFAULT gen_random_uuid(),
    trip_instance_id  UUID          UNIQUE NOT NULL,
    original_fare     NUMERIC(14,4) NOT NULL,
    final_fare        NUMERIC(14,4) NOT NULL,
    delta             NUMERIC(14,4) NOT NULL,
    actual_passengers SMALLINT      NOT NULL,
    model_applied     VARCHAR(20)   NOT NULL,
    created_at        TIMESTAMPTZ   NOT NULL DEFAULT NOW()
);

COMMENT ON TABLE  fare_reconciliations IS 'Reconciliación post-viaje: compara tarifa cotizada vs real';
COMMENT ON COLUMN fare_reconciliations.id                IS 'PK UUID v4';
COMMENT ON COLUMN fare_reconciliations.trip_instance_id  IS 'Referencia al trip (booking-service) — UNIQUE';
COMMENT ON COLUMN fare_reconciliations.original_fare     IS 'Suma de tarifas cotizadas de todos los pasajeros';
COMMENT ON COLUMN fare_reconciliations.final_fare        IS 'Suma de tarifas finales cobradas';
COMMENT ON COLUMN fare_reconciliations.delta             IS 'Diferencia: final - original (positivo = plataforma perdió)';
COMMENT ON COLUMN fare_reconciliations.actual_passengers IS 'Pasajeros reales que completaron el viaje';
COMMENT ON COLUMN fare_reconciliations.model_applied     IS 'Modelo de pricing usado: OCCUPANCY, UPFRONT, ADJUSTED';
COMMENT ON COLUMN fare_reconciliations.created_at        IS 'Fecha de reconciliación';

-- ============================================================
-- Tabla: surge_cache_log
-- [ASUMIDO] Log de cálculos de surge pricing para auditoría.
-- ============================================================
CREATE TABLE surge_cache_log (
    id           UUID          PRIMARY KEY DEFAULT gen_random_uuid(),
    zone_id      UUID,
    multiplier   NUMERIC(5,4)  NOT NULL,
    demand_level VARCHAR(20),
    supply_level VARCHAR(20),
    computed_at  TIMESTAMPTZ   NOT NULL DEFAULT NOW()
);

COMMENT ON TABLE  surge_cache_log IS 'Log de cálculos de surge pricing — auditoría y análisis';
COMMENT ON COLUMN surge_cache_log.id           IS 'PK UUID v4';
COMMENT ON COLUMN surge_cache_log.zone_id      IS 'Referencia a surge_zone (catalog-service)';
COMMENT ON COLUMN surge_cache_log.multiplier   IS 'Multiplicador de surge calculado';
COMMENT ON COLUMN surge_cache_log.demand_level IS 'Nivel de demanda estimado: LOW, MEDIUM, HIGH, VERY_HIGH';
COMMENT ON COLUMN surge_cache_log.supply_level IS 'Nivel de oferta (conductores): LOW, MEDIUM, HIGH';
COMMENT ON COLUMN surge_cache_log.computed_at  IS 'Timestamp del cálculo';

-- ============================================================
-- Tabla: outbox_events
-- ============================================================
CREATE TABLE outbox_events (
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

COMMENT ON TABLE  outbox_events IS 'Outbox transaccional — entrega confiable de eventos a RabbitMQ';
COMMENT ON COLUMN outbox_events.id             IS 'PK BIGSERIAL secuencial';
COMMENT ON COLUMN outbox_events.aggregate_type IS 'Tipo: FARE_QUOTE, FARE_RECONCILIATION';
COMMENT ON COLUMN outbox_events.aggregate_id   IS 'ID del agregado fuente';
COMMENT ON COLUMN outbox_events.event_type     IS 'Tipo de evento: pricing.quoted, pricing.reconciled, etc.';
COMMENT ON COLUMN outbox_events.payload        IS 'Payload del evento (JSONB)';
COMMENT ON COLUMN outbox_events.status         IS 'Estado de procesamiento';
COMMENT ON COLUMN outbox_events.attempts       IS 'Intentos de publicación';
COMMENT ON COLUMN outbox_events.last_error     IS 'Último error';
COMMENT ON COLUMN outbox_events.created_at     IS 'Fecha de creación';
COMMENT ON COLUMN outbox_events.processed_at   IS 'Fecha de publicación exitosa';

-- ============================================================
-- ÍNDICES
-- ============================================================

-- fare_quotes
CREATE INDEX idx_fq_input_hash ON fare_quotes (input_hash, expires_at);
COMMENT ON INDEX idx_fq_input_hash IS 'Cache hit: misma combinación de parámetros dentro de vigencia';

CREATE INDEX idx_fq_route_id ON fare_quotes (route_id) WHERE route_id IS NOT NULL;
COMMENT ON INDEX idx_fq_route_id IS 'Cotizaciones por ruta (reportes)';

CREATE INDEX idx_fq_origin_geo ON fare_quotes USING GIST (origin_geo) WHERE origin_geo IS NOT NULL;
COMMENT ON INDEX idx_fq_origin_geo IS 'GIST espacial en origen (on-demand)';

CREATE INDEX idx_fq_dest_geo ON fare_quotes USING GIST (destination_geo) WHERE destination_geo IS NOT NULL;
COMMENT ON INDEX idx_fq_dest_geo IS 'GIST espacial en destino (on-demand)';

CREATE INDEX idx_fq_created ON fare_quotes (created_at DESC);
COMMENT ON INDEX idx_fq_created IS 'Cotizaciones recientes (limpieza periódica)';

-- fare_reconciliations
CREATE INDEX idx_fr_created ON fare_reconciliations (created_at DESC);
COMMENT ON INDEX idx_fr_created IS 'Reconciliaciones recientes (reportes)';

-- surge_cache_log
CREATE INDEX idx_scl_zone ON surge_cache_log (zone_id, computed_at DESC);
COMMENT ON INDEX idx_scl_zone IS 'Historial de surge por zona';

-- outbox_events
CREATE INDEX idx_ob_pending ON outbox_events (status, created_at)
    WHERE status IN ('PENDING','PROCESSING');
COMMENT ON INDEX idx_ob_pending IS 'Worker outbox: eventos pendientes';
