-- Stable internal UUIDs for passenger cards (booking/dispatch accept UUIDs only).
-- CASH is a well-known id and is not stored.

-- CreateTable
CREATE TABLE "payment_methods" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "type" VARCHAR(10) NOT NULL DEFAULT 'CARD',
    "gateway" VARCHAR(20) NOT NULL,
    "gateway_payment_method_id" VARCHAR(100) NOT NULL,
    "gateway_customer_id" VARCHAR(100) NOT NULL,
    "brand" VARCHAR(30),
    "last4" VARCHAR(4),
    "exp_month" SMALLINT,
    "exp_year" SMALLINT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "detached_at" TIMESTAMP(3),

    CONSTRAINT "payment_methods_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "payment_methods_gateway_payment_method_id_key" ON "payment_methods"("gateway_payment_method_id");

-- CreateIndex
CREATE INDEX "payment_methods_user_id_idx" ON "payment_methods"("user_id");
