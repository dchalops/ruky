#!/usr/bin/env bash
# ============================================================
# RUKY — Datos de prueba de unidades (choferes + vehículos con foto)
#
# Deja lista la reserva con selector de asientos en la app del pasajero:
# conductores ACTIVOS con KYC aprobado, calificación y foto, cada uno con su
# vehículo (foto, color, placa). Ver la tabla UNITS más abajo.
#   - fotos reales de vehículos (Wikimedia Commons, licencias libres; ver
#     scripts/seed-assets/CREDITS.md) → catalog-service /uploads/vehicles/* (vía Kong)
#   - avatares → user-service /api/v1/users/avatars/*
# Los vehículos nuevos no tienen categoría: matching los ofrece en cualquier
# ruta. capacidad = pasajeros sin el chofer: 4 → auto de 5 asientos,
# 6 → van de 7 asientos (PBN-5502).
#
# Idempotente. Requiere el stack de Docker levantado (make up), migraciones
# (make migrate) y el seed de catalog (make seed lo ejecuta después).
#
# Uso: bash scripts/seed-demo-units.sh
# ============================================================
set -euo pipefail
# Git Bash (Windows) no debe convertir rutas de contenedor como /app/uploads.
export MSYS_NO_PATHCONV=1

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ASSETS="$SCRIPT_DIR/seed-assets"
# docker.exe en Windows necesita la ruta del host en formato Windows.
if command -v cygpath >/dev/null 2>&1; then ASSETS="$(cygpath -m "$ASSETS")"; fi
PG=ruky-postgres

psql_db() { docker exec -i "$PG" psql -U ruky -d "$1" -v ON_ERROR_STOP=1 -q; }
psql_val() { echo "$2" | docker exec -i "$PG" psql -U ruky -d "$1" -tA; }

# n|nombre|apellido|teléfono|email|licencia|vence|rating|viajes|placa|marca|modelo|año|color|capacidad
UNITS=(
  "1|Juan|Pérez|+593992222222|conductor.test@ruky.com|EC-1712345678|2029-06-30|4.85|214|PBA-1234|Toyota|Corolla|2023|Gris|4"
  "2|Carlos|Mena|+593993333333|carlos.mena@ruky.com|EC-1723456789|2028-03-31|4.70|101|PBA-5678|Kia|Sportage|2024|Gris|4"
  "3|Lucía|Andrade|+593994444444|lucia.andrade@ruky.com|EC-1734567890|2030-01-31|4.95|343|QWE-543|Mazda|CX-5|2022|Rojo|4"
  "4|Andrés|Villacís|+593996666601|andres.villacis@ruky.com|EC-1745678901|2029-09-30|4.80|187|PCD-2045|Chevrolet|Sail|2021|Plata|4"
  "5|María José|Cevallos|+593996666602|mariajose.cevallos@ruky.com|EC-1756789012|2028-11-30|4.90|256|PBX-7731|Nissan|Sentra|2022|Negro|4"
  "6|Esteban|Salazar|+593996666603|esteban.salazar@ruky.com|EC-1767890123|2030-05-31|4.65|74|PCH-1188|Suzuki|Vitara|2023|Azul|4"
  "7|Paola|Guerrero|+593996666604|paola.guerrero@ruky.com|EC-1778901234|2029-02-28|4.88|129|PDA-3390|Renault|Duster|2022|Verde|4"
  "8|Fernando|Ortiz|+593996666605|fernando.ortiz@ruky.com|EC-1789012345|2031-07-31|4.92|412|PBN-5502|Kia|Carnival|2024|Blanco|6"
)

driver_id() { printf 'd0000000-0000-4000-8000-%012d' "$1"; }
photo_of() { echo "seed-$(echo "$1" | tr '[:upper:]' '[:lower:]').jpg"; }

docker exec ruky-catalog-service mkdir -p /app/uploads/vehicles
docker exec ruky-user-service mkdir -p /app/uploads/avatars

for row in "${UNITS[@]}"; do
  IFS='|' read -r n first last phone email lic lic_exp rating trips plate brand model year color cap <<<"$row"
  id=$(driver_id "$n")
  avatar="/api/v1/users/avatars/seed-driver-$n.jpg"
  # ?v=2 → las apps no reutilizan en caché las ilustraciones anteriores.
  photo="/uploads/vehicles/$(photo_of "$plate")?v=2"
  echo "→ $first $last ($plate $brand $model)"

  psql_db auth_db <<SQL
INSERT INTO users (id, phone, email, first_name, last_name, role, status, avatar_url, updated_at)
VALUES ('$id', '$phone', '$email', '$first', '$last', 'DRIVER', 'ACTIVE', '$avatar', NOW())
ON CONFLICT (id) DO UPDATE SET first_name = EXCLUDED.first_name, last_name = EXCLUDED.last_name,
  role = 'DRIVER', status = 'ACTIVE', avatar_url = EXCLUDED.avatar_url, updated_at = NOW();
SQL

  # Existing seeded vehicles keep their category; new ones have none (any route).
  psql_db catalog_db <<SQL
INSERT INTO vehicles (plate, brand, model, year, color, capacity, driver_id, status, photo_url, updated_at)
VALUES ('$plate', '$brand', '$model', $year, '$color', $cap, '$id', 'ACTIVE', '$photo', NOW())
ON CONFLICT (plate) DO UPDATE SET driver_id = EXCLUDED.driver_id, status = 'ACTIVE',
  brand = EXCLUDED.brand, model = EXCLUDED.model, year = EXCLUDED.year, color = EXCLUDED.color,
  capacity = EXCLUDED.capacity, photo_url = EXCLUDED.photo_url, updated_at = NOW();
SQL
  vid=$(psql_val catalog_db "SELECT id FROM vehicles WHERE plate='$plate'")

  psql_db user_db <<SQL
INSERT INTO driver_profiles (id, first_name, last_name, phone, email, avatar_url, license_number, license_expiry,
                             vehicle_id, rating, rating_count, total_trips, status, account_status, updated_at)
VALUES ('$id', '$first', '$last', '$phone', '$email', '$avatar', '$lic', '$lic_exp',
        '$vid', $rating, $((trips - 2)), $trips, 'OFFLINE', 'ACTIVE', NOW())
ON CONFLICT (id) DO UPDATE SET first_name = EXCLUDED.first_name, last_name = EXCLUDED.last_name,
  avatar_url = EXCLUDED.avatar_url, vehicle_id = EXCLUDED.vehicle_id, rating = EXCLUDED.rating,
  rating_count = EXCLUDED.rating_count, total_trips = EXCLUDED.total_trips, account_status = 'ACTIVE', updated_at = NOW();
INSERT INTO kyc_records (user_id, status, note) VALUES ('$id', 'APPROVED', 'Datos de prueba')
ON CONFLICT (user_id) DO UPDATE SET status = 'APPROVED';
-- Suscripción mensual pagada para el mes en curso (hora de Quito): app habilitada.
INSERT INTO driver_subscription_payments (driver_id, period, amount, method, note)
VALUES ('$id', to_char(now() AT TIME ZONE 'America/Guayaquil', 'YYYY-MM'), 25.00, 'CASH', 'Datos de prueba')
ON CONFLICT (driver_id, period) DO NOTHING;
UPDATE driver_profiles
SET subscription_paid_through = to_char(now() AT TIME ZONE 'America/Guayaquil', 'YYYY-MM')
WHERE id = '$id' AND (subscription_paid_through IS NULL
  OR subscription_paid_through < to_char(now() AT TIME ZONE 'America/Guayaquil', 'YYYY-MM'));
SQL

  docker cp "$ASSETS/$(photo_of "$plate")" "ruky-catalog-service:/app/uploads/vehicles/$(photo_of "$plate")" >/dev/null
  docker cp "$ASSETS/seed-driver-$n.jpg" "ruky-user-service:/app/uploads/avatars/seed-driver-$n.jpg" >/dev/null
done

# La van de 7 asientos atiende las rutas Estándar (MM-01/MM-02): matching
# prefiere vehículos de la categoría de la ruta y, entre ellos, los de más asientos.
psql_db catalog_db <<'SQL'
UPDATE vehicles SET category_id = (SELECT id FROM service_categories WHERE name = 'Estándar')
WHERE plate = 'PBN-5502';
SQL

echo "✓ ${#UNITS[@]} unidades de prueba listas"
