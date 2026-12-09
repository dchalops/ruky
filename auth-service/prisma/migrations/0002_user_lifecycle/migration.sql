-- Account lifecycle mirrored from user-service events (user.events exchange).
ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "deletion_requested_at" TIMESTAMPTZ;
ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "anonymized_at" TIMESTAMPTZ;
