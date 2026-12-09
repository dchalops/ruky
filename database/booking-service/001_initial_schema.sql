-- ============================================================
-- RUKY — booking-service — Migración inicial V001
-- Base de datos: booking_db  |  PostgreSQL 16 + PostGIS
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
CREATE TYPE trip_status AS ENUM (
    'SCHEDULED','OPEN','LOCKED','IN_PROGRESS','COMPLETED','CANCELLED'
);
CREATE TYPE booking_status AS ENUM (
    'PENDING_PAYMENT','PAID','ASSIGNED','DRIVER_ON_WAY','DRIVER_ARRIVED',
    'ON_BOARD','COMPLETED','CANCELLED_CLIENT','CANCELLED_SYSTEM','NO_SHOW','REFUNDED'
);
CREATE TYPE outbox_status AS ENUM ('PENDING','PROCESSING','PROCESSED','DEAD_LETTER');

-- ============================================================
-- Tabla: trip_instances
-- Instancia concreta de un viaje programado en una fecha dada.
-- Se crea automáticamente cuando el primer pasajero reserva.
-- ============================================================
CREATE TABLE trip_instances (
    id               UUID         PRIMARY KEY DEFAULT gen_random_uuid(),
    route_id         UUID         NOT NULL,
    schedule_id      UUID         NOT NULL,
    vehicle_id       UUID,
    driver_id        UUID,
    departure_date   DATE         NOT NULL,
    departure_time   TIME         NOT NULL,
    status           trip_status  NOT NULL DEFAULT 'SCHEDULED',
    passengers_count SMALLINT     NOT NULL DEFAULT 0,
    capacity         SMALLINT     NOT NULL DEFAULT 4,
    locked_at        TIMESTAMPTZ,
    started_at       TIMESTAMPTZ,
    completed_at     TIMESTAMPTZ,
    cancelled_at     TIMESTAMPTZ,
    cancel_reason    VARCHAR(300),
    created_at       TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
    updated_at       TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
    UNIQUE (schedule_id, departure_date) DEFERRABLE INITIALLY DEFERRED
);

COMMENT ON TABLE  trip_instances IS 'Instancia concreta de un viaje programado en una fecha; agrupa bookings';
COMMENT ON COLUMN trip_instances.id               IS 'PK UUID v4';
COMMENT ON COLUMN trip_instances.route_id         IS 'Referencia a ruta en catalog-service';
COMMENT ON COLUMN trip_instances.schedule_id      IS 'Referencia a horario en catalog-service';
COMMENT ON COLUMN trip_instances.vehicle_id       IS 'Referencia al vehículo asignado (catalog-service)';
COMMENT ON COLUMN trip_instances.driver_id        IS 'user_id del conductor asignado (auth-service)';
COMMENT ON COLUMN trip_instances.departure_date   IS 'Fecha del viaje';
COMMENT ON COLUMN trip_instances.departure_time   IS 'Hora de salida planificada';
COMMENT ON COLUMN trip_instances.status           IS 'Estado: SCHEDULED → OPEN → LOCKED → IN_PROGRESS → COMPLETED|CANCELLED';
COMMENT ON COLUMN trip_instances.passengers_count IS 'Asientos ocupados (desnormalizado, protegido por lock)';
COMMENT ON COLUMN trip_instances.capacity         IS 'Capacidad total del vehículo (default 4)';
COMMENT ON COLUMN trip_instances.locked_at        IS 'Timestamp cuando se cerró la venta de asientos';
COMMENT ON COLUMN trip_instances.started_at       IS 'Timestamp de inicio real del viaje';
COMMENT ON COLUMN trip_instances.completed_at     IS 'Timestamp de finalización del viaje';
COMMENT ON COLUMN trip_instances.cancelled_at     IS 'Timestamp de cancelación';
COMMENT ON COLUMN trip_instances.cancel_reason    IS 'Motivo de cancelación';
COMMENT ON COLUMN trip_instances.created_at       IS 'Fecha de creación del registro';
COMMENT ON COLUMN trip_instances.updated_at       IS 'Última modificación (trigger automático)';

CREATE TRIGGER trg_trip_instances_updated_at
    BEFORE UPDATE ON trip_instances
    FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- ============================================================
-- Tabla: bookings
-- Reserva individual de un pasajero en un trip_instance.
-- ============================================================
CREATE TABLE bookings (
    id                UUID            PRIMARY KEY DEFAULT gen_random_uuid(),
    trip_instance_id  UUID            NOT NULL REFERENCES trip_instances(id),
    user_id           UUID            NOT NULL,
    seats             SMALLINT        NOT NULL CHECK (seats BETWEEN 1 AND 4),
    pickup_stop_id    UUID            NOT NULL,
    dropoff_stop_id   UUID            NOT NULL,
    status            booking_status  NOT NULL DEFAULT 'PENDING_PAYMENT',
    locked_fare       NUMERIC(14,4)   NOT NULL,
    final_fare        NUMERIC(14,4),
    currency          VARCHAR(3)      NOT NULL DEFAULT 'USD',
    payment_id        UUID,
    passenger_notes   VARCHAR(500),
    idempotency_key   VARCHAR(100)    UNIQUE,
    created_at        TIMESTAMPTZ     NOT NULL DEFAULT NOW(),
    updated_at        TIMESTAMPTZ     NOT NULL DEFAULT NOW(),
    deleted_at        TIMESTAMPTZ
);

COMMENT ON TABLE  bookings IS 'Reserva individual de un pasajero en un viaje compartido';
COMMENT ON COLUMN bookings.id               IS 'PK UUID v4';
COMMENT ON COLUMN bookings.trip_instance_id IS 'FK → trip_instances.id';
COMMENT ON COLUMN bookings.user_id          IS 'user_id del pasajero (auth-service)';
COMMENT ON COLUMN bookings.seats            IS 'Número de asientos reservados (1-4)';
COMMENT ON COLUMN bookings.pickup_stop_id   IS 'Referencia a parada de recogida (catalog-service)';
COMMENT ON COLUMN bookings.dropoff_stop_id  IS 'Referencia a parada de destino (catalog-service)';
COMMENT ON COLUMN bookings.status           IS 'Estado de la reserva según máquina de estados';
COMMENT ON COLUMN bookings.locked_fare      IS 'Tarifa cotizada al momento de reservar (USD)';
COMMENT ON COLUMN bookings.final_fare       IS 'Tarifa final cobrada (puede diferir si hubo ajuste)';
COMMENT ON COLUMN bookings.currency         IS 'Moneda ISO 4217 (USD)';
COMMENT ON COLUMN bookings.payment_id       IS 'Referencia al pago en payment-service';
COMMENT ON COLUMN bookings.passenger_notes  IS 'Notas del pasajero para el conductor';
COMMENT ON COLUMN bookings.idempotency_key  IS 'Clave de idempotencia (UUID v4 del cliente)';
COMMENT ON COLUMN bookings.created_at       IS 'Fecha de creación de la reserva';
COMMENT ON COLUMN bookings.updated_at       IS 'Última modificación (trigger automático)';
COMMENT ON COLUMN bookings.deleted_at       IS 'Soft delete';

CREATE TRIGGER trg_bookings_updated_at
    BEFORE UPDATE ON bookings
    FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- ============================================================
-- Tabla: booking_state_log
-- Registro de auditoría de cada transición de estado del booking.
-- ============================================================
CREATE TABLE booking_state_log (
    id           UUID         PRIMARY KEY DEFAULT gen_random_uuid(),
    booking_id   UUID         NOT NULL REFERENCES bookings(id) ON DELETE CASCADE,
    from_status  VARCHAR(30),
    to_status    VARCHAR(30)  NOT NULL,
    triggered_by VARCHAR(50)  NOT NULL,
    actor_id     UUID,
    metadata     JSONB,
    created_at   TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);

COMMENT ON TABLE  booking_state_log IS 'Auditoría de transiciones de estado de cada booking';
COMMENT ON COLUMN booking_state_log.id           IS 'PK UUID v4';
COMMENT ON COLUMN booking_state_log.booking_id   IS 'FK → bookings.id';
COMMENT ON COLUMN booking_state_log.from_status  IS 'Estado origen (null para creación)';
COMMENT ON COLUMN booking_state_log.to_status    IS 'Estado destino';
COMMENT ON COLUMN booking_state_log.triggered_by IS 'Origen de la transición: USER, SYSTEM, ADMIN, DRIVER';
COMMENT ON COLUMN booking_state_log.actor_id     IS 'user_id del actor que provocó el cambio';
COMMENT ON COLUMN booking_state_log.metadata     IS 'Datos adicionales de contexto (JSONB)';
COMMENT ON COLUMN booking_state_log.created_at   IS 'Timestamp de la transición';

-- ============================================================
-- Tabla: cancellations
-- Detalle de cancelación de una reserva.
-- ============================================================
CREATE TABLE cancellations (
    id              UUID          PRIMARY KEY DEFAULT gen_random_uuid(),
    booking_id      UUID          UNIQUE NOT NULL REFERENCES bookings(id),
    cancelled_by    VARCHAR(10)   NOT NULL,
    reason          TEXT,
    policy_applied  VARCHAR(50),
    refund_amount   NUMERIC(14,4) NOT NULL DEFAULT 0,
    fee_charged     NUMERIC(14,4) NOT NULL DEFAULT 0,
    created_at      TIMESTAMPTZ   NOT NULL DEFAULT NOW()
);

COMMENT ON TABLE  cancellations IS 'Detalle de cada cancelación de booking (1:1 con bookings cancelados)';
COMMENT ON COLUMN cancellations.id             IS 'PK UUID v4';
COMMENT ON COLUMN cancellations.booking_id     IS 'FK → bookings.id (UNIQUE)';
COMMENT ON COLUMN cancellations.cancelled_by   IS 'Quién canceló: CLIENT, DRIVER, SYSTEM, ADMIN';
COMMENT ON COLUMN cancellations.reason         IS 'Motivo de cancelación (texto libre)';
COMMENT ON COLUMN cancellations.policy_applied IS 'Política de cancelación aplicada (ej: FREE_60MIN, FEE_25PCT)';
COMMENT ON COLUMN cancellations.refund_amount  IS 'Monto reembolsado al cliente (USD)';
COMMENT ON COLUMN cancellations.fee_charged    IS 'Tarifa de cancelación cobrada (USD)';
COMMENT ON COLUMN cancellations.created_at     IS 'Fecha de la cancelación';

-- ============================================================
-- Tabla: idempotency_keys
-- Cache de idempotencia para endpoints POST críticos.
-- ============================================================
CREATE TABLE idempotency_keys (
    key             VARCHAR(100) PRIMARY KEY,
    user_id         UUID         NOT NULL,
    response_status SMALLINT     NOT NULL,
    response_body   JSONB        NOT NULL,
    created_at      TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
    expires_at      TIMESTAMPTZ  NOT NULL
);

COMMENT ON TABLE  idempotency_keys IS 'Cache de respuestas para garantizar idempotencia en POST críticos';
COMMENT ON COLUMN idempotency_keys.key             IS 'Idempotency-Key enviado por el cliente (UUID v4)';
COMMENT ON COLUMN idempotency_keys.user_id         IS 'user_id del solicitante';
COMMENT ON COLUMN idempotency_keys.response_status IS 'HTTP status code de la respuesta original';
COMMENT ON COLUMN idempotency_keys.response_body   IS 'Body de la respuesta original (JSONB)';
COMMENT ON COLUMN idempotency_keys.created_at      IS 'Fecha de creación';
COMMENT ON COLUMN idempotency_keys.expires_at      IS 'Expiración de la clave (24h)';

-- ============================================================
-- Tabla: outbox_events
-- Patrón Outbox para publicación confiable de eventos a RabbitMQ.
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

COMMENT ON TABLE  outbox_events IS 'Outbox transaccional — garantiza entrega at-least-once a RabbitMQ';
COMMENT ON COLUMN outbox_events.id             IS 'PK BIGSERIAL (orden secuencial para procesamiento)';
COMMENT ON COLUMN outbox_events.aggregate_type IS 'Tipo de agregado: BOOKING, TRIP_INSTANCE';
COMMENT ON COLUMN outbox_events.aggregate_id   IS 'ID del agregado fuente del evento';
COMMENT ON COLUMN outbox_events.event_type     IS 'Tipo de evento: booking.created, trip.completed, etc.';
COMMENT ON COLUMN outbox_events.payload        IS 'Payload del evento (JSONB)';
COMMENT ON COLUMN outbox_events.status         IS 'Estado: PENDING → PROCESSING → PROCESSED | DEAD_LETTER';
COMMENT ON COLUMN outbox_events.attempts       IS 'Número de intentos de publicación';
COMMENT ON COLUMN outbox_events.last_error     IS 'Último error de publicación';
COMMENT ON COLUMN outbox_events.created_at     IS 'Fecha de creación (orden de procesamiento)';
COMMENT ON COLUMN outbox_events.processed_at   IS 'Fecha de publicación exitosa';

-- ============================================================
-- ÍNDICES
-- ============================================================

-- trip_instances
CREATE INDEX idx_ti_route_date_status ON trip_instances (route_id, departure_date, status);
COMMENT ON INDEX idx_ti_route_date_status IS 'Buscar trips por ruta, fecha y estado (query principal del cliente)';

CREATE INDEX idx_ti_driver_id ON trip_instances (driver_id) WHERE driver_id IS NOT NULL;
COMMENT ON INDEX idx_ti_driver_id IS 'Trips asignados a un conductor';

CREATE INDEX idx_ti_vehicle_id ON trip_instances (vehicle_id) WHERE vehicle_id IS NOT NULL;
COMMENT ON INDEX idx_ti_vehicle_id IS 'Trips asignados a un vehículo';

-- bookings
CREATE INDEX idx_bk_trip_status ON bookings (trip_instance_id, status);
COMMENT ON INDEX idx_bk_trip_status IS 'Bookings por trip y estado (calcular ocupación)';

CREATE INDEX idx_bk_user_created ON bookings (user_id, created_at DESC);
COMMENT ON INDEX idx_bk_user_created IS 'Historial de reservas del usuario (más recientes primero)';

CREATE INDEX idx_bk_payment_id ON bookings (payment_id) WHERE payment_id IS NOT NULL;
COMMENT ON INDEX idx_bk_payment_id IS 'Lookup de booking por ID de pago';

-- booking_state_log
CREATE INDEX idx_bsl_booking_id ON booking_state_log (booking_id, created_at);
COMMENT ON INDEX idx_bsl_booking_id IS 'Historial de estados de un booking (cronológico)';

-- cancellations
CREATE INDEX idx_canc_booking_id ON cancellations (booking_id);
COMMENT ON INDEX idx_canc_booking_id IS 'B-tree FK booking_id (UNIQUE ya cubre, pero explícito)';

-- idempotency_keys
CREATE INDEX idx_ik_expires ON idempotency_keys (expires_at);
COMMENT ON INDEX idx_ik_expires IS 'Limpieza periódica de claves expiradas';

-- outbox_events
CREATE INDEX idx_ob_pending ON outbox_events (status, created_at)
    WHERE status IN ('PENDING','PROCESSING');
COMMENT ON INDEX idx_ob_pending IS 'Worker de outbox: eventos pendientes en orden cronológico';
