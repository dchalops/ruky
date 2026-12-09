-- Blood type (optional, editable from the apps' profile): O+ O- A+ A- B+ B- AB+ AB-
ALTER TABLE "client_profiles" ADD COLUMN IF NOT EXISTS "blood_type" VARCHAR(3);
ALTER TABLE "driver_profiles" ADD COLUMN IF NOT EXISTS "blood_type" VARCHAR(3);
