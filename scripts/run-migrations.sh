#!/bin/bash
set -e

# =============================================================================
# Ruky - Migration Runner
# =============================================================================
# Runs database migrations for all services in dependency order.
# Supports Prisma (NestJS services) and golang-migrate (Go services).
#
# Usage:
#   ./scripts/run-migrations.sh
#
# Environment variables:
#   DB_HOST      - Database host (default: localhost)
#   DB_USER      - Database user (default: ruky)
#   DB_PASSWORD  - Database password (default: ruky_dev_2024)
#   DB_SSL       - SSL mode (default: disable)
# =============================================================================

BOLD='\033[1m'
GREEN='\033[0;32m'
YELLOW='\033[0;33m'
RED='\033[0;31m'
NC='\033[0m'

PROJECT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

echo -e "${BOLD}Running migrations for all services...${NC}\n"

# NestJS services with Prisma (run in dependency order)
PRISMA_SERVICES=(
  auth-service
  user-service
  catalog-service
  notification-service
  payment-service
  rating-service
)

DB_HOST="${DB_HOST:-localhost}"
DB_USER="${DB_USER:-ruky}"
DB_PASSWORD="${DB_PASSWORD:-ruky_dev_2024}"

# Database of each Prisma service (shared PostgreSQL instance on :5432)
declare -A PRISMA_DBS
PRISMA_DBS[auth-service]=auth_db
PRISMA_DBS[user-service]=user_db
PRISMA_DBS[catalog-service]=catalog_db
PRISMA_DBS[notification-service]=notification_db
PRISMA_DBS[payment-service]=payment_db
PRISMA_DBS[rating-service]=rating_db

for svc in "${PRISMA_SERVICES[@]}"; do
  echo -e "${YELLOW}→ Migrating ${svc}...${NC}"
  # Explicit per-service URL: don't depend on a local .env inside each service
  export DATABASE_URL="postgresql://${DB_USER}:${DB_PASSWORD}@${DB_HOST}:5432/${PRISMA_DBS[$svc]}"
  if [ -d "$PROJECT_ROOT/$svc/prisma/migrations" ] && ! command -v npx &> /dev/null; then
    # Servers without Node (e.g. production): run Prisma inside the service
    # container (it has its own DATABASE_URL). As root so it can install its engine.
    docker exec -u root "ruky-${svc}" npx prisma migrate deploy 2>&1 && \
      echo -e "${GREEN}  ✓ ${svc} migrated (in container)${NC}" || \
      echo -e "${RED}  ✗ ${svc} migration failed${NC}"
  elif [ -d "$PROJECT_ROOT/$svc/prisma/migrations" ]; then
    (cd "$PROJECT_ROOT/$svc" && npx prisma migrate deploy 2>&1) && \
      echo -e "${GREEN}  ✓ ${svc} migrated${NC}" || \
      echo -e "${RED}  ✗ ${svc} migration failed${NC}"
  elif [ -d "$PROJECT_ROOT/$svc/prisma" ]; then
    # No migration history yet: sync schema directly (non-destructive: fails instead of dropping data)
    (cd "$PROJECT_ROOT/$svc" && npx prisma db push --skip-generate 2>&1) && \
      echo -e "${GREEN}  ✓ ${svc} migrated${NC}" || \
      echo -e "${RED}  ✗ ${svc} migration failed${NC}"
  else
    echo -e "  Skipping (no prisma directory)"
  fi
done
unset DATABASE_URL

# Go services with SQL migrations (using golang-migrate or manual)
GO_SERVICES=(
  booking-service
  matching-service
  pricing-service
  dispatch-service
  location-service
)

DB_SSL="${DB_SSL:-disable}"

# Port mapping for Go services
declare -A DB_PORTS
DB_PORTS[booking-service]=5432
DB_PORTS[matching-service]=5432
DB_PORTS[pricing-service]=5432
DB_PORTS[dispatch-service]=5432
DB_PORTS[location-service]=5438

declare -A DB_NAMES
DB_NAMES[booking-service]=booking_db
DB_NAMES[matching-service]=matching_db
DB_NAMES[pricing-service]=pricing_db
DB_NAMES[dispatch-service]=dispatch_db
DB_NAMES[location-service]=location_db

# Runs one SQL file with ON_ERROR_STOP. Uses a local psql when available;
# otherwise runs psql inside the matching docker-compose DB container
# (5432 → ruky-postgres, 5438 → ruky-timescaledb), so `make migrate` works on
# machines without PostgreSQL client tools (e.g. Windows + Docker Desktop).
run_sql_file() {
  local port="$1" db="$2" file="$3"
  if command -v psql &> /dev/null; then
    PGPASSWORD=$DB_PASSWORD psql -v ON_ERROR_STOP=1 -q -h "$DB_HOST" -p "$port" -U "$DB_USER" -d "$db" -f "$file" >/dev/null
  else
    local container="ruky-postgres"
    [ "$port" = "5438" ] && container="ruky-timescaledb"
    docker exec -i -e PGPASSWORD="$DB_PASSWORD" "$container"       psql -v ON_ERROR_STOP=1 -q -U "$DB_USER" -d "$db" < "$file" >/dev/null
  fi
}

# Scalar query (same local-psql / container fallback as run_sql_file).
run_sql_scalar() {
  local port="$1" db="$2" sql="$3"
  if command -v psql &> /dev/null; then
    PGPASSWORD=$DB_PASSWORD psql -Atq -h "$DB_HOST" -p "$port" -U "$DB_USER" -d "$db" -c "$sql"
  else
    local container="ruky-postgres"
    [ "$port" = "5438" ] && container="ruky-timescaledb"
    docker exec -e PGPASSWORD="$DB_PASSWORD" "$container" psql -Atq -U "$DB_USER" -d "$db" -c "$sql"
  fi
}

# These services' 000001 migration only ALTERs the original schema in
# database/<svc>/001_initial_schema.sql. On a fresh database (new server) load
# that schema first, detected by one of its tables; otherwise 000001 fails with
# "relation ... does not exist" and the service runs with an empty database.
declare -A BASE_SCHEMA_TABLE
BASE_SCHEMA_TABLE[booking-service]=bookings
BASE_SCHEMA_TABLE[matching-service]=assignments
BASE_SCHEMA_TABLE[pricing-service]=fare_quotes

for svc in "${GO_SERVICES[@]}"; do
  echo -e "${YELLOW}→ Migrating ${svc}...${NC}"
  PORT=${DB_PORTS[$svc]}
  DB=${DB_NAMES[$svc]}
  MIGRATION_DIR="$PROJECT_ROOT/$svc/migrations"

  BASE_TABLE="${BASE_SCHEMA_TABLE[$svc]}"
  BASE_FILE="$PROJECT_ROOT/database/$svc/001_initial_schema.sql"
  if [ -n "$BASE_TABLE" ] && [ -f "$BASE_FILE" ]; then
    if [ "$(run_sql_scalar "$PORT" "$DB" "select to_regclass('public.$BASE_TABLE') is not null")" != "t" ]; then
      echo "  Loading base schema database/$svc/001_initial_schema.sql..."
      if ! run_sql_file "$PORT" "$DB" "$BASE_FILE"; then
        echo -e "${RED}  ✗ ${svc} base schema failed${NC}"
        continue
      fi
    fi
  fi

  if [ -d "$MIGRATION_DIR" ]; then
    DB_URL="postgres://${DB_USER}:${DB_PASSWORD}@${DB_HOST}:${PORT}/${DB}?sslmode=${DB_SSL}"

    if command -v migrate &> /dev/null; then
      migrate -path "$MIGRATION_DIR" -database "$DB_URL" up && \
        echo -e "${GREEN}  ✓ ${svc} migrated${NC}" || \
        echo -e "${RED}  ✗ ${svc} migration failed${NC}"
    else
      # Fallback: run SQL files directly with psql
      # Fallback: run SQL files in order. Migrations are written to be idempotent;
      # stop at the first failing statement and report it instead of hiding it.
      FAILED=""
      for f in $(ls "$MIGRATION_DIR"/*.up.sql 2>/dev/null | sort); do
        echo "  Running $(basename $f)..."
        if ! run_sql_file "$PORT" "$DB" "$f"; then
          FAILED="$(basename $f)"
          break
        fi
      done
      if [ -n "$FAILED" ]; then
        echo -e "${RED}  ✗ ${svc} migration failed at ${FAILED}${NC}"
      else
        echo -e "${GREEN}  ✓ ${svc} migrated (via psql)${NC}"
      fi
    fi
  else
    echo -e "  Skipping (no migrations directory)"
  fi
done

echo -e "\n${GREEN}${BOLD}All migrations complete!${NC}"
