-- How Ruky charges the driver: monthly SUBSCRIPTION or COMMISSION per trip
-- (not both). NULL = global default (catalog DRIVER_BILLING_MODE_DEFAULT).
ALTER TABLE "driver_profiles" ADD COLUMN IF NOT EXISTS "billing_mode" VARCHAR(20);
