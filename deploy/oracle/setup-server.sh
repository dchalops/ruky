#!/usr/bin/env bash
# ─────────────────────────────────────────────────────────────────────
# Prepara un servidor Ubuntu 22.04/24.04 (Oracle Cloud Always Free, ARM)
# y levanta Ruky. Ejecutar en el servidor, dentro de la carpeta del
# proyecto copiada (ver docs/MANUAL_DEPLOY_CLOUD.md):
#
#   bash deploy/oracle/setup-server.sh
#
# Es idempotente: se puede volver a ejecutar para actualizar.
# ─────────────────────────────────────────────────────────────────────
set -euo pipefail
cd "$(dirname "$0")/../.."
ENV_FILE=deploy/oracle/.env.prod
COMPOSE="docker compose -f docker-compose.yml -f deploy/oracle/docker-compose.prod.yml --env-file $ENV_FILE"

echo "==> 1/6 Docker"
if ! command -v docker >/dev/null; then
  curl -fsSL https://get.docker.com | sudo sh
  sudo usermod -aG docker "$USER"
  echo "Docker instalado. Cierra la sesión SSH, vuelve a entrar y ejecuta de nuevo este script."
  exit 0
fi

echo "==> 2/6 Swap de 4 GB (holgura para compilar las imágenes)"
if ! swapon --show | grep -q /swapfile; then
  sudo fallocate -l 4G /swapfile && sudo chmod 600 /swapfile
  sudo mkswap /swapfile && sudo swapon /swapfile
  echo '/swapfile none swap sw 0 0' | sudo tee -a /etc/fstab >/dev/null
fi

echo "==> 3/6 Firewall del sistema (las imágenes Ubuntu de Oracle bloquean todo salvo SSH)"
for port in 80 443; do
  if ! sudo iptables -C INPUT -p tcp --dport "$port" -j ACCEPT 2>/dev/null; then
    sudo iptables -I INPUT -m state --state NEW -p tcp --dport "$port" -j ACCEPT
  fi
done
sudo DEBIAN_FRONTEND=noninteractive apt-get install -y iptables-persistent >/dev/null 2>&1 || true
sudo netfilter-persistent save >/dev/null 2>&1 || true

echo "==> 4/6 Variables de producción"
if [ ! -f "$ENV_FILE" ]; then
  cp deploy/oracle/.env.prod.example "$ENV_FILE"
  IP=$(curl -fsS https://api.ipify.org || echo "1.2.3.4")
  DASHED=${IP//./-}
  sed -i "s/^API_DOMAIN=.*/API_DOMAIN=api.${DASHED}.sslip.io/" "$ENV_FILE"
  sed -i "s/^ADMIN_DOMAIN=.*/ADMIN_DOMAIN=admin.${DASHED}.sslip.io/" "$ENV_FILE"
  for key in JWT_ACCESS_SECRET JWT_REFRESH_SECRET INTERNAL_API_KEY; do
    sed -i "s/^${key}=.*/${key}=$(openssl rand -hex 32)/" "$ENV_FILE"
  done
  echo "Se creó $ENV_FILE con secretos aleatorios y dominios sslip.io para $IP."
  echo "Edita ACME_EMAIL (y los proveedores si los tienes) y vuelve a ejecutar."
  exit 0
fi
grep -q '^ACME_EMAIL=tu-correo' "$ENV_FILE" && { echo "Completa ACME_EMAIL en $ENV_FILE"; exit 1; }

echo "==> 5/6 Construir y levantar (la primera vez tarda 15-30 min en ARM)"
$COMPOSE up -d --build

echo "==> 6/6 Migraciones y datos iniciales"
# Los servicios NestJS aplican sus migraciones Prisma al arrancar. Las de los
# servicios Go se ejecutan con psql dentro del contenedor de la base (el
# script lo hace solo si el servidor no tiene psql). Los seeds de Prisma
# corren dentro de cada contenedor: no hace falta Node en el servidor.
sleep 30
bash scripts/run-migrations.sh 2>&1 | grep -vi "prisma" || true
for svc in auth-service catalog-service notification-service user-service payment-service; do
  docker exec "ruky-$svc" npx prisma db seed >/dev/null 2>&1 \
    && echo "  ✓ seed $svc" || echo "  (sin seed o ya aplicado) $svc"
done
bash scripts/seed-demo-units.sh || true   # datos de prueba: conductores y unidades
bash scripts/seed-demo-ads.sh || true     # anuncios de ejemplo (Publicidad)

# shellcheck disable=SC1090
. "$ENV_FILE"
echo
echo "Listo:"
echo "  API para las apps: https://${API_DOMAIN}"
echo "  Panel:             https://${ADMIN_DOMAIN}"
echo "Estado: $COMPOSE ps"
