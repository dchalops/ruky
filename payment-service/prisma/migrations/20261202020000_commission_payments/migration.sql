-- Commission paid by a driver to Ruky (cash rides leave the commission as debt).
CREATE TABLE IF NOT EXISTS "commission_payments" (
    "id" UUID NOT NULL,
    "driver_id" UUID NOT NULL,
    "amount" DECIMAL(14,2) NOT NULL,
    "method" VARCHAR(20) NOT NULL,
    "reference" VARCHAR(80),
    "note" VARCHAR(300),
    "recorded_by" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "commission_payments_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "commission_payments_driver_id_created_at_idx" ON "commission_payments"("driver_id", "created_at");
