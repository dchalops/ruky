-- Enable PostGIS
CREATE EXTENSION IF NOT EXISTS postgis;

-- Enums
CREATE TYPE "RouteStatus" AS ENUM ('ACTIVE', 'INACTIVE', 'DRAFT');
CREATE TYPE "VehicleStatus" AS ENUM ('ACTIVE', 'MAINTENANCE', 'RETIRED');
CREATE TYPE "DayOfWeek" AS ENUM ('MONDAY', 'TUESDAY', 'WEDNESDAY', 'THURSDAY', 'FRIDAY', 'SATURDAY', 'SUNDAY');
CREATE TYPE "PricingRuleStatus" AS ENUM ('ACTIVE', 'HISTORICAL', 'DRAFT');

-- service_categories
CREATE TABLE "service_categories" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "name" VARCHAR(60) NOT NULL,
    "description" VARCHAR(300),
    "icon" VARCHAR(60),
    "active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "service_categories_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "service_categories_name_key" ON "service_categories"("name");

-- routes
CREATE TABLE "routes" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "name" VARCHAR(120) NOT NULL,
    "description" VARCHAR(500),
    "origin_name" VARCHAR(100) NOT NULL,
    "destination_name" VARCHAR(100) NOT NULL,
    "distance_km" DOUBLE PRECISION,
    "estimated_duration_min" INTEGER,
    "category_id" UUID,
    "status" "RouteStatus" NOT NULL DEFAULT 'DRAFT',
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "routes_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "routes_status_idx" ON "routes"("status");
CREATE INDEX "routes_category_id_idx" ON "routes"("category_id");

-- route_polylines (PostGIS — not managed by Prisma)
CREATE TABLE "route_polylines" (
    "route_id" UUID NOT NULL,
    "polyline_encoded" TEXT,
    "geom" geography(LineString, 4326),
    "waypoints" geography(MultiPoint, 4326),
    "updated_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "route_polylines_pkey" PRIMARY KEY ("route_id")
);
CREATE INDEX "route_polylines_geom_idx" ON "route_polylines" USING GIST ("geom");

-- stops
CREATE TABLE "stops" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "route_id" UUID NOT NULL,
    "name" VARCHAR(120) NOT NULL,
    "sequence" INTEGER NOT NULL,
    "lat" DOUBLE PRECISION NOT NULL,
    "lng" DOUBLE PRECISION NOT NULL,
    "address" VARCHAR(300),
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "stops_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "stops_route_id_sequence_key" ON "stops"("route_id", "sequence");
CREATE INDEX "stops_route_id_idx" ON "stops"("route_id");

-- schedules
CREATE TABLE "schedules" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "route_id" UUID NOT NULL,
    "day_of_week" "DayOfWeek" NOT NULL,
    "departure_time" VARCHAR(5) NOT NULL,
    "arrival_time" VARCHAR(5) NOT NULL,
    "capacity" INTEGER NOT NULL DEFAULT 4,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "schedules_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "schedules_route_id_day_idx" ON "schedules"("route_id", "day_of_week");

-- schedule_exceptions
CREATE TABLE "schedule_exceptions" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "schedule_id" UUID NOT NULL,
    "date" DATE NOT NULL,
    "reason" VARCHAR(200),
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "schedule_exceptions_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "schedule_exceptions_schedule_date_key" ON "schedule_exceptions"("schedule_id", "date");

-- vehicles
CREATE TABLE "vehicles" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "plate" VARCHAR(10) NOT NULL,
    "brand" VARCHAR(50) NOT NULL,
    "model" VARCHAR(50) NOT NULL,
    "year" INTEGER NOT NULL,
    "color" VARCHAR(30) NOT NULL,
    "capacity" INTEGER NOT NULL DEFAULT 4,
    "category_id" UUID,
    "driver_id" UUID,
    "status" "VehicleStatus" NOT NULL DEFAULT 'ACTIVE',
    "photo_url" VARCHAR(500),
    "soat_expires_at" DATE,
    "rtm_expires_at" DATE,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "vehicles_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "vehicles_plate_key" ON "vehicles"("plate");
CREATE INDEX "vehicles_driver_id_idx" ON "vehicles"("driver_id");
CREATE INDEX "vehicles_status_idx" ON "vehicles"("status");

-- pricing_rules
CREATE TABLE "pricing_rules" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "rule_key" VARCHAR(80) NOT NULL,
    "name" VARCHAR(120) NOT NULL,
    "description" VARCHAR(500),
    "base_fare" DECIMAL(10,2) NOT NULL,
    "per_km_rate" DECIMAL(10,4) NOT NULL,
    "per_minute_rate" DECIMAL(10,4) NOT NULL,
    "minimum_fare" DECIMAL(10,2) NOT NULL,
    "currency" VARCHAR(3) NOT NULL DEFAULT 'USD',
    "version" INTEGER NOT NULL DEFAULT 1,
    "status" "PricingRuleStatus" NOT NULL DEFAULT 'ACTIVE',
    "valid_from" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "valid_to" TIMESTAMPTZ,
    "category_id" UUID,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "pricing_rules_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "pricing_rules_rule_key_version_key" ON "pricing_rules"("rule_key", "version");
CREATE INDEX "pricing_rules_rule_key_status_idx" ON "pricing_rules"("rule_key", "status");
CREATE INDEX "pricing_rules_category_id_idx" ON "pricing_rules"("category_id");

-- operating_zones (PostGIS geometry)
CREATE TABLE "operating_zones" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "name" VARCHAR(100) NOT NULL,
    "description" VARCHAR(300),
    "geom" geography(Polygon, 4326),
    "active" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "operating_zones_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "operating_zones_geom_idx" ON "operating_zones" USING GIST ("geom");

-- surge_zones (PostGIS geometry)
CREATE TABLE "surge_zones" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "name" VARCHAR(100) NOT NULL,
    "multiplier" DECIMAL(4,2) NOT NULL,
    "start_time" VARCHAR(5) NOT NULL,
    "end_time" VARCHAR(5) NOT NULL,
    "days_of_week" "DayOfWeek"[] NOT NULL,
    "geom" geography(Polygon, 4326),
    "active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "surge_zones_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "surge_zones_geom_idx" ON "surge_zones" USING GIST ("geom");

-- holidays
CREATE TABLE "holidays" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "name" VARCHAR(100) NOT NULL,
    "date" DATE NOT NULL,
    "recurring" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "holidays_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "holidays_date_key" ON "holidays"("date");

-- system_parameters
CREATE TABLE "system_parameters" (
    "key" VARCHAR(100) NOT NULL,
    "value" VARCHAR(500) NOT NULL,
    "description" VARCHAR(300),
    "updated_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "system_parameters_pkey" PRIMARY KEY ("key")
);

-- Foreign keys
ALTER TABLE "routes" ADD CONSTRAINT "routes_category_id_fkey"
    FOREIGN KEY ("category_id") REFERENCES "service_categories"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "route_polylines" ADD CONSTRAINT "route_polylines_route_id_fkey"
    FOREIGN KEY ("route_id") REFERENCES "routes"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "stops" ADD CONSTRAINT "stops_route_id_fkey"
    FOREIGN KEY ("route_id") REFERENCES "routes"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "schedules" ADD CONSTRAINT "schedules_route_id_fkey"
    FOREIGN KEY ("route_id") REFERENCES "routes"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "schedule_exceptions" ADD CONSTRAINT "schedule_exceptions_schedule_id_fkey"
    FOREIGN KEY ("schedule_id") REFERENCES "schedules"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Seed system parameters
INSERT INTO "system_parameters" ("key", "value", "description") VALUES
  ('max_booking_advance_days', '7', 'Máximo de días de anticipación para reservar'),
  ('min_booking_advance_minutes', '30', 'Mínimo de minutos antes de la salida para reservar'),
  ('cancellation_free_minutes', '60', 'Minutos antes de la salida para cancelar sin penalidad'),
  ('max_passengers_per_booking', '4', 'Máximo de pasajeros por reserva individual'),
  ('driver_arrival_timeout_minutes', '10', 'Timeout de llegada del conductor en minutos'),
  ('platform_fee_percentage', '15', 'Porcentaje de comisión de la plataforma'),
  ('default_currency', 'USD', 'Moneda por defecto');
