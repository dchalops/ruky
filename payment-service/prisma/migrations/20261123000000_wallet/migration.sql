-- Passenger wallet ledger ("saldo a favor")
CREATE TABLE "wallet_entries" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "type" VARCHAR(40) NOT NULL,
    "amount" DECIMAL(10,2) NOT NULL,
    "remaining" DECIMAL(10,2) NOT NULL DEFAULT 0,
    "currency" VARCHAR(3) NOT NULL DEFAULT 'USD',
    "expires_at" TIMESTAMP(3),
    "booking_id" UUID,
    "transaction_id" UUID,
    "description" VARCHAR(300) NOT NULL,
    "idempotency_key" VARCHAR(150) NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "wallet_entries_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "wallet_entries_idempotency_key_key" ON "wallet_entries"("idempotency_key");
CREATE INDEX "wallet_entries_user_id_created_at_idx" ON "wallet_entries"("user_id", "created_at");
CREATE INDEX "wallet_entries_expires_at_idx" ON "wallet_entries"("expires_at");
