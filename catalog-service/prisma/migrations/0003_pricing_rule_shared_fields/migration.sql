-- Pricing rules: scope (mode + route) and shared-route parameters used by
-- pricing-service (GET /api/v1/internal/routes/:routeId/pricing-rule).
CREATE TYPE "PricingMode" AS ENUM ('SHARED', 'PRIVATE');

ALTER TABLE "pricing_rules"
    ADD COLUMN "mode" "PricingMode" NOT NULL DEFAULT 'SHARED',
    ADD COLUMN "route_id" UUID,
    ADD COLUMN "per_stop_fee" DECIMAL(10,4) NOT NULL DEFAULT 0,
    ADD COLUMN "holiday_multiplier" DECIMAL(4,2) NOT NULL DEFAULT 1.30,
    ADD COLUMN "peak_hours" JSONB,
    ADD COLUMN "platform_pct" DECIMAL(5,4);

CREATE INDEX "pricing_rules_mode_route_id_status_idx" ON "pricing_rules"("mode", "route_id", "status");

ALTER TABLE "pricing_rules" ADD CONSTRAINT "pricing_rules_route_id_fkey"
    FOREIGN KEY ("route_id") REFERENCES "routes"("id") ON DELETE CASCADE ON UPDATE CASCADE;
