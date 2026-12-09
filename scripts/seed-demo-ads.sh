#!/usr/bin/env bash
# ============================================================
# RUKY — Anuncios de ejemplo (panel → Publicidad) para pruebas.
# Negocios ficticios; imágenes en scripts/seed-assets/ads/. Idempotente.
# Uso: bash scripts/seed-demo-ads.sh   (incluido en make seed)
# ============================================================
set -euo pipefail
export MSYS_NO_PATHCONV=1
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ASSETS="$SCRIPT_DIR/seed-assets/ads"
if command -v cygpath >/dev/null 2>&1; then ASSETS="$(cygpath -m "$ASSETS")"; fi

# n|archivo|título|anunciante|ubicación|prioridad
ADS=(
  "1|ad-cafe.png|2x1 en capuchinos|Café del Centro|HOME_BANNER|30"
  "2|ad-gym.png|Primer mes al 50 %|FitZone Quito|HOME_BANNER|20"
  "3|ad-pizza.png|Envío gratis los martes|Pizzería Don Luigi|HOME_BANNER|10"
  "4|ad-taller.png|20 % en cambio de aceite|Lubricadora El Condado|DRIVER_HOME|20"
  "5|ad-seguro.png|Seguro vehicular desde \$15|Seguro Vial Plus|DRIVER_HOME|10"
)

docker exec ruky-catalog-service mkdir -p /app/uploads/vehicles
for row in "${ADS[@]}"; do
  IFS='|' read -r n file title advertiser placement priority <<<"$row"
  id=$(printf 'ad000000-0000-4000-8000-%012d' "$n")
  docker cp "$ASSETS/$file" "ruky-catalog-service:/app/uploads/vehicles/demo-$file" >/dev/null
  docker exec -i ruky-postgres psql -U ruky -d catalog_db -v ON_ERROR_STOP=1 -q <<SQL
INSERT INTO ads (id, title, advertiser, image_url, link_url, placement, priority, active, updated_at)
VALUES ('$id', '$title', '$advertiser', '/uploads/vehicles/demo-$file', NULL, '$placement', $priority, true, NOW())
ON CONFLICT (id) DO UPDATE SET title = EXCLUDED.title, advertiser = EXCLUDED.advertiser,
  image_url = EXCLUDED.image_url, placement = EXCLUDED.placement, priority = EXCLUDED.priority, updated_at = NOW();
SQL
  echo "  ✓ $advertiser ($placement)"
done
echo "✓ ${#ADS[@]} anuncios de ejemplo"
