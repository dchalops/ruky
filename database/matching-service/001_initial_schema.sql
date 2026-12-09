-- ============================================================
-- RUKY — matching-service — Migración inicial V001
-- Base de datos: matching_db  |  PostgreSQL 16
-- ============================================================

SET client_encoding = 'UTF8';

CREATE EXTENSION IF NOT EXISTS "uuid-ossp";
CREATE EXTENSION IF NOT EXISTS "pgcrypto";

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
CREATE TYPE assignment_outcome AS ENUM ('SUCCESS','CAPACITY_FULL','NO_VEHICLE','LOCK_TIMEOUT','ERROR');
CREATE TYPE audit_action       AS ENUM ('ASSIGNED','REASSIGNED','UNASSIGNED');
CREATE TYPE outbox_status      AS ENUM ('PENDING','PROCESSING','PROCESSED','DEAD_LETTER');

-- ============================================================
-- Tabla: assignments
-- Asignación de un booking a un trip_instance (asiento confirmado).
-- ============================================================
CREATE TABLE assignments (
    id                UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
    booking_id        UUID        UNIQUE NOT NULL,
    trip_instance_id  UUID        NOT NULL,
    vehicle_id        UUID,
    driver_id         UUID,
    sequence_in_trip  SMALLINT    NOT NULL,
    assigned_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    reassigned_at     TIMESTAMPTZ,
    reassigned_by     UUID,
    created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at        TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

COMMENT ON TABLE  assignments IS 'Asignación de booking a trip_instance — un asiento confirmado';
COMMENT ON COLUMN assignments.id               IS 'PK UUID v4';
COMMENT ON COLUMN assignments.booking_id       IS 'Referencia al booking (booking-service) — UNIQUE';
COMMENT ON COLUMN assignments.trip_instance_id IS 'Referencia al trip_instance (booking-service)';
COMMENT ON COLUMN assignments.vehicle_id       IS 'Referencia al vehículo (catalog-service)';
COMMENT ON COLUMN assignments.driver_id        IS 'user_id del conductor (auth-service)';
COMMENT ON COLUMN assignments.sequence_in_trip IS 'Orden secuencial del pasajero en el trip';
COMMENT ON COLUMN assignments.assigned_at      IS 'Timestamp de la asignación original';
COMMENT ON COLUMN assignments.reassigned_at    IS 'Timestamp de reasignación (si aplica)';
COMMENT ON COLUMN assignments.reassigned_by    IS 'user_id del admin que reasignó';
COMMENT ON COLUMN assignments.created_at       IS 'Fecha de creación del registro';
COMMENT ON COLUMN assignments.updated_at       IS 'Última modificación (trigger automático)';

CREATE TRIGGER trg_assignments_updated_at
    BEFORE UPDATE ON assignments
    FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- ============================================================
-- Tabla: assignment_attempts
-- Registro de cada intento de asignación (exitoso o fallido).
-- ============================================================
CREATE TABLE assignment_attempts (
    id               UUID               PRIMARY KEY DEFAULT gen_random_uuid(),
    booking_id       UUID               NOT NULL,
    trip_instance_id UUID,
    outcome          assignment_outcome NOT NULL,
    error_detail     TEXT,
    duration_ms      INT,
    created_at       TIMESTAMPTZ        NOT NULL DEFAULT NOW()
);

COMMENT ON TABLE  assignment_attempts IS 'Log de cada intento de asignación — diagnóstico y métricas';
COMMENT ON COLUMN assignment_attempts.id               IS 'PK UUID v4';
COMMENT ON COLUMN assignment_attempts.booking_id       IS 'Referencia al booking (booking-service)';
COMMENT ON COLUMN assignment_attempts.trip_instance_id IS 'Referencia al trip intentado';
COMMENT ON COLUMN assignment_attempts.outcome          IS 'Resultado: SUCCESS, CAPACITY_FULL, NO_VEHICLE, LOCK_TIMEOUT, ERROR';
COMMENT ON COLUMN assignment_attempts.error_detail     IS 'Detalle del error (si aplica)';
COMMENT ON COLUMN assignment_attempts.duration_ms      IS 'Duración del intento en milisegundos';
COMMENT ON COLUMN assignment_attempts.created_at       IS 'Timestamp del intento';

-- ============================================================
-- Tabla: matching_audit_log
-- Auditoría de acciones de matching (asignación / reasignación).
-- ============================================================
CREATE TABLE matching_audit_log (
    id         UUID         PRIMARY KEY DEFAULT gen_random_uuid(),
    booking_id UUID         NOT NULL,
    action     audit_action NOT NULL,
    from_trip  UUID,
    to_trip    UUID,
    actor_id   UUID         NOT NULL,
    reason     TEXT,
    created_at TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);

COMMENT ON TABLE  matching_audit_log IS 'Auditoría de acciones de matching: asignación, reasignación, liberación';
COMMENT ON COLUMN matching_audit_log.id         IS 'PK UUID v4';
COMMENT ON COLUMN matching_audit_log.booking_id IS 'Referencia al booking afectado';
COMMENT ON COLUMN matching_audit_log.action     IS 'Acción: ASSIGNED, REASSIGNED, UNASSIGNED';
COMMENT ON COLUMN matching_audit_log.from_trip  IS 'Trip de origen (null en primera asignación)';
COMMENT ON COLUMN matching_audit_log.to_trip    IS 'Trip de destino (null en liberación)';
COMMENT ON COLUMN matching_audit_log.actor_id   IS 'user_id del actor (sistema o admin)';
COMMENT ON COLUMN matching_audit_log.reason     IS 'Motivo de la acción';
COMMENT ON COLUMN matching_audit_log.created_at IS 'Timestamp de la acción';

-- ============================================================
-- Tabla: outbox_events
-- Patrón Outbox para publicación confiable de eventos.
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
COMMENT ON COLUMN outbox_events.aggregate_type IS 'Tipo: ASSIGNMENT';
COMMENT ON COLUMN outbox_events.aggregate_id   IS 'ID del agregado fuente';
COMMENT ON COLUMN outbox_events.event_type     IS 'Tipo de evento: matching.assigned, matching.released, etc.';
COMMENT ON COLUMN outbox_events.payload        IS 'Payload del evento (JSONB)';
COMMENT ON COLUMN outbox_events.status         IS 'Estado de procesamiento';
COMMENT ON COLUMN outbox_events.attempts       IS 'Intentos de publicación';
COMMENT ON COLUMN outbox_events.last_error     IS 'Último error';
COMMENT ON COLUMN outbox_events.created_at     IS 'Fecha de creación';
COMMENT ON COLUMN outbox_events.processed_at   IS 'Fecha de publicación exitosa';

-- ============================================================
-- ÍNDICES
-- ============================================================

-- assignments
CREATE INDEX idx_asg_trip_instance ON assignments (trip_instance_id);
COMMENT ON INDEX idx_asg_trip_instance IS 'Asignaciones de un trip — calcular ocupación';

CREATE INDEX idx_asg_driver_id ON assignments (driver_id) WHERE driver_id IS NOT NULL;
COMMENT ON INDEX idx_asg_driver_id IS 'Asignaciones de un conductor';

CREATE INDEX idx_asg_vehicle_id ON assignments (vehicle_id) WHERE vehicle_id IS NOT NULL;
COMMENT ON INDEX idx_asg_vehicle_id IS 'Asignaciones por vehículo';

-- assignment_attempts
CREATE INDEX idx_aa_booking_id ON assignment_attempts (booking_id);
COMMENT ON INDEX idx_aa_booking_id IS 'Intentos de asignación por booking';

CREATE INDEX idx_aa_outcome ON assignment_attempts (outcome, created_at DESC);
COMMENT ON INDEX idx_aa_outcome IS 'Análisis de fallos de asignación';

-- matching_audit_log
CREATE INDEX idx_mal_booking_id ON matching_audit_log (booking_id);
COMMENT ON INDEX idx_mal_booking_id IS 'Auditoría por booking';

CREATE INDEX idx_mal_actor ON matching_audit_log (actor_id, created_at DESC);
COMMENT ON INDEX idx_mal_actor IS 'Auditoría por actor (admin)';

-- outbox_events
CREATE INDEX idx_ob_pending ON outbox_events (status, created_at)
    WHERE status IN ('PENDING','PROCESSING');
COMMENT ON INDEX idx_ob_pending IS 'Worker outbox: eventos pendientes';
