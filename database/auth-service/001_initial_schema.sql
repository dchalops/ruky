-- ============================================================
-- RUKY — auth-service — Migración inicial V001
-- Base de datos: auth_db  |  PostgreSQL 16
-- ============================================================

SET client_encoding = 'UTF8';

CREATE EXTENSION IF NOT EXISTS "uuid-ossp";
CREATE EXTENSION IF NOT EXISTS "pgcrypto";
CREATE EXTENSION IF NOT EXISTS "citext";

-- ============================================================
-- Función reutilizable: actualización automática de updated_at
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
CREATE TYPE user_role    AS ENUM ('CLIENT','DRIVER','ADMIN','SUPER_ADMIN','SUPPORT');
CREATE TYPE user_status  AS ENUM ('PENDING_VERIFICATION','ACTIVE','SUSPENDED','DELETED');
CREATE TYPE otp_purpose  AS ENUM ('REGISTRATION','LOGIN','PASSWORD_RESET');

-- ============================================================
-- Tabla: users
-- Identidad principal del usuario en la plataforma.
-- Contiene datos mínimos de autenticación; el perfil detallado
-- reside en user-service.
-- ============================================================
CREATE TABLE users (
    id          UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
    phone       VARCHAR(20) UNIQUE NOT NULL,
    email       CITEXT      UNIQUE,
    first_name  VARCHAR(100),
    last_name   VARCHAR(100),
    role        user_role   NOT NULL DEFAULT 'CLIENT',
    status      user_status NOT NULL DEFAULT 'PENDING_VERIFICATION',
    avatar_url  VARCHAR(500),
    language    VARCHAR(5)  NOT NULL DEFAULT 'es',
    created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    deleted_at  TIMESTAMPTZ
);

COMMENT ON TABLE  users IS 'Identidad principal; datos mínimos de autenticación y autorización';
COMMENT ON COLUMN users.id         IS 'PK UUID v4 generado por la BD';
COMMENT ON COLUMN users.phone      IS 'Teléfono en formato E.164 (+593991234567)';
COMMENT ON COLUMN users.email      IS 'Correo electrónico único (case-insensitive vía CITEXT)';
COMMENT ON COLUMN users.first_name IS 'Nombre de pila';
COMMENT ON COLUMN users.last_name  IS 'Apellido';
COMMENT ON COLUMN users.role       IS 'Rol del usuario: CLIENT, DRIVER, ADMIN, SUPER_ADMIN, SUPPORT';
COMMENT ON COLUMN users.status     IS 'Estado de la cuenta';
COMMENT ON COLUMN users.avatar_url IS 'URL de la foto de perfil (S3 / CDN)';
COMMENT ON COLUMN users.language   IS 'Idioma preferido: es (default), en';
COMMENT ON COLUMN users.created_at IS 'Fecha de creación de la cuenta';
COMMENT ON COLUMN users.updated_at IS 'Última modificación (trigger automático)';
COMMENT ON COLUMN users.deleted_at IS 'Soft delete — fecha de eliminación lógica';

CREATE TRIGGER trg_users_updated_at
    BEFORE UPDATE ON users
    FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- ============================================================
-- Tabla: refresh_token_families
-- Agrupa cadenas de rotación de refresh tokens.
-- Al detectar re-uso se revoca toda la familia.
-- ============================================================
CREATE TABLE refresh_token_families (
    id             UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id        UUID        NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    revoked_at     TIMESTAMPTZ,
    revoke_reason  VARCHAR(50)
);

COMMENT ON TABLE  refresh_token_families IS 'Cadena (familia) de refresh tokens; permite detección de re-uso';
COMMENT ON COLUMN refresh_token_families.id            IS 'PK UUID v4';
COMMENT ON COLUMN refresh_token_families.user_id       IS 'FK → users.id';
COMMENT ON COLUMN refresh_token_families.created_at    IS 'Fecha de creación de la familia';
COMMENT ON COLUMN refresh_token_families.revoked_at    IS 'Fecha de revocación de toda la familia';
COMMENT ON COLUMN refresh_token_families.revoke_reason IS 'Motivo: ROTATION, LOGOUT, FAMILY_COMPROMISED';

-- ============================================================
-- Tabla: refresh_tokens
-- Token individual dentro de una familia. Solo uno activo a la vez.
-- ============================================================
CREATE TABLE refresh_tokens (
    id          UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
    family_id   UUID        NOT NULL REFERENCES refresh_token_families(id) ON DELETE CASCADE,
    token_hash  VARCHAR(64) UNIQUE NOT NULL,
    generation  INT         NOT NULL DEFAULT 1,
    expires_at  TIMESTAMPTZ NOT NULL,
    used_at     TIMESTAMPTZ,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

COMMENT ON TABLE  refresh_tokens IS 'Refresh token individual — se rota en cada uso';
COMMENT ON COLUMN refresh_tokens.id         IS 'PK UUID v4';
COMMENT ON COLUMN refresh_tokens.family_id  IS 'FK → refresh_token_families.id';
COMMENT ON COLUMN refresh_tokens.token_hash IS 'SHA-256 del token (nunca se guarda en texto plano)';
COMMENT ON COLUMN refresh_tokens.generation IS 'Generación secuencial dentro de la familia';
COMMENT ON COLUMN refresh_tokens.expires_at IS 'Expiración absoluta del token (30 días)';
COMMENT ON COLUMN refresh_tokens.used_at    IS 'Timestamp de uso (marca rotación)';
COMMENT ON COLUMN refresh_tokens.created_at IS 'Fecha de emisión';

-- ============================================================
-- Tabla: otp_codes
-- Códigos OTP de 6 dígitos enviados por SMS para autenticación.
-- ============================================================
CREATE TABLE otp_codes (
    id          UUID         PRIMARY KEY DEFAULT gen_random_uuid(),
    phone       VARCHAR(20)  NOT NULL,
    purpose     otp_purpose  NOT NULL,
    code_hash   VARCHAR(64)  NOT NULL,
    attempts    SMALLINT     NOT NULL DEFAULT 0,
    expires_at  TIMESTAMPTZ  NOT NULL,
    used_at     TIMESTAMPTZ,
    created_at  TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);

COMMENT ON TABLE  otp_codes IS 'Códigos OTP de un solo uso enviados por SMS';
COMMENT ON COLUMN otp_codes.id         IS 'PK UUID v4';
COMMENT ON COLUMN otp_codes.phone      IS 'Teléfono destino en formato E.164';
COMMENT ON COLUMN otp_codes.purpose    IS 'Propósito: REGISTRATION, LOGIN, PASSWORD_RESET';
COMMENT ON COLUMN otp_codes.code_hash  IS 'SHA-256 del código de 6 dígitos';
COMMENT ON COLUMN otp_codes.attempts   IS 'Intentos de verificación (max 5)';
COMMENT ON COLUMN otp_codes.expires_at IS 'Expiración (5 min desde creación)';
COMMENT ON COLUMN otp_codes.used_at    IS 'Timestamp de verificación exitosa';
COMMENT ON COLUMN otp_codes.created_at IS 'Fecha de generación';

-- ============================================================
-- Tabla: login_attempts
-- Auditoría de intentos de login (exitosos y fallidos).
-- ============================================================
CREATE TABLE login_attempts (
    id             UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id        UUID        REFERENCES users(id) ON DELETE SET NULL,
    ip             INET        NOT NULL,
    user_agent     TEXT,
    success        BOOLEAN     NOT NULL,
    failure_reason VARCHAR(100),
    created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

COMMENT ON TABLE  login_attempts IS 'Registro de auditoría de todos los intentos de autenticación';
COMMENT ON COLUMN login_attempts.id             IS 'PK UUID v4';
COMMENT ON COLUMN login_attempts.user_id        IS 'FK → users.id (nullable si el usuario no existe)';
COMMENT ON COLUMN login_attempts.ip             IS 'Dirección IP del cliente';
COMMENT ON COLUMN login_attempts.user_agent     IS 'User-Agent del dispositivo';
COMMENT ON COLUMN login_attempts.success        IS 'true = login exitoso, false = fallido';
COMMENT ON COLUMN login_attempts.failure_reason IS 'Motivo del fallo: INVALID_OTP, EXPIRED_OTP, ACCOUNT_SUSPENDED, etc.';
COMMENT ON COLUMN login_attempts.created_at     IS 'Timestamp del intento';

-- ============================================================
-- Tabla: two_factor_secrets
-- [ASUMIDO] Secretos TOTP para autenticación de dos factores
-- en roles ADMIN / SUPER_ADMIN / SUPPORT.
-- ============================================================
CREATE TABLE two_factor_secrets (
    id             UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id        UUID        NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    secret_enc     TEXT        NOT NULL,
    algorithm      VARCHAR(10) NOT NULL DEFAULT 'SHA1',
    digits         SMALLINT    NOT NULL DEFAULT 6,
    period         SMALLINT    NOT NULL DEFAULT 30,
    verified       BOOLEAN     NOT NULL DEFAULT FALSE,
    recovery_codes TEXT[],
    created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at     TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

COMMENT ON TABLE  two_factor_secrets IS 'Secretos TOTP para 2FA — aplica a roles administrativos';
COMMENT ON COLUMN two_factor_secrets.id             IS 'PK UUID v4';
COMMENT ON COLUMN two_factor_secrets.user_id        IS 'FK → users.id';
COMMENT ON COLUMN two_factor_secrets.secret_enc     IS 'Secreto TOTP cifrado con pgcrypto (AES-256)';
COMMENT ON COLUMN two_factor_secrets.algorithm      IS 'Algoritmo HMAC: SHA1, SHA256, SHA512';
COMMENT ON COLUMN two_factor_secrets.digits         IS 'Longitud del código (default 6)';
COMMENT ON COLUMN two_factor_secrets.period         IS 'Periodo de validez en segundos (default 30)';
COMMENT ON COLUMN two_factor_secrets.verified       IS 'true si el usuario completó la configuración inicial';
COMMENT ON COLUMN two_factor_secrets.recovery_codes IS 'Códigos de recuperación cifrados (array)';
COMMENT ON COLUMN two_factor_secrets.created_at     IS 'Fecha de configuración';
COMMENT ON COLUMN two_factor_secrets.updated_at     IS 'Última modificación (trigger automático)';

CREATE TRIGGER trg_two_factor_secrets_updated_at
    BEFORE UPDATE ON two_factor_secrets
    FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- ============================================================
-- Tabla: password_reset_tokens
-- [ASUMIDO] Tokens de restablecimiento de contraseña para
-- usuarios admin/support que acceden vía panel web.
-- ============================================================
CREATE TABLE password_reset_tokens (
    id          UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id     UUID        NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    token_hash  VARCHAR(64) UNIQUE NOT NULL,
    expires_at  TIMESTAMPTZ NOT NULL,
    used_at     TIMESTAMPTZ,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

COMMENT ON TABLE  password_reset_tokens IS 'Tokens de restablecimiento de contraseña (roles admin/support)';
COMMENT ON COLUMN password_reset_tokens.id         IS 'PK UUID v4';
COMMENT ON COLUMN password_reset_tokens.user_id    IS 'FK → users.id';
COMMENT ON COLUMN password_reset_tokens.token_hash IS 'SHA-256 del token enviado por email';
COMMENT ON COLUMN password_reset_tokens.expires_at IS 'Expiración (1 hora desde emisión)';
COMMENT ON COLUMN password_reset_tokens.used_at    IS 'Timestamp de uso exitoso';
COMMENT ON COLUMN password_reset_tokens.created_at IS 'Fecha de emisión';

-- ============================================================
-- ÍNDICES
-- ============================================================

-- users: búsqueda por teléfono y email ya cubierta por UNIQUE.
-- Índice parcial para usuarios activos (consultas frecuentes).
CREATE INDEX idx_users_status_active ON users (status) WHERE status = 'ACTIVE';
COMMENT ON INDEX idx_users_status_active IS 'Filtro rápido de usuarios activos';

CREATE INDEX idx_users_role ON users (role);
COMMENT ON INDEX idx_users_role IS 'Consultas de usuarios por rol (admin panel)';

-- refresh_token_families: FK user_id
CREATE INDEX idx_rtf_user_id ON refresh_token_families (user_id);
COMMENT ON INDEX idx_rtf_user_id IS 'B-tree en FK user_id — join con users';

CREATE INDEX idx_rtf_active ON refresh_token_families (user_id) WHERE revoked_at IS NULL;
COMMENT ON INDEX idx_rtf_active IS 'Familias activas por usuario';

-- refresh_tokens: FK family_id + búsqueda por token_hash (UNIQUE ya indexa)
CREATE INDEX idx_rt_family_id ON refresh_tokens (family_id);
COMMENT ON INDEX idx_rt_family_id IS 'B-tree en FK family_id — join con families';

CREATE INDEX idx_rt_expires ON refresh_tokens (expires_at) WHERE used_at IS NULL;
COMMENT ON INDEX idx_rt_expires IS 'Tokens vigentes no usados — limpieza periódica';

-- otp_codes: búsqueda por teléfono + propósito + fecha
CREATE INDEX idx_otp_phone_purpose ON otp_codes (phone, purpose, created_at DESC);
COMMENT ON INDEX idx_otp_phone_purpose IS 'Último OTP por teléfono y propósito';

CREATE INDEX idx_otp_expires ON otp_codes (expires_at) WHERE used_at IS NULL;
COMMENT ON INDEX idx_otp_expires IS 'OTPs vigentes no usados — limpieza periódica';

-- login_attempts: FK user_id + análisis temporal
CREATE INDEX idx_la_user_id ON login_attempts (user_id);
COMMENT ON INDEX idx_la_user_id IS 'B-tree en FK user_id';

CREATE INDEX idx_la_ip_created ON login_attempts (ip, created_at DESC);
COMMENT ON INDEX idx_la_ip_created IS 'Detección de brute-force por IP';

CREATE INDEX idx_la_created ON login_attempts (created_at DESC);
COMMENT ON INDEX idx_la_created IS 'Consultas temporales en panel de auditoría';

-- two_factor_secrets: FK user_id (una fila por usuario)
CREATE UNIQUE INDEX idx_2fa_user_id ON two_factor_secrets (user_id);
COMMENT ON INDEX idx_2fa_user_id IS 'Un secreto 2FA por usuario (UNIQUE)';

-- password_reset_tokens: FK user_id + limpieza
CREATE INDEX idx_prt_user_id ON password_reset_tokens (user_id);
COMMENT ON INDEX idx_prt_user_id IS 'B-tree en FK user_id';

CREATE INDEX idx_prt_expires ON password_reset_tokens (expires_at) WHERE used_at IS NULL;
COMMENT ON INDEX idx_prt_expires IS 'Tokens vigentes no usados — limpieza periódica';
