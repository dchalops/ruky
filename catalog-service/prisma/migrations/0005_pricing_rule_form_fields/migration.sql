-- Pricing-rule fields edited in admin-web that were not persisted before:
--   shared routes  → occupancy multipliers (1, 2, 3, 4+ expected passengers)
--   private rides  → category multiplier, night surcharge (% of fare) and airport fee
-- pricing-service reads them through /api/v1/internal/routes/:id/pricing-rule
-- and /api/v1/internal/pricing-rules/private.
ALTER TABLE "pricing_rules"
    ADD COLUMN IF NOT EXISTS "occupancy_multipliers" JSONB,
    ADD COLUMN IF NOT EXISTS "category_multiplier" DECIMAL(4,2) NOT NULL DEFAULT 1.00,
    ADD COLUMN IF NOT EXISTS "night_surcharge_pct" DECIMAL(5,4) NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS "airport_fee" DECIMAL(10,2) NOT NULL DEFAULT 0;

-- Airports where the private-ride airport fee applies (origin or destination
-- within radiusKm of the point). Editable from admin settings.
INSERT INTO "system_parameters" ("key", "value", "description", "updated_at")
VALUES (
    'AIRPORT_ZONES',
    '[{"name":"Aeropuerto Internacional Mariscal Sucre (UIO)","lat":-0.1292,"lng":-78.3575,"radiusKm":2.5}]',
    'Aeropuertos con recargo en viajes privados: JSON [{name, lat, lng, radiusKm}]',
    now()
)
ON CONFLICT ("key") DO NOTHING;
