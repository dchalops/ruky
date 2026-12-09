-- Birthday without the year ("MM-DD", e.g. "03-25"), optional and editable
-- from the apps' profile (passenger and driver).
ALTER TABLE "client_profiles" ADD COLUMN IF NOT EXISTS "birthday" VARCHAR(5);
ALTER TABLE "driver_profiles" ADD COLUMN IF NOT EXISTS "birthday" VARCHAR(5);
