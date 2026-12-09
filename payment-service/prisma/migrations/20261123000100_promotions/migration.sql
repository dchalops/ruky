-- Loyalty promotions, progress, rewards, commission overrides, ride vouchers
CREATE TABLE "promotions" (
    "id" UUID NOT NULL,
    "name" VARCHAR(120) NOT NULL,
    "description" VARCHAR(500),
    "audience" VARCHAR(20) NOT NULL,
    "type" VARCHAR(40) NOT NULL,
    "threshold" INTEGER NOT NULL,
    "period" VARCHAR(20) NOT NULL DEFAULT 'ALL_TIME',
    "repeatable" BOOLEAN NOT NULL DEFAULT true,
    "reward_amount" DECIMAL(10,4),
    "reward_days" INTEGER,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "starts_at" TIMESTAMP(3),
    "ends_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "promotions_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "promotions_audience_active_idx" ON "promotions"("audience", "active");

CREATE TABLE "promotion_progress" (
    "id" UUID NOT NULL,
    "promotion_id" UUID NOT NULL,
    "subject_id" UUID NOT NULL,
    "period_key" VARCHAR(10) NOT NULL,
    "ref_id" VARCHAR(100) NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "promotion_progress_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "promotion_progress_promotion_id_subject_id_ref_id_key" ON "promotion_progress"("promotion_id", "subject_id", "ref_id");
CREATE INDEX "promotion_progress_promotion_id_subject_id_period_key_idx" ON "promotion_progress"("promotion_id", "subject_id", "period_key");

CREATE TABLE "promotion_rewards" (
    "id" UUID NOT NULL,
    "promotion_id" UUID NOT NULL,
    "subject_id" UUID NOT NULL,
    "period_key" VARCHAR(10) NOT NULL,
    "cycle" INTEGER NOT NULL,
    "description" VARCHAR(300) NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "promotion_rewards_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "promotion_rewards_promotion_id_subject_id_period_key_cycle_key" ON "promotion_rewards"("promotion_id", "subject_id", "period_key", "cycle");
CREATE INDEX "promotion_rewards_subject_id_created_at_idx" ON "promotion_rewards"("subject_id", "created_at");

CREATE TABLE "driver_commission_overrides" (
    "id" UUID NOT NULL,
    "driver_id" UUID NOT NULL,
    "platform_pct" DECIMAL(5,4) NOT NULL,
    "valid_until" TIMESTAMP(3) NOT NULL,
    "promotion_id" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "driver_commission_overrides_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "driver_commission_overrides_driver_id_valid_until_idx" ON "driver_commission_overrides"("driver_id", "valid_until");

CREATE TABLE "ride_vouchers" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "amount" DECIMAL(10,2) NOT NULL,
    "status" VARCHAR(20) NOT NULL DEFAULT 'AVAILABLE',
    "expires_at" TIMESTAMP(3) NOT NULL,
    "request_id" UUID,
    "used_amount" DECIMAL(10,2),
    "used_at" TIMESTAMP(3),
    "promotion_id" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "ride_vouchers_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "ride_vouchers_request_id_key" ON "ride_vouchers"("request_id");
CREATE INDEX "ride_vouchers_user_id_status_idx" ON "ride_vouchers"("user_id", "status");
