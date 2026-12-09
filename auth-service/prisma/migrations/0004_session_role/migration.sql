-- Role a session was issued for (CLIENT in the passenger app, DRIVER in the
-- driver app): one account can be passenger and driver. NULL = account role.
ALTER TABLE "refresh_token_families" ADD COLUMN IF NOT EXISTS "role" VARCHAR(20);
