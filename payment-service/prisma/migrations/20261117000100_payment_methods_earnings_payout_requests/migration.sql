-- DropForeignKey
ALTER TABLE "payouts" DROP CONSTRAINT "payouts_batch_id_fkey";

-- AlterTable
ALTER TABLE "payouts" ADD COLUMN     "source" VARCHAR(20) NOT NULL DEFAULT 'BATCH',
ALTER COLUMN "batch_id" DROP NOT NULL;

-- CreateTable
CREATE TABLE "payment_customers" (
    "user_id" UUID NOT NULL,
    "gateway" VARCHAR(20) NOT NULL DEFAULT 'STRIPE',
    "gateway_customer_id" VARCHAR(100) NOT NULL,
    "default_payment_method_id" VARCHAR(100),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "payment_customers_pkey" PRIMARY KEY ("user_id")
);

-- CreateTable
CREATE TABLE "driver_earnings" (
    "id" UUID NOT NULL,
    "driver_id" UUID NOT NULL,
    "source_id" UUID NOT NULL,
    "transaction_id" UUID,
    "booking_id" UUID,
    "type" VARCHAR(20) NOT NULL,
    "gross_amount" DECIMAL(14,4) NOT NULL,
    "driver_amount" DECIMAL(14,4) NOT NULL,
    "platform_amount" DECIMAL(14,4) NOT NULL,
    "tip_amount" DECIMAL(14,4) NOT NULL DEFAULT 0,
    "currency" VARCHAR(3) NOT NULL DEFAULT 'USD',
    "earned_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "settled_at" TIMESTAMP(3),

    CONSTRAINT "driver_earnings_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "payment_customers_gateway_customer_id_key" ON "payment_customers"("gateway_customer_id");

-- CreateIndex
CREATE UNIQUE INDEX "driver_earnings_source_id_key" ON "driver_earnings"("source_id");

-- CreateIndex
CREATE INDEX "driver_earnings_driver_id_earned_at_idx" ON "driver_earnings"("driver_id", "earned_at");

-- CreateIndex
CREATE INDEX "driver_earnings_driver_id_settled_at_idx" ON "driver_earnings"("driver_id", "settled_at");

-- CreateIndex
CREATE INDEX "payouts_status_idx" ON "payouts"("status");

-- AddForeignKey
ALTER TABLE "payouts" ADD CONSTRAINT "payouts_batch_id_fkey" FOREIGN KEY ("batch_id") REFERENCES "payout_batches"("id") ON DELETE SET NULL ON UPDATE CASCADE;

