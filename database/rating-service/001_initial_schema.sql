-- ============================================================
-- RUKY — rating-service — Migración inicial V001
-- Base de datos: rating_db  |  PostgreSQL 16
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
CREATE TYPE rated_role     AS ENUM ('DRIVER','CLIENT');
CREATE TYPE report_category AS ENUM ('INAPPROPRIATE_BEHAVIOR','SAFETY','FRAUD','OTHER');
CREATE TYPE report_status  AS ENUM ('OPEN','REVIEWING','CLOSED');

-- ============================================================
-- Tabla: ratings
-- Calificación bidireccional: cliente↔conductor.
-- Una calificación por booking por dirección (from→to).
-- ============================================================
CREATE TABLE ratings (
    id           UUID          PRIMARY KEY DEFAULT gen_random_uuid(),
    booking_id   UUID          NOT NULL,
    from_user_id UUID          NOT NULL,
    to_user_id   UUID          NOT NULL,
    role_rated   rated_role    NOT NULL,
    score        SMALLINT      NOT NULL CHECK (score BETWEEN 1 AND 5),
    comment      VARCHAR(1000),
    tip_amount   NUMERIC(14,4) NOT NULL DEFAULT 0,
    created_at   TIMESTAMPTZ   NOT NULL DEFAULT NOW()
);

-- Un solo rating por booking + dirección
CREATE UNIQUE INDEX idx_rat_booking_direction
    ON ratings (booking_id, from_user_id);

COMMENT ON TABLE  ratings IS 'Calificación bidireccional entre cliente y conductor';
COMMENT ON COLUMN ratings.id           IS 'PK UUID v4';
COMMENT ON COLUMN ratings.booking_id   IS 'Referencia al booking (booking-service)';
COMMENT ON COLUMN ratings.from_user_id IS 'user_id de quien califica (auth-service)';
COMMENT ON COLUMN ratings.to_user_id   IS 'user_id del calificado (auth-service)';
COMMENT ON COLUMN ratings.role_rated   IS 'Rol del calificado: DRIVER o CLIENT';
COMMENT ON COLUMN ratings.score        IS 'Puntuación de 1 a 5 estrellas';
COMMENT ON COLUMN ratings.comment      IS 'Comentario opcional del calificador';
COMMENT ON COLUMN ratings.tip_amount   IS 'Propina opcional en USD';
COMMENT ON COLUMN ratings.created_at   IS 'Fecha de la calificación';

-- ============================================================
-- Tabla: reports
-- Reportes de incidentes / comportamiento.
-- ============================================================
CREATE TABLE reports (
    id              UUID            PRIMARY KEY DEFAULT gen_random_uuid(),
    from_user_id    UUID            NOT NULL,
    reported_user_id UUID           NOT NULL,
    booking_id      UUID,
    category        report_category NOT NULL,
    description     TEXT            NOT NULL,
    status          report_status   NOT NULL DEFAULT 'OPEN',
    resolution      TEXT,
    assigned_to     UUID,
    created_at      TIMESTAMPTZ     NOT NULL DEFAULT NOW(),
    updated_at      TIMESTAMPTZ     NOT NULL DEFAULT NOW()
);

COMMENT ON TABLE  reports IS 'Reportes de incidentes y comportamiento inadecuado';
COMMENT ON COLUMN reports.id               IS 'PK UUID v4';
COMMENT ON COLUMN reports.from_user_id     IS 'user_id del reportante (auth-service)';
COMMENT ON COLUMN reports.reported_user_id IS 'user_id del reportado (auth-service)';
COMMENT ON COLUMN reports.booking_id       IS 'Booking relacionado (booking-service) — nullable';
COMMENT ON COLUMN reports.category         IS 'Categoría: INAPPROPRIATE_BEHAVIOR, SAFETY, FRAUD, OTHER';
COMMENT ON COLUMN reports.description      IS 'Descripción del incidente';
COMMENT ON COLUMN reports.status           IS 'Estado: OPEN → REVIEWING → CLOSED';
COMMENT ON COLUMN reports.resolution       IS 'Resolución del reporte (cuando se cierra)';
COMMENT ON COLUMN reports.assigned_to      IS 'user_id del agente de soporte asignado (auth-service)';
COMMENT ON COLUMN reports.created_at       IS 'Fecha del reporte';
COMMENT ON COLUMN reports.updated_at       IS 'Última modificación (trigger automático)';

CREATE TRIGGER trg_reports_updated_at
    BEFORE UPDATE ON reports
    FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- ============================================================
-- Tabla: user_blocks
-- Bloqueos entre usuarios (impide asignación futura).
-- ============================================================
CREATE TABLE user_blocks (
    id         UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
    blocker_id UUID        NOT NULL,
    blocked_id UUID        NOT NULL,
    reason     VARCHAR(100),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (blocker_id, blocked_id)
);

COMMENT ON TABLE  user_blocks IS 'Bloqueos entre usuarios — impide asignación mutua en futuros viajes';
COMMENT ON COLUMN user_blocks.id         IS 'PK UUID v4';
COMMENT ON COLUMN user_blocks.blocker_id IS 'user_id de quien bloquea (auth-service)';
COMMENT ON COLUMN user_blocks.blocked_id IS 'user_id del bloqueado (auth-service)';
COMMENT ON COLUMN user_blocks.reason     IS 'Motivo del bloqueo';
COMMENT ON COLUMN user_blocks.created_at IS 'Fecha del bloqueo';

-- ============================================================
-- ÍNDICES
-- ============================================================

-- ratings
CREATE INDEX idx_rat_to_user ON ratings (to_user_id, created_at DESC);
COMMENT ON INDEX idx_rat_to_user IS 'Calificaciones recibidas por un usuario (cálculo de promedio)';

CREATE INDEX idx_rat_from_user ON ratings (from_user_id, created_at DESC);
COMMENT ON INDEX idx_rat_from_user IS 'Calificaciones dadas por un usuario';

CREATE INDEX idx_rat_booking ON ratings (booking_id);
COMMENT ON INDEX idx_rat_booking IS 'Calificaciones de un booking';

-- reports
CREATE INDEX idx_rep_reported ON reports (reported_user_id, status);
COMMENT ON INDEX idx_rep_reported IS 'Reportes contra un usuario por estado';

CREATE INDEX idx_rep_status ON reports (status) WHERE status IN ('OPEN','REVIEWING');
COMMENT ON INDEX idx_rep_status IS 'Reportes abiertos (cola de trabajo de soporte)';

CREATE INDEX idx_rep_assigned ON reports (assigned_to) WHERE assigned_to IS NOT NULL;
COMMENT ON INDEX idx_rep_assigned IS 'Reportes asignados a un agente de soporte';

CREATE INDEX idx_rep_booking ON reports (booking_id) WHERE booking_id IS NOT NULL;
COMMENT ON INDEX idx_rep_booking IS 'Reportes por booking';

-- user_blocks
CREATE INDEX idx_ub_blocker ON user_blocks (blocker_id);
COMMENT ON INDEX idx_ub_blocker IS 'Usuarios bloqueados por un usuario';

CREATE INDEX idx_ub_blocked ON user_blocks (blocked_id);
COMMENT ON INDEX idx_ub_blocked IS 'Quién bloqueó a un usuario (para matching)';
