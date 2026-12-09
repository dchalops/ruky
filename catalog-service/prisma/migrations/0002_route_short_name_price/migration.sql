-- Route display fields used by the passenger app and admin web
ALTER TABLE "routes" ADD COLUMN IF NOT EXISTS "short_name" VARCHAR(10);
ALTER TABLE "routes" ADD COLUMN IF NOT EXISTS "price_per_seat" DECIMAL(10,2);
