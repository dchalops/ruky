-- ============================================================
-- RUKY — payment-service — Migración inicial V001
-- Base de datos: payment_db  |  PostgreSQL 16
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
CREATE TYPE tx_type          AS ENUM ('CHARGE','REFUND','PAYOUT');
CREATE TYPE gateway_type     AS ENUM ('STRIPE','MERCADOPAGO','CULQI','NIUBIZ','MOCK');
CREATE TYPE tx_status        AS ENUM ('PENDING','PROCESSING','SUCCEEDED','FAILED','REVERSED');
CREATE TYPE refund_status    AS ENUM ('PENDING','SUCCEEDED','FAILED');
CREATE TYPE payout_batch_st  AS ENUM ('PENDING','PROCESSING','COMPLETED','FAILED');
CREATE TYPE payout_status    AS ENUM ('PENDING','PROCESSING','SUCCEEDED','FAILED');
CREATE TYPE outbox_status    AS ENUM ('PENDING','PROCESSING','PROCESSED','DEAD_LETTER');

-- ============================================================
-- Tabla: transactions
-- Registro maestro de cada transacción financiera.
-- ============================================================
CREATE TABLE transactions (
    id              UUID          PRIMARY KEY DEFAULT gen_random_uuid(),
    booking_id      UUID,
    user_id         UUID          NOT NULL,
    driver_id       UUID,
    type            tx_type       NOT NULL,
    amount          NUMERIC(14,4) NOT NULL,
    currency        VARCHAR(3)    NOT NULL DEFAULT 'USD',
    gateway         gateway_type  NOT NULL,
    gateway_ref     VARCHAR(200)  UNIQUE,
    status          tx_status     NOT NULL DEFAULT 'PENDING',
    metadata        JSONB,
    idempotency_key VARCHAR(100)  UNIQUE,
    created_at      TIMESTAMPTZ   NOT NULL DEFAULT NOW(),
    updated_at      TIMESTAMPTZ   NOT NULL DEFAULT NOW(),
    deleted_at      TIMESTAMPTZ
);

COMMENT ON TABLE  transactions IS 'Registro maestro de transacciones: cargos, reembolsos, payouts';
COMMENT ON COLUMN transactions.id              IS 'PK UUID v4';
COMMENT ON COLUMN transactions.booking_id      IS 'Referencia al booking (booking-service)';
COMMENT ON COLUMN transactions.user_id         IS 'user_id del cliente o conductor (auth-service)';
COMMENT ON COLUMN transactions.driver_id       IS 'user_id del conductor beneficiario (auth-service)';
COMMENT ON COLUMN transactions.type            IS 'Tipo: CHARGE (cobro), REFUND (reembolso), PAYOUT (pago a conductor)';
COMMENT ON COLUMN transactions.amount          IS 'Monto en USD (NUMERIC para precisión)';
COMMENT ON COLUMN transactions.currency        IS 'Moneda ISO 4217';
COMMENT ON COLUMN transactions.gateway         IS 'Pasarela: STRIPE, MERCADOPAGO, CULQI, NIUBIZ, MOCK';
COMMENT ON COLUMN transactions.gateway_ref     IS 'Referencia única de la pasarela (charge_id, refund_id)';
COMMENT ON COLUMN transactions.status          IS 'Estado: PENDING → PROCESSING → SUCCEEDED|FAILED|REVERSED';
COMMENT ON COLUMN transactions.metadata        IS 'Datos adicionales (error codes, intentos, etc.)';
COMMENT ON COLUMN transactions.idempotency_key IS 'Clave de idempotencia para evitar cobros dobles';
COMMENT ON COLUMN transactions.created_at      IS 'Fecha de creación';
COMMENT ON COLUMN transactions.updated_at      IS 'Última modificación (trigger automático)';
COMMENT ON COLUMN transactions.deleted_at      IS 'Soft delete';

CREATE TRIGGER trg_transactions_updated_at
    BEFORE UPDATE ON transactions
    FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- ============================================================
-- Tabla: refunds
-- Reembolsos asociados a una transacción de cargo.
-- ============================================================
CREATE TABLE refunds (
    id                 UUID          PRIMARY KEY DEFAULT gen_random_uuid(),
    transaction_id     UUID          NOT NULL REFERENCES transactions(id),
    amount             NUMERIC(14,4) NOT NULL,
    reason             TEXT,
    gateway_refund_ref VARCHAR(200),
    status             refund_status NOT NULL DEFAULT 'PENDING',
    idempotency_key    VARCHAR(100)  UNIQUE,
    created_at         TIMESTAMPTZ   NOT NULL DEFAULT NOW(),
    updated_at         TIMESTAMPTZ   NOT NULL DEFAULT NOW()
);

COMMENT ON TABLE  refunds IS 'Reembolsos vinculados a transacciones de tipo CHARGE';
COMMENT ON COLUMN refunds.id                 IS 'PK UUID v4';
COMMENT ON COLUMN refunds.transaction_id     IS 'FK → transactions.id (cargo original)';
COMMENT ON COLUMN refunds.amount             IS 'Monto reembolsado en USD';
COMMENT ON COLUMN refunds.reason             IS 'Motivo del reembolso';
COMMENT ON COLUMN refunds.gateway_refund_ref IS 'Referencia de la pasarela para el refund';
COMMENT ON COLUMN refunds.status             IS 'Estado: PENDING, SUCCEEDED, FAILED';
COMMENT ON COLUMN refunds.idempotency_key    IS 'Clave de idempotencia';
COMMENT ON COLUMN refunds.created_at         IS 'Fecha de solicitud';
COMMENT ON COLUMN refunds.updated_at         IS 'Última modificación (trigger automático)';

CREATE TRIGGER trg_refunds_updated_at
    BEFORE UPDATE ON refunds
    FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- ============================================================
-- Tabla: driver_balances
-- Saldo del conductor: disponible, pendiente, total ganado.
-- ============================================================
CREATE TABLE driver_balances (
    driver_id    UUID          PRIMARY KEY,
    available    NUMERIC(14,4) NOT NULL DEFAULT 0,
    pending      NUMERIC(14,4) NOT NULL DEFAULT 0,
    total_earned NUMERIC(14,4) NOT NULL DEFAULT 0,
    currency     VARCHAR(3)    NOT NULL DEFAULT 'USD',
    updated_at   TIMESTAMPTZ   NOT NULL DEFAULT NOW()
);

COMMENT ON TABLE  driver_balances IS 'Saldo consolidado del conductor';
COMMENT ON COLUMN driver_balances.driver_id    IS 'PK = user_id del conductor (auth-service)';
COMMENT ON COLUMN driver_balances.available    IS 'Saldo disponible para retiro en USD';
COMMENT ON COLUMN driver_balances.pending      IS 'Saldo pendiente de liquidación en USD';
COMMENT ON COLUMN driver_balances.total_earned IS 'Total histórico ganado en USD';
COMMENT ON COLUMN driver_balances.currency     IS 'Moneda ISO 4217';
COMMENT ON COLUMN driver_balances.updated_at   IS 'Última actualización del saldo';

-- ============================================================
-- Tabla: payout_batches
-- Lotes de pago a conductores (procesamiento por lotes).
-- ============================================================
CREATE TABLE payout_batches (
    id            UUID             PRIMARY KEY DEFAULT gen_random_uuid(),
    status        payout_batch_st  NOT NULL DEFAULT 'PENDING',
    total_amount  NUMERIC(14,4)    NOT NULL DEFAULT 0,
    total_drivers INT              NOT NULL DEFAULT 0,
    processed_at  TIMESTAMPTZ,
    created_by    UUID,
    created_at    TIMESTAMPTZ      NOT NULL DEFAULT NOW(),
    updated_at    TIMESTAMPTZ      NOT NULL DEFAULT NOW()
);

COMMENT ON TABLE  payout_batches IS 'Lotes de pago masivo a conductores';
COMMENT ON COLUMN payout_batches.id            IS 'PK UUID v4';
COMMENT ON COLUMN payout_batches.status        IS 'Estado: PENDING → PROCESSING → COMPLETED|FAILED';
COMMENT ON COLUMN payout_batches.total_amount  IS 'Monto total del lote en USD';
COMMENT ON COLUMN payout_batches.total_drivers IS 'Número de conductores en el lote';
COMMENT ON COLUMN payout_batches.processed_at  IS 'Fecha de procesamiento completo';
COMMENT ON COLUMN payout_batches.created_by    IS 'user_id del admin que inició el lote (auth-service)';
COMMENT ON COLUMN payout_batches.created_at    IS 'Fecha de creación';
COMMENT ON COLUMN payout_batches.updated_at    IS 'Última modificación (trigger automático)';

CREATE TRIGGER trg_payout_batches_updated_at
    BEFORE UPDATE ON payout_batches
    FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- ============================================================
-- Tabla: payouts
-- Pago individual a un conductor dentro de un lote.
-- ============================================================
CREATE TABLE payouts (
    id           UUID          PRIMARY KEY DEFAULT gen_random_uuid(),
    batch_id     UUID          NOT NULL REFERENCES payout_batches(id),
    driver_id    UUID          NOT NULL,
    amount       NUMERIC(14,4) NOT NULL,
    currency     VARCHAR(3)    NOT NULL DEFAULT 'USD',
    gateway      gateway_type  NOT NULL,
    gateway_ref  VARCHAR(200),
    status       payout_status NOT NULL DEFAULT 'PENDING',
    created_at   TIMESTAMPTZ   NOT NULL DEFAULT NOW(),
    processed_at TIMESTAMPTZ
);

COMMENT ON TABLE  payouts IS 'Pago individual a conductor dentro de un lote de payouts';
COMMENT ON COLUMN payouts.id           IS 'PK UUID v4';
COMMENT ON COLUMN payouts.batch_id     IS 'FK → payout_batches.id';
COMMENT ON COLUMN payouts.driver_id    IS 'user_id del conductor (auth-service)';
COMMENT ON COLUMN payouts.amount       IS 'Monto del pago en USD';
COMMENT ON COLUMN payouts.currency     IS 'Moneda ISO 4217';
COMMENT ON COLUMN payouts.gateway      IS 'Pasarela usada para el pago';
COMMENT ON COLUMN payouts.gateway_ref  IS 'Referencia de la pasarela para el payout';
COMMENT ON COLUMN payouts.status       IS 'Estado: PENDING → PROCESSING → SUCCEEDED|FAILED';
COMMENT ON COLUMN payouts.created_at   IS 'Fecha de creación';
COMMENT ON COLUMN payouts.processed_at IS 'Fecha de procesamiento';

-- ============================================================
-- Tabla: invoices
-- Facturas electrónicas generadas por viaje.
-- ============================================================
CREATE TABLE invoices (
    id              UUID          PRIMARY KEY DEFAULT gen_random_uuid(),
    transaction_id  UUID          NOT NULL REFERENCES transactions(id),
    user_id         UUID          NOT NULL,
    invoice_number  VARCHAR(50)   UNIQUE NOT NULL,
    subtotal        NUMERIC(14,4) NOT NULL,
    tax             NUMERIC(14,4) NOT NULL DEFAULT 0,
    total           NUMERIC(14,4) NOT NULL,
    currency        VARCHAR(3)    NOT NULL DEFAULT 'USD',
    pdf_url         VARCHAR(500),
    created_at      TIMESTAMPTZ   NOT NULL DEFAULT NOW()
);

COMMENT ON TABLE  invoices IS 'Facturas electrónicas generadas por viaje completado';
COMMENT ON COLUMN invoices.id             IS 'PK UUID v4';
COMMENT ON COLUMN invoices.transaction_id IS 'FK → transactions.id (cargo asociado)';
COMMENT ON COLUMN invoices.user_id        IS 'user_id del cliente (auth-service)';
COMMENT ON COLUMN invoices.invoice_number IS 'Número de factura secuencial (UNIQUE)';
COMMENT ON COLUMN invoices.subtotal       IS 'Subtotal sin impuestos en USD';
COMMENT ON COLUMN invoices.tax            IS 'IVA u otro impuesto aplicable en USD';
COMMENT ON COLUMN invoices.total          IS 'Total con impuestos en USD';
COMMENT ON COLUMN invoices.currency       IS 'Moneda ISO 4217';
COMMENT ON COLUMN invoices.pdf_url        IS 'URL del PDF de la factura (S3)';
COMMENT ON COLUMN invoices.created_at     IS 'Fecha de emisión';

-- ============================================================
-- Tabla: fee_configs
-- Configuración de comisiones plataforma vs conductor.
-- ============================================================
CREATE TABLE fee_configs (
    id           UUID          PRIMARY KEY DEFAULT gen_random_uuid(),
    category_id  UUID,
    route_id     UUID,
    platform_pct NUMERIC(5,4)  NOT NULL DEFAULT 0.2000,
    driver_pct   NUMERIC(5,4)  NOT NULL DEFAULT 0.8000,
    valid_from   TIMESTAMPTZ   NOT NULL,
    valid_to     TIMESTAMPTZ,
    created_at   TIMESTAMPTZ   NOT NULL DEFAULT NOW(),
    CHECK (platform_pct + driver_pct = 1)
);

COMMENT ON TABLE  fee_configs IS 'Configuración de comisiones: % plataforma vs % conductor';
COMMENT ON COLUMN fee_configs.id           IS 'PK UUID v4';
COMMENT ON COLUMN fee_configs.category_id  IS 'Categoría de servicio (catalog-service) — null = default global';
COMMENT ON COLUMN fee_configs.route_id     IS 'Ruta específica (catalog-service) — null = aplica a todas';
COMMENT ON COLUMN fee_configs.platform_pct IS 'Porcentaje para la plataforma (0.2000 = 20%)';
COMMENT ON COLUMN fee_configs.driver_pct   IS 'Porcentaje para el conductor (0.8000 = 80%)';
COMMENT ON COLUMN fee_configs.valid_from   IS 'Inicio de vigencia';
COMMENT ON COLUMN fee_configs.valid_to     IS 'Fin de vigencia (null = vigente)';
COMMENT ON COLUMN fee_configs.created_at   IS 'Fecha de creación';

-- ============================================================
-- Tabla: webhooks_log
-- Log de webhooks recibidos de pasarelas de pago.
-- ============================================================
CREATE TABLE webhooks_log (
    id           UUID         PRIMARY KEY DEFAULT gen_random_uuid(),
    gateway      gateway_type NOT NULL,
    event_type   VARCHAR(100) NOT NULL,
    payload      JSONB        NOT NULL,
    signature    VARCHAR(500),
    processed    BOOLEAN      NOT NULL DEFAULT FALSE,
    error        TEXT,
    received_at  TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
    processed_at TIMESTAMPTZ
);

COMMENT ON TABLE  webhooks_log IS 'Log de webhooks entrantes de pasarelas de pago';
COMMENT ON COLUMN webhooks_log.id           IS 'PK UUID v4';
COMMENT ON COLUMN webhooks_log.gateway      IS 'Pasarela de origen del webhook';
COMMENT ON COLUMN webhooks_log.event_type   IS 'Tipo de evento: charge.succeeded, refund.created, etc.';
COMMENT ON COLUMN webhooks_log.payload      IS 'Body completo del webhook (JSONB)';
COMMENT ON COLUMN webhooks_log.signature    IS 'Firma del webhook para verificación';
COMMENT ON COLUMN webhooks_log.processed    IS 'true = webhook procesado exitosamente';
COMMENT ON COLUMN webhooks_log.error        IS 'Error de procesamiento (si aplica)';
COMMENT ON COLUMN webhooks_log.received_at  IS 'Timestamp de recepción';
COMMENT ON COLUMN webhooks_log.processed_at IS 'Timestamp de procesamiento';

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
COMMENT ON COLUMN outbox_events.aggregate_type IS 'Tipo: TRANSACTION, REFUND, PAYOUT';
COMMENT ON COLUMN outbox_events.aggregate_id   IS 'ID del agregado fuente';
COMMENT ON COLUMN outbox_events.event_type     IS 'Tipo: payment.completed, payment.failed, refund.completed, etc.';
COMMENT ON COLUMN outbox_events.payload        IS 'Payload del evento (JSONB)';
COMMENT ON COLUMN outbox_events.status         IS 'Estado de procesamiento';
COMMENT ON COLUMN outbox_events.attempts       IS 'Intentos de publicación';
COMMENT ON COLUMN outbox_events.last_error     IS 'Último error';
COMMENT ON COLUMN outbox_events.created_at     IS 'Fecha de creación';
COMMENT ON COLUMN outbox_events.processed_at   IS 'Fecha de publicación exitosa';

-- ============================================================
-- ÍNDICES
-- ============================================================

-- transactions
CREATE INDEX idx_tx_booking_id ON transactions (booking_id) WHERE booking_id IS NOT NULL;
COMMENT ON INDEX idx_tx_booking_id IS 'Transacciones de un booking';

CREATE INDEX idx_tx_user_id ON transactions (user_id, created_at DESC);
COMMENT ON INDEX idx_tx_user_id IS 'Historial de transacciones del usuario';

CREATE INDEX idx_tx_driver_id ON transactions (driver_id) WHERE driver_id IS NOT NULL;
COMMENT ON INDEX idx_tx_driver_id IS 'Transacciones de un conductor (ganancias)';

CREATE INDEX idx_tx_status ON transactions (status) WHERE status IN ('PENDING','PROCESSING');
COMMENT ON INDEX idx_tx_status IS 'Transacciones activas (monitoreo)';

CREATE INDEX idx_tx_created ON transactions (created_at DESC);
COMMENT ON INDEX idx_tx_created IS 'Transacciones recientes (reportes)';

-- refunds
CREATE INDEX idx_ref_tx_id ON refunds (transaction_id);
COMMENT ON INDEX idx_ref_tx_id IS 'B-tree FK transaction_id';

CREATE INDEX idx_ref_status ON refunds (status) WHERE status = 'PENDING';
COMMENT ON INDEX idx_ref_status IS 'Reembolsos pendientes de procesamiento';

-- payouts
CREATE INDEX idx_po_batch_id ON payouts (batch_id);
COMMENT ON INDEX idx_po_batch_id IS 'B-tree FK batch_id — payouts de un lote';

CREATE INDEX idx_po_driver_id ON payouts (driver_id, created_at DESC);
COMMENT ON INDEX idx_po_driver_id IS 'Historial de payouts de un conductor';

-- payout_batches
CREATE INDEX idx_pb_status ON payout_batches (status) WHERE status IN ('PENDING','PROCESSING');
COMMENT ON INDEX idx_pb_status IS 'Lotes activos';

-- invoices
CREATE INDEX idx_inv_tx_id ON invoices (transaction_id);
COMMENT ON INDEX idx_inv_tx_id IS 'B-tree FK transaction_id';

CREATE INDEX idx_inv_user_id ON invoices (user_id, created_at DESC);
COMMENT ON INDEX idx_inv_user_id IS 'Facturas de un usuario';

-- fee_configs
CREATE INDEX idx_fc_active ON fee_configs (category_id, route_id)
    WHERE valid_to IS NULL;
COMMENT ON INDEX idx_fc_active IS 'Configuraciones de comisión vigentes';

-- webhooks_log
CREATE INDEX idx_wh_gateway ON webhooks_log (gateway, received_at DESC);
COMMENT ON INDEX idx_wh_gateway IS 'Webhooks por pasarela (diagnóstico)';

CREATE INDEX idx_wh_unprocessed ON webhooks_log (processed, received_at)
    WHERE processed = FALSE;
COMMENT ON INDEX idx_wh_unprocessed IS 'Webhooks pendientes de procesamiento';

-- outbox_events
CREATE INDEX idx_ob_pending ON outbox_events (status, created_at)
    WHERE status IN ('PENDING','PROCESSING');
COMMENT ON INDEX idx_ob_pending IS 'Worker outbox: eventos pendientes';
