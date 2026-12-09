-- Suscripción mensual del conductor + bloqueo administrativo con mensaje.
-- La app del conductor solo está habilitada si el mes en curso está pagado
-- (subscription_paid_through >= mes actual) y no hay un bloqueo vigente.

ALTER TABLE "driver_profiles" ADD COLUMN IF NOT EXISTS "subscription_paid_through" VARCHAR(7);
ALTER TABLE "driver_profiles" ADD COLUMN IF NOT EXISTS "block_reason" VARCHAR(30);
ALTER TABLE "driver_profiles" ADD COLUMN IF NOT EXISTS "block_message" VARCHAR(500);
ALTER TABLE "driver_profiles" ADD COLUMN IF NOT EXISTS "blocked_at" TIMESTAMPTZ;
ALTER TABLE "driver_profiles" ADD COLUMN IF NOT EXISTS "blocked_by" UUID;

CREATE TABLE IF NOT EXISTS "driver_subscription_payments" (
    "id"          UUID          NOT NULL DEFAULT gen_random_uuid(),
    "driver_id"   UUID          NOT NULL,
    "period"      VARCHAR(7)    NOT NULL,
    "amount"      DECIMAL(10,2) NOT NULL,
    "method"      VARCHAR(20)   NOT NULL,
    "note"        VARCHAR(300),
    "recorded_by" UUID,
    "created_at"  TIMESTAMPTZ   NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "driver_subscription_payments_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "driver_subscription_payments_driver_id_fkey" FOREIGN KEY ("driver_id")
        REFERENCES "driver_profiles"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- Un pago por conductor y mes.
CREATE UNIQUE INDEX IF NOT EXISTS "driver_subscription_payments_driver_id_period_key"
    ON "driver_subscription_payments"("driver_id", "period");
