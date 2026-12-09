-- ============================================================
-- RUKY — notification-service — Migración inicial V001
-- Base de datos: notification_db  |  PostgreSQL 16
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
CREATE TYPE notification_channel  AS ENUM ('PUSH','SMS','EMAIL','IN_APP');
CREATE TYPE notification_criticality AS ENUM ('LOW','NORMAL','HIGH','CRITICAL');
CREATE TYPE preference_category   AS ENUM ('TRANSACTIONAL','SECURITY','MARKETING');
CREATE TYPE job_status            AS ENUM ('PENDING','PROCESSING','SUCCEEDED','FAILED','DEAD_LETTER');

-- ============================================================
-- Tabla: notification_templates
-- Plantillas de notificación con soporte i18n (es, en).
-- Debe crearse antes de notifications (referencia por key).
-- ============================================================
CREATE TABLE notification_templates (
    key              VARCHAR(100)              PRIMARY KEY,
    channel_defaults TEXT[]                    NOT NULL,
    title_es         TEXT                      NOT NULL,
    title_en         TEXT                      NOT NULL,
    body_es          TEXT                      NOT NULL,
    body_en          TEXT                      NOT NULL,
    variables        JSONB,
    criticality      notification_criticality  NOT NULL DEFAULT 'NORMAL',
    active           BOOLEAN                   NOT NULL DEFAULT TRUE,
    created_at       TIMESTAMPTZ               NOT NULL DEFAULT NOW(),
    updated_at       TIMESTAMPTZ               NOT NULL DEFAULT NOW()
);

COMMENT ON TABLE  notification_templates IS 'Plantillas de notificación con i18n (es/en) y variables';
COMMENT ON COLUMN notification_templates.key              IS 'PK — clave única de la plantilla (ej: booking.confirmed)';
COMMENT ON COLUMN notification_templates.channel_defaults IS 'Canales por defecto: {PUSH, IN_APP}, {SMS}, etc.';
COMMENT ON COLUMN notification_templates.title_es         IS 'Título en español (soporta variables {{name}})';
COMMENT ON COLUMN notification_templates.title_en         IS 'Título en inglés';
COMMENT ON COLUMN notification_templates.body_es          IS 'Cuerpo en español';
COMMENT ON COLUMN notification_templates.body_en          IS 'Cuerpo en inglés';
COMMENT ON COLUMN notification_templates.variables        IS 'Variables esperadas: ["booking_id","driver_name","fare"]';
COMMENT ON COLUMN notification_templates.criticality      IS 'Nivel: LOW, NORMAL, HIGH, CRITICAL (afecta reintentos y canales)';
COMMENT ON COLUMN notification_templates.active           IS 'true = plantilla activa';
COMMENT ON COLUMN notification_templates.created_at       IS 'Fecha de creación';
COMMENT ON COLUMN notification_templates.updated_at       IS 'Última modificación (trigger automático)';

CREATE TRIGGER trg_notification_templates_updated_at
    BEFORE UPDATE ON notification_templates
    FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- ============================================================
-- Tabla: notifications
-- Notificaciones enviadas o pendientes de envío.
-- ============================================================
CREATE TABLE notifications (
    id              UUID                  PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id         UUID                  NOT NULL,
    channel         notification_channel  NOT NULL,
    template_key    VARCHAR(100)          REFERENCES notification_templates(key),
    title           TEXT                  NOT NULL,
    body            TEXT                  NOT NULL,
    data            JSONB,
    read_at         TIMESTAMPTZ,
    sent_at         TIMESTAMPTZ,
    idempotency_key VARCHAR(100)          UNIQUE,
    created_at      TIMESTAMPTZ           NOT NULL DEFAULT NOW()
);

COMMENT ON TABLE  notifications IS 'Registro de notificaciones enviadas o encoladas';
COMMENT ON COLUMN notifications.id              IS 'PK UUID v4';
COMMENT ON COLUMN notifications.user_id         IS 'user_id del destinatario (auth-service)';
COMMENT ON COLUMN notifications.channel         IS 'Canal: PUSH, SMS, EMAIL, IN_APP';
COMMENT ON COLUMN notifications.template_key    IS 'FK → notification_templates.key (nullable para custom)';
COMMENT ON COLUMN notifications.title           IS 'Título renderizado (ya con variables sustituidas)';
COMMENT ON COLUMN notifications.body            IS 'Cuerpo renderizado';
COMMENT ON COLUMN notifications.data            IS 'Payload adicional para deep linking (JSONB)';
COMMENT ON COLUMN notifications.read_at         IS 'Fecha de lectura por el usuario (IN_APP)';
COMMENT ON COLUMN notifications.sent_at         IS 'Fecha de envío efectivo';
COMMENT ON COLUMN notifications.idempotency_key IS 'Clave de deduplicación (event_id del mensaje fuente)';
COMMENT ON COLUMN notifications.created_at      IS 'Fecha de creación';

-- ============================================================
-- Tabla: user_notification_preferences
-- Preferencias de canal por categoría de notificación.
-- ============================================================
CREATE TABLE user_notification_preferences (
    user_id  UUID                  NOT NULL,
    category preference_category   NOT NULL,
    channel  notification_channel  NOT NULL,
    enabled  BOOLEAN               NOT NULL DEFAULT TRUE,
    PRIMARY KEY (user_id, category, channel)
);

COMMENT ON TABLE  user_notification_preferences IS 'Preferencias de notificación por usuario, categoría y canal';
COMMENT ON COLUMN user_notification_preferences.user_id  IS 'user_id del usuario (auth-service)';
COMMENT ON COLUMN user_notification_preferences.category IS 'Categoría: TRANSACTIONAL, SECURITY, MARKETING';
COMMENT ON COLUMN user_notification_preferences.channel  IS 'Canal: PUSH, SMS, EMAIL, IN_APP';
COMMENT ON COLUMN user_notification_preferences.enabled  IS 'true = usuario desea recibir este tipo por este canal';

-- ============================================================
-- Tabla: notification_jobs
-- Cola de trabajos de envío de notificaciones.
-- ============================================================
CREATE TABLE notification_jobs (
    id              UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
    notification_id UUID        NOT NULL REFERENCES notifications(id) ON DELETE CASCADE,
    channel         notification_channel NOT NULL,
    status          job_status  NOT NULL DEFAULT 'PENDING',
    attempts        SMALLINT    NOT NULL DEFAULT 0,
    max_attempts    SMALLINT    NOT NULL DEFAULT 3,
    last_error      TEXT,
    scheduled_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    processed_at    TIMESTAMPTZ,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

COMMENT ON TABLE  notification_jobs IS 'Cola de trabajos de envío — un job por canal por notificación';
COMMENT ON COLUMN notification_jobs.id              IS 'PK UUID v4';
COMMENT ON COLUMN notification_jobs.notification_id IS 'FK → notifications.id';
COMMENT ON COLUMN notification_jobs.channel         IS 'Canal de envío de este job';
COMMENT ON COLUMN notification_jobs.status          IS 'Estado: PENDING → PROCESSING → SUCCEEDED|FAILED|DEAD_LETTER';
COMMENT ON COLUMN notification_jobs.attempts        IS 'Intentos realizados';
COMMENT ON COLUMN notification_jobs.max_attempts    IS 'Máximo de intentos (default 3)';
COMMENT ON COLUMN notification_jobs.last_error      IS 'Último error de envío';
COMMENT ON COLUMN notification_jobs.scheduled_at    IS 'Fecha programada de envío';
COMMENT ON COLUMN notification_jobs.processed_at    IS 'Fecha de envío exitoso';
COMMENT ON COLUMN notification_jobs.created_at      IS 'Fecha de creación del job';

-- ============================================================
-- ÍNDICES
-- ============================================================

-- notifications
CREATE INDEX idx_not_user_read ON notifications (user_id, read_at, created_at DESC);
COMMENT ON INDEX idx_not_user_read IS 'Notificaciones del usuario (no leídas primero, luego por fecha)';

CREATE INDEX idx_not_user_channel ON notifications (user_id, channel, created_at DESC);
COMMENT ON INDEX idx_not_user_channel IS 'Notificaciones por usuario y canal';

CREATE INDEX idx_not_template ON notifications (template_key) WHERE template_key IS NOT NULL;
COMMENT ON INDEX idx_not_template IS 'B-tree FK template_key';

-- notification_jobs
CREATE INDEX idx_nj_pending ON notification_jobs (status, scheduled_at)
    WHERE status IN ('PENDING','PROCESSING');
COMMENT ON INDEX idx_nj_pending IS 'Jobs pendientes de envío (worker de Bull/cola)';

CREATE INDEX idx_nj_notification ON notification_jobs (notification_id);
COMMENT ON INDEX idx_nj_notification IS 'B-tree FK notification_id';

CREATE INDEX idx_nj_failed ON notification_jobs (status, attempts)
    WHERE status = 'FAILED';
COMMENT ON INDEX idx_nj_failed IS 'Jobs fallidos para reintento o dead-letter';

-- user_notification_preferences
CREATE INDEX idx_unp_user ON user_notification_preferences (user_id);
COMMENT ON INDEX idx_unp_user IS 'Preferencias de un usuario (PK ya cubre, explícito para claridad)';
