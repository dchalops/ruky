#!/bin/bash
set -e

# =============================================================================
# Ruky - Database Seeder
# =============================================================================
# Seeds all databases with initial/development data.
# Supports Prisma seed (NestJS services) and SQL seed files (Go services).
#
# Usage:
#   ./scripts/seed-all.sh
#
# Environment variables:
#   DB_HOST      - Database host (default: localhost)
#   DB_USER      - Database user (default: ruky)
#   DB_PASSWORD  - Database password (default: ruky_dev_2024)
# =============================================================================

BOLD='\033[1m'
GREEN='\033[0;32m'
YELLOW='\033[0;33m'
NC='\033[0m'

PROJECT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

echo -e "${BOLD}Seeding all databases...${NC}\n"

# NestJS services with seed scripts
SEED_SERVICES=(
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

declare -A SEED_DBS
SEED_DBS[auth-service]=auth_db
SEED_DBS[user-service]=user_db
SEED_DBS[catalog-service]=catalog_db
SEED_DBS[notification-service]=notification_db
SEED_DBS[payment-service]=payment_db
SEED_DBS[rating-service]=rating_db

for svc in "${SEED_SERVICES[@]}"; do
  echo -e "${YELLOW}→ Seeding ${svc}...${NC}"
  # Explicit per-service URL: don't depend on a local .env inside each service
  export DATABASE_URL="postgresql://${DB_USER}:${DB_PASSWORD}@${DB_HOST}:5432/${SEED_DBS[$svc]}"
  if [ -f "$PROJECT_ROOT/$svc/prisma/seed.ts" ] || [ -f "$PROJECT_ROOT/$svc/prisma/seed.js" ]; then
    (cd "$PROJECT_ROOT/$svc" && npx prisma db seed 2>&1) && \
      echo -e "${GREEN}  ✓ ${svc} seeded${NC}" || \
      echo -e "  ⚠ ${svc} seed not configured or failed"
  else
    echo -e "  Skipping (no seed file)"
  fi
done

# Go services - check for seed SQL files
unset DATABASE_URL
GO_SERVICES=(booking-service matching-service pricing-service location-service)

for svc in "${GO_SERVICES[@]}"; do
  SEED_FILE="$PROJECT_ROOT/$svc/seeds/seed.sql"
  if [ -f "$SEED_FILE" ]; then
    echo -e "${YELLOW}→ Seeding ${svc}...${NC}"
    # Determine port and db name
    case $svc in
      booking-service) PORT=5432; DB=booking_db;;
      matching-service) PORT=5432; DB=matching_db;;
      pricing-service) PORT=5432; DB=pricing_db;;
      location-service) PORT=5438; DB=location_db;;
    esac
    PGPASSWORD=$DB_PASSWORD psql -h $DB_HOST -p $PORT -U $DB_USER -d $DB -f "$SEED_FILE" 2>&1 && \
      echo -e "${GREEN}  ✓ ${svc} seeded${NC}" || \
      echo -e "  ⚠ ${svc} seed failed"
  fi
done

echo -e "\n${GREEN}${BOLD}Seeding complete!${NC}"
