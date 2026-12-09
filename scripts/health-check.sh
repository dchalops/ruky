#!/bin/bash

# =============================================================================
# Ruky - Health Check Script
# =============================================================================
# Checks the health of all Ruky services and infrastructure components.
#
# Usage:
#   ./scripts/health-check.sh
#
# Exit codes:
#   0 - All services healthy
#   1 - One or more services unhealthy
# =============================================================================

BOLD='\033[1m'
GREEN='\033[0;32m'
RED='\033[0;31m'
NC='\033[0m'

echo -e "${BOLD}Checking service health...${NC}\n"

declare -A SERVICES
SERVICES=(
  ["auth-service"]="http://localhost:3001/api/v1/health"
  ["user-service"]="http://localhost:3002/health"
  ["catalog-service"]="http://localhost:3003/api/v1/health"
  ["booking-service"]="http://localhost:3004/health"
  ["matching-service"]="http://localhost:3005/health"
  ["pricing-service"]="http://localhost:3006/health"
  ["location-service"]="http://localhost:3007/health"
  ["payment-service"]="http://localhost:3009/api/v1/health"
  ["rating-service"]="http://localhost:3010/api/v1/health"
  ["notification-service"]="http://localhost:3011/api/v1/health"
  ["admin-bff"]="http://localhost:3012/api/v1/health"
  ["dispatch-service"]="http://localhost:3008/health"
  ["kong"]="http://localhost:8001/status"
  ["rabbitmq"]="http://localhost:15672"
)

HEALTHY=0
UNHEALTHY=0

for svc in $(echo "${!SERVICES[@]}" | tr ' ' '\n' | sort); do
  URL=${SERVICES[$svc]}
  STATUS=$(curl -s -o /dev/null -w "%{http_code}" --connect-timeout 3 "$URL" 2>/dev/null || echo "000")

  if [ "$STATUS" -ge 200 ] && [ "$STATUS" -lt 400 ]; then
    echo -e "  ${GREEN}✓${NC} ${svc} (${STATUS})"
    ((HEALTHY++))
  else
    echo -e "  ${RED}✗${NC} ${svc} (${STATUS})"
    ((UNHEALTHY++))
  fi
done

TOTAL=$((HEALTHY + UNHEALTHY))
echo -e "\n${BOLD}Results: ${GREEN}${HEALTHY}/${TOTAL} healthy${NC}"

if [ $UNHEALTHY -gt 0 ]; then
  echo -e "${RED}${UNHEALTHY} service(s) unhealthy${NC}"
  exit 1
fi
