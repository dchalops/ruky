-- ============================================================
-- RUKY — dispatch-service — Migración inicial V001
-- Base de datos: dispatch_db  |  PostgreSQL 16 + PostGIS
-- Fase 2 — Taxi privado on-demand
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
CREATE TYPE dispatch_request_status AS ENUM (
    'SEARCHING','ASSIGNED','DRIVER_ARRIVED','ON_TRIP','COMPLETED','CANCELLED'
);
CREATE TYPE dispatch_offer_status AS ENUM ('PENDING','ACCEPTED','REJECTED','EXPIRED');
CREATE TYPE outbox_status         AS ENUM ('PENDING','PROCESSING','PROCESSED','DEAD_LETTER');

-- ============================================================
-- Tabla: dispatch_quotes
-- Cotización previa al dispatch: ETA, distancia, tarifa cerrada.
-- ============================================================
CREATE TABLE dispatch_quotes (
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

COMMENT ON TABLE  dispatch_quotes IS 'Cotización de viaje on-demand antes de confirmar';
COMMENT ON COLUMN dispatch_quotes.id                    IS 'PK UUID v4';
COMMENT ON COLUMN dispatch_quotes.user_id               IS 'user_id del cliente (auth-service)';
COMMENT ON COLUMN dispatch_quotes.category_id           IS 'Categoría de servicio (catalog-service)';
COMMENT ON COLUMN dispatch_quotes.origin                IS 'Punto de origen (SRID 4326)';
COMMENT ON COLUMN dispatch_quotes.destination           IS 'Punto de destino (SRID 4326)';
COMMENT ON COLUMN dispatch_quotes.pickup_eta_seconds    IS 'ETA del conductor más cercano al origen (segundos)';
COMMENT ON COLUMN dispatch_quotes.trip_duration_seconds IS 'Duración estimada del viaje (segundos)';
COMMENT ON COLUMN dispatch_quotes.trip_distance_km      IS 'Distancia estimada del viaje (km)';
COMMENT ON COLUMN dispatch_quotes.fare                  IS 'Tarifa cerrada (upfront) en USD';
COMMENT ON COLUMN dispatch_quotes.currency              IS 'Moneda ISO 4217';
COMMENT ON COLUMN dispatch_quotes.surge_multiplier      IS 'Multiplicador de alta demanda aplicado';
COMMENT ON COLUMN dispatch_quotes.breakdown             IS 'Desglose: {base, per_km, per_min, surge, total}';
COMMENT ON COLUMN dispatch_quotes.expires_at            IS 'Expiración de la cotización (5 min)';
COMMENT ON COLUMN dispatch_quotes.created_at            IS 'Fecha de generación';

-- ============================================================
-- Tabla: dispatch_requests
-- Solicitud de viaje on-demand confirmada por el cliente.
-- ============================================================
CREATE TABLE dispatch_requests (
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

COMMENT ON TABLE  dispatch_requests IS 'Solicitud de viaje on-demand confirmada por el cliente';
COMMENT ON COLUMN dispatch_requests.id                  IS 'PK UUID v4';
COMMENT ON COLUMN dispatch_requests.quote_id            IS 'FK → dispatch_quotes.id (UNIQUE)';
COMMENT ON COLUMN dispatch_requests.user_id             IS 'user_id del cliente (auth-service)';
COMMENT ON COLUMN dispatch_requests.status              IS 'Estado: SEARCHING → ASSIGNED → ON_TRIP → COMPLETED|CANCELLED';
COMMENT ON COLUMN dispatch_requests.payment_method_id   IS 'Método de pago seleccionado (user-service)';
COMMENT ON COLUMN dispatch_requests.assigned_driver_id  IS 'user_id del conductor asignado (auth-service)';
COMMENT ON COLUMN dispatch_requests.assigned_vehicle_id IS 'Vehículo asignado (catalog-service)';
COMMENT ON COLUMN dispatch_requests.polyline_actual     IS 'Ruta real recorrida (LineString SRID 4326)';
COMMENT ON COLUMN dispatch_requests.final_fare          IS 'Tarifa final cobrada (USD) — normalmente = quote.fare';
COMMENT ON COLUMN dispatch_requests.idempotency_key     IS 'Clave de idempotencia del cliente (UUID v4)';
COMMENT ON COLUMN dispatch_requests.created_at          IS 'Fecha de la solicitud';
COMMENT ON COLUMN dispatch_requests.updated_at          IS 'Última modificación (trigger automático)';

CREATE TRIGGER trg_dispatch_requests_updated_at
    BEFORE UPDATE ON dispatch_requests
    FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- ============================================================
-- Tabla: dispatch_offers
-- Ofertas enviadas a conductores candidatos.
-- ============================================================
CREATE TABLE dispatch_offers (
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

COMMENT ON TABLE  dispatch_offers IS 'Ofertas de viaje enviadas a conductores candidatos (max 3 por request)';
COMMENT ON COLUMN dispatch_offers.id               IS 'PK UUID v4';
COMMENT ON COLUMN dispatch_offers.request_id       IS 'FK → dispatch_requests.id';
COMMENT ON COLUMN dispatch_offers.driver_id        IS 'user_id del conductor candidato (auth-service)';
COMMENT ON COLUMN dispatch_offers.status           IS 'Estado: PENDING → ACCEPTED|REJECTED|EXPIRED';
COMMENT ON COLUMN dispatch_offers.score            IS 'Score multifactor calculado (cercanía+rating+rechazos+dirección)';
COMMENT ON COLUMN dispatch_offers.offered_at       IS 'Timestamp de envío de la oferta';
COMMENT ON COLUMN dispatch_offers.responded_at     IS 'Timestamp de respuesta del conductor';
COMMENT ON COLUMN dispatch_offers.rejection_reason IS 'Motivo de rechazo (si aplica)';
COMMENT ON COLUMN dispatch_offers.expires_at       IS 'Expiración de la oferta (15s después de offered_at)';

-- ============================================================
-- Tabla: dispatch_state_log
-- Auditoría de transiciones de estado del dispatch request.
-- ============================================================
CREATE TABLE dispatch_state_log (
    id           UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
    request_id   UUID        NOT NULL REFERENCES dispatch_requests(id) ON DELETE CASCADE,
    from_status  VARCHAR(30),
    to_status    VARCHAR(30) NOT NULL,
    triggered_by VARCHAR(50) NOT NULL,
    actor_id     UUID,
    metadata     JSONB,
    created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

COMMENT ON TABLE  dispatch_state_log IS 'Auditoría de transiciones de estado de dispatch requests';
COMMENT ON COLUMN dispatch_state_log.id           IS 'PK UUID v4';
COMMENT ON COLUMN dispatch_state_log.request_id   IS 'FK → dispatch_requests.id';
COMMENT ON COLUMN dispatch_state_log.from_status  IS 'Estado anterior (null para creación)';
COMMENT ON COLUMN dispatch_state_log.to_status    IS 'Estado nuevo';
COMMENT ON COLUMN dispatch_state_log.triggered_by IS 'Origen: CLIENT, DRIVER, SYSTEM, ADMIN';
COMMENT ON COLUMN dispatch_state_log.actor_id     IS 'user_id del actor';
COMMENT ON COLUMN dispatch_state_log.metadata     IS 'Datos adicionales (JSONB)';
COMMENT ON COLUMN dispatch_state_log.created_at   IS 'Timestamp de la transición';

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
COMMENT ON COLUMN outbox_events.aggregate_type IS 'Tipo: DISPATCH_REQUEST, DISPATCH_OFFER';
COMMENT ON COLUMN outbox_events.aggregate_id   IS 'ID del agregado fuente';
COMMENT ON COLUMN outbox_events.event_type     IS 'Tipo: dispatch.searching, dispatch.assigned, dispatch.completed, etc.';
COMMENT ON COLUMN outbox_events.payload        IS 'Payload del evento (JSONB)';
COMMENT ON COLUMN outbox_events.status         IS 'Estado de procesamiento';
COMMENT ON COLUMN outbox_events.attempts       IS 'Intentos de publicación';
COMMENT ON COLUMN outbox_events.last_error     IS 'Último error';
COMMENT ON COLUMN outbox_events.created_at     IS 'Fecha de creación';
COMMENT ON COLUMN outbox_events.processed_at   IS 'Fecha de publicación exitosa';

-- ============================================================
-- ÍNDICES
-- ============================================================

-- dispatch_quotes
CREATE INDEX idx_dq_user_id ON dispatch_quotes (user_id, created_at DESC);
COMMENT ON INDEX idx_dq_user_id IS 'Cotizaciones recientes de un usuario';

CREATE INDEX idx_dq_origin ON dispatch_quotes USING GIST (origin);
COMMENT ON INDEX idx_dq_origin IS 'GIST espacial — análisis de demanda por zona';

CREATE INDEX idx_dq_destination ON dispatch_quotes USING GIST (destination);
COMMENT ON INDEX idx_dq_destination IS 'GIST espacial — destinos frecuentes';

CREATE INDEX idx_dq_expires ON dispatch_quotes (expires_at);
COMMENT ON INDEX idx_dq_expires IS 'Limpieza de cotizaciones expiradas';

-- dispatch_requests
CREATE INDEX idx_dr_user_id ON dispatch_requests (user_id, created_at DESC);
COMMENT ON INDEX idx_dr_user_id IS 'Viajes on-demand de un usuario';

CREATE INDEX idx_dr_driver_id ON dispatch_requests (assigned_driver_id)
    WHERE assigned_driver_id IS NOT NULL;
COMMENT ON INDEX idx_dr_driver_id IS 'Viajes asignados a un conductor';

CREATE INDEX idx_dr_status ON dispatch_requests (status) WHERE status IN ('SEARCHING','ASSIGNED','ON_TRIP');
COMMENT ON INDEX idx_dr_status IS 'Requests activos — monitoreo en tiempo real';

-- dispatch_offers
CREATE INDEX idx_do_request_id ON dispatch_offers (request_id);
COMMENT ON INDEX idx_do_request_id IS 'B-tree FK request_id — ofertas por request';

CREATE INDEX idx_do_driver_id ON dispatch_offers (driver_id, offered_at DESC);
COMMENT ON INDEX idx_do_driver_id IS 'Ofertas recibidas por un conductor';

CREATE INDEX idx_do_pending ON dispatch_offers (status, expires_at)
    WHERE status = 'PENDING';
COMMENT ON INDEX idx_do_pending IS 'Ofertas pendientes de respuesta — timeout handler';

-- dispatch_state_log
CREATE INDEX idx_dsl_request_id ON dispatch_state_log (request_id, created_at);
COMMENT ON INDEX idx_dsl_request_id IS 'Historial de estados por request';

-- outbox_events
CREATE INDEX idx_ob_pending ON outbox_events (status, created_at)
    WHERE status IN ('PENDING','PROCESSING');
COMMENT ON INDEX idx_ob_pending IS 'Worker outbox: eventos pendientes';
