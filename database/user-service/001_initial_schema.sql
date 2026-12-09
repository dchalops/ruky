-- ============================================================
-- RUKY — user-service — schema V001 (reference copy)
-- SOURCE OF TRUTH: user-service/prisma/migrations/20261117000000_init/migration.sql
-- (applied by `prisma migrate deploy` on container start / make migrate).
-- Keep this file identical to that migration.
-- ============================================================

-- ============================================================
-- RUKY — user-service — initial migration
-- Database: user_db | PostgreSQL 16 + PostGIS (postgis/postgis:16-3.4)
--
-- Coordinates are stored as NUMERIC lat/lng columns (written by Prisma) and
-- mirrored into STORED generated PostGIS geometry columns used only for
-- spatial indexes / queries.
-- ============================================================

CREATE EXTENSION IF NOT EXISTS "pgcrypto";
CREATE EXTENSION IF NOT EXISTS "postgis";

-- Reusable trigger: keep updated_at fresh for raw SQL updates too.
CREATE OR REPLACE FUNCTION set_updated_at()
RETURNS TRIGGER AS $$
BEGIN
    NEW.updated_at = NOW();
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- ─── Enums ────────────────────────────────────────────────────
CREATE TYPE "driver_doc_type" AS ENUM (
    'LICENSE', 'ID_CARD', 'VEHICLE_REGISTRATION', 'INSURANCE', 'CRIMINAL_RECORD', 'PHOTO',
    'SOAT', 'TECHNICAL_INSPECTION', 'ID_FRONT', 'ID_BACK', 'SELFIE_KYC'
);
CREATE TYPE "doc_review_status"    AS ENUM ('PENDING', 'APPROVED', 'REJECTED');
CREATE TYPE "driver_online_status" AS ENUM ('OFFLINE', 'ONLINE', 'ON_TRIP', 'ON_BREAK');
CREATE TYPE "payment_gateway"      AS ENUM ('STRIPE', 'MERCADOPAGO', 'CULQI', 'NIUBIZ');
CREATE TYPE "kyc_status"           AS ENUM ('PENDING', 'APPROVED', 'REJECTED');

-- ─── client_profiles ──────────────────────────────────────────
CREATE TABLE "client_profiles" (
    "id"                      UUID          NOT NULL,
    "first_name"              VARCHAR(100)  NOT NULL DEFAULT '',
    "last_name"               VARCHAR(100)  NOT NULL DEFAULT '',
    "phone"                   VARCHAR(20)   NOT NULL DEFAULT '',
    "email"                   VARCHAR(255),
    "avatar_url"              VARCHAR(500),
    "bio"                     VARCHAR(500),
    "notification_push_token" VARCHAR(300),
    "push_platform"           VARCHAR(10),
    "rating_as_client"        DECIMAL(3,2)  NOT NULL DEFAULT 5.00,
    "rating_count"            INTEGER       NOT NULL DEFAULT 0,
    "total_trips"             INTEGER       NOT NULL DEFAULT 0,
    "account_status"          VARCHAR(30)   NOT NULL DEFAULT 'ACTIVE',
    "identity_synced_at"      TIMESTAMPTZ,
    "deletion_requested_at"   TIMESTAMPTZ,
    "anonymized_at"           TIMESTAMPTZ,
    "created_at"              TIMESTAMPTZ   NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at"              TIMESTAMPTZ   NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "client_profiles_pkey" PRIMARY KEY ("id")
);
COMMENT ON TABLE client_profiles IS 'Extended client profile — PK = users.id from auth-service; first/last name, phone and email are a local copy of auth identity';

CREATE INDEX "client_profiles_deletion_requested_at_idx" ON "client_profiles"("deletion_requested_at");
CREATE TRIGGER trg_client_profiles_updated_at
    BEFORE UPDATE ON client_profiles FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- ─── driver_profiles ──────────────────────────────────────────
CREATE TABLE "driver_profiles" (
    "id"                      UUID                   NOT NULL,
    "first_name"              VARCHAR(100)           NOT NULL DEFAULT '',
    "last_name"               VARCHAR(100)           NOT NULL DEFAULT '',
    "phone"                   VARCHAR(20)            NOT NULL DEFAULT '',
    "email"                   VARCHAR(255),
    "avatar_url"              VARCHAR(500),
    "bio"                     VARCHAR(500),
    "license_number"          VARCHAR(30),
    "license_expiry"          DATE,
    "vehicle_id"              UUID,
    "rating"                  DECIMAL(3,2)           NOT NULL DEFAULT 5.00,
    "rating_count"            INTEGER                NOT NULL DEFAULT 0,
    "total_trips"             INTEGER                NOT NULL DEFAULT 0,
    "balance"                 DECIMAL(14,4)          NOT NULL DEFAULT 0,
    "status"                  "driver_online_status" NOT NULL DEFAULT 'OFFLINE',
    "online_since"            TIMESTAMPTZ,
    "last_latitude"           DECIMAL(9,6),
    "last_longitude"          DECIMAL(9,6),
    "last_location"           geometry(Point, 4326) GENERATED ALWAYS AS (
        CASE WHEN "last_latitude" IS NULL OR "last_longitude" IS NULL THEN NULL
             ELSE ST_SetSRID(ST_MakePoint("last_longitude"::double precision, "last_latitude"::double precision), 4326)
        END
    ) STORED,
    "last_seen_at"            TIMESTAMPTZ,
    "notification_push_token" VARCHAR(300),
    "push_platform"           VARCHAR(10),
    "account_status"          VARCHAR(30)            NOT NULL DEFAULT 'ACTIVE',
    "identity_synced_at"      TIMESTAMPTZ,
    "deletion_requested_at"   TIMESTAMPTZ,
    "anonymized_at"           TIMESTAMPTZ,
    "created_at"              TIMESTAMPTZ            NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at"              TIMESTAMPTZ            NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "driver_profiles_pkey" PRIMARY KEY ("id")
);
COMMENT ON TABLE driver_profiles IS 'Extended driver profile — PK = users.id from auth-service';
COMMENT ON COLUMN driver_profiles.vehicle_id IS 'Cached id of the vehicle assigned in catalog-service (vehicles.driver_id)';
COMMENT ON COLUMN driver_profiles.status IS 'Operational status: OFFLINE, ONLINE, ON_TRIP, ON_BREAK';

CREATE INDEX "driver_profiles_status_idx" ON "driver_profiles"("status");
CREATE INDEX "driver_profiles_deletion_requested_at_idx" ON "driver_profiles"("deletion_requested_at");
CREATE INDEX "idx_dp_last_location" ON "driver_profiles" USING GIST ("last_location");
CREATE TRIGGER trg_driver_profiles_updated_at
    BEFORE UPDATE ON driver_profiles FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- ─── driver_documents ─────────────────────────────────────────
CREATE TABLE "driver_documents" (
    "id"          UUID                NOT NULL DEFAULT gen_random_uuid(),
    "driver_id"   UUID                NOT NULL,
    "type"        "driver_doc_type"   NOT NULL,
    "file_url"    VARCHAR(500)        NOT NULL,
    "storage_key" VARCHAR(300)        NOT NULL,
    "mime_type"   VARCHAR(100)        NOT NULL,
    "size_bytes"  INTEGER             NOT NULL,
    "expiry_date" DATE,
    "status"      "doc_review_status" NOT NULL DEFAULT 'PENDING',
    "reviewed_by" UUID,
    "review_note" VARCHAR(500),
    "uploaded_at" TIMESTAMPTZ         NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "reviewed_at" TIMESTAMPTZ,
    CONSTRAINT "driver_documents_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "driver_documents_driver_id_fkey" FOREIGN KEY ("driver_id")
        REFERENCES "driver_profiles"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
COMMENT ON COLUMN driver_documents.file_url IS 'Authenticated download path served by user-service (never a public URL: PII)';
COMMENT ON COLUMN driver_documents.storage_key IS 'Relative path inside the upload volume';

CREATE INDEX "driver_documents_driver_id_type_uploaded_at_idx" ON "driver_documents"("driver_id", "type", "uploaded_at");
CREATE INDEX "idx_dd_status_pending" ON "driver_documents"("status") WHERE "status" = 'PENDING';

-- ─── emergency_contacts ───────────────────────────────────────
CREATE TABLE "emergency_contacts" (
    "id"           UUID         NOT NULL DEFAULT gen_random_uuid(),
    "user_id"      UUID         NOT NULL,
    "name"         VARCHAR(150) NOT NULL,
    "phone"        VARCHAR(20)  NOT NULL,
    "relationship" VARCHAR(50),
    "is_primary"   BOOLEAN      NOT NULL DEFAULT false,
    "created_at"   TIMESTAMPTZ  NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at"   TIMESTAMPTZ  NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "emergency_contacts_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "emergency_contacts_user_id_idx" ON "emergency_contacts"("user_id");
CREATE TRIGGER trg_emergency_contacts_updated_at
    BEFORE UPDATE ON emergency_contacts FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- ─── favorite_locations ───────────────────────────────────────
CREATE TABLE "favorite_locations" (
    "id"         UUID         NOT NULL DEFAULT gen_random_uuid(),
    "user_id"    UUID         NOT NULL,
    "label"      VARCHAR(50)  NOT NULL,
    "address"    TEXT         NOT NULL,
    "latitude"   DECIMAL(9,6) NOT NULL,
    "longitude"  DECIMAL(9,6) NOT NULL,
    "geo"        geometry(Point, 4326) GENERATED ALWAYS AS (
        ST_SetSRID(ST_MakePoint("longitude"::double precision, "latitude"::double precision), 4326)
    ) STORED,
    "created_at" TIMESTAMPTZ  NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "favorite_locations_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "favorite_locations_user_id_idx" ON "favorite_locations"("user_id");
CREATE INDEX "idx_fl_geo" ON "favorite_locations" USING GIST ("geo");

-- ─── payment_method_tokens ────────────────────────────────────
CREATE TABLE "payment_method_tokens" (
    "id"         UUID              NOT NULL DEFAULT gen_random_uuid(),
    "user_id"    UUID              NOT NULL,
    "gateway"    "payment_gateway" NOT NULL,
    "token"      TEXT              NOT NULL,
    "last4"      VARCHAR(4),
    "brand"      VARCHAR(20),
    "exp_month"  SMALLINT,
    "exp_year"   SMALLINT,
    "is_default" BOOLEAN           NOT NULL DEFAULT false,
    "created_at" TIMESTAMPTZ       NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deleted_at" TIMESTAMPTZ,
    CONSTRAINT "payment_method_tokens_pkey" PRIMARY KEY ("id")
);
COMMENT ON TABLE payment_method_tokens IS 'Gateway tokens only — the PAN is never stored';
CREATE INDEX "payment_method_tokens_user_id_idx" ON "payment_method_tokens"("user_id");

-- ─── kyc_records ──────────────────────────────────────────────
CREATE TABLE "kyc_records" (
    "id"          UUID         NOT NULL DEFAULT gen_random_uuid(),
    "user_id"     UUID         NOT NULL,
    "status"      "kyc_status" NOT NULL DEFAULT 'PENDING',
    "reviewed_by" UUID,
    "note"        TEXT,
    "created_at"  TIMESTAMPTZ  NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at"  TIMESTAMPTZ  NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "kyc_records_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "kyc_records_user_id_fkey" FOREIGN KEY ("user_id")
        REFERENCES "driver_profiles"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "kyc_records_user_id_key" ON "kyc_records"("user_id");
CREATE INDEX "idx_kyc_pending" ON "kyc_records"("status") WHERE "status" = 'PENDING';
CREATE TRIGGER trg_kyc_records_updated_at
    BEFORE UPDATE ON kyc_records FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- ─── pii_access_log ───────────────────────────────────────────
CREATE TABLE "pii_access_log" (
    "id"          UUID         NOT NULL DEFAULT gen_random_uuid(),
    "user_id"     UUID         NOT NULL,
    "accessed_by" UUID         NOT NULL,
    "resource"    VARCHAR(100) NOT NULL,
    "action"      VARCHAR(20)  NOT NULL,
    "ip_address"  VARCHAR(45),
    "created_at"  TIMESTAMPTZ  NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "pii_access_log_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "pii_access_log_user_id_created_at_idx" ON "pii_access_log"("user_id", "created_at");

-- ─── processed_events (consumer idempotency) ──────────────────
CREATE TABLE "processed_events" (
    "event_key"    VARCHAR(200) NOT NULL,
    "processed_at" TIMESTAMPTZ  NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "processed_events_pkey" PRIMARY KEY ("event_key")
);
