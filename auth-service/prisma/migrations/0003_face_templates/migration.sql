-- Face login (replaces SMS OTP for passengers and drivers).
CREATE TABLE IF NOT EXISTS "face_templates" (
    "user_id" UUID NOT NULL,
    "embedding" BYTEA NOT NULL,
    "model_version" VARCHAR(40) NOT NULL,
    "photo" BYTEA NOT NULL,
    "enrolled_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "last_verified_at" TIMESTAMPTZ,
    CONSTRAINT "face_templates_pkey" PRIMARY KEY ("user_id")
);

DO $$ BEGIN
  ALTER TABLE "face_templates" ADD CONSTRAINT "face_templates_user_id_fkey"
    FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
