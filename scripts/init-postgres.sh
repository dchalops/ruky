#!/bin/bash
set -e

# =============================================================================
# Ruky - PostgreSQL Initialization Script
# =============================================================================
# This script is designed to run as a docker-entrypoint-initdb.d script.
# It creates all databases required by Ruky microservices and enables
# necessary extensions.
# =============================================================================

DATABASES=(
  auth_db
  user_db
  catalog_db
  booking_db
  matching_db
  pricing_db
  dispatch_db
  notification_db
  payment_db
  rating_db
)

for db in "${DATABASES[@]}"; do
  echo "Creating database: $db"
  psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname postgres <<-EOSQL
    CREATE DATABASE $db;
    GRANT ALL PRIVILEGES ON DATABASE $db TO $POSTGRES_USER;
EOSQL
done

# Enable UUID extension for all databases
for db in "${DATABASES[@]}"; do
  echo "Enabling uuid-ossp for: $db"
  psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname "$db" <<-EOSQL
    CREATE EXTENSION IF NOT EXISTS "uuid-ossp";
EOSQL
done

echo "All databases created successfully!"
