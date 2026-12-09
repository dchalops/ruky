# Manual de Configuracion y Despliegue - Plataforma Ruky

## Tabla de Contenidos

1. [Prerequisitos](#1-prerequisitos)
2. [Estructura del Proyecto](#2-estructura-del-proyecto)
3. [Configuracion Inicial](#3-configuracion-inicial)
4. [Levantar en Desarrollo (Local)](#4-levantar-en-desarrollo-local)
5. [Levantar Servicios Individualmente](#5-levantar-servicios-individualmente)
6. [Stack de Monitoreo](#6-stack-de-monitoreo)
7. [Comandos Make Disponibles](#7-comandos-make-disponibles)
8. [Despliegue a Produccion (Kubernetes)](#8-despliegue-a-produccion-kubernetes)
9. [CI/CD (GitHub Actions)](#9-cicd-github-actions)
10. [Puertos y URLs de Acceso](#10-puertos-y-urls-de-acceso)
11. [Troubleshooting](#11-troubleshooting)

---

## 1. Prerequisitos

### Software requerido

| Herramienta       | Version minima | Para que se usa                    |
|-------------------|----------------|------------------------------------|
| Docker            | 25+            | Contenedores de todos los servicios|
| Docker Compose    | 2.24+          | Orquestacion multi-contenedor     |
| Go                | 1.22+          | Compilar servicios Go localmente   |
| Node.js           | 20 LTS         | Servicios NestJS y admin-web       |
| npm               | 10+            | Gestor de paquetes Node            |
| Flutter           | 3.24+          | Apps moviles (cliente y conductor) |
| Git               | 2.40+          | Control de versiones               |
| curl              | cualquiera     | Health checks                      |

### Software opcional

| Herramienta       | Para que se usa                        |
|-------------------|----------------------------------------|
| golang-migrate    | Migraciones Go (si no, usa psql)       |
| golangci-lint     | Linting de servicios Go                |
| psql              | Cliente PostgreSQL (para seeds/debug)  |
| kubectl           | Despliegue a Kubernetes                |
| aws-cli v2        | Acceso a EKS (produccion)              |
| gh (GitHub CLI)   | Pull requests y releases               |

### Recursos minimos de Docker

Asegurate de asignar suficientes recursos a Docker Desktop:

- **CPU**: 4 cores minimo (6 recomendado)
- **RAM**: 8 GB minimo (12 GB recomendado)
- **Disco**: 20 GB libres

En Docker Desktop: Settings > Resources > ajustar valores.

---

## 2. Estructura del Proyecto

```
Proyecto/
├── auth-service/           # NestJS - Autenticacion, JWT, OTP (puerto 3001)
├── catalog-service/        # NestJS - Rutas, paradas, categorias (puerto 3003)
├── booking-service/        # Go     - Reservas de viajes (puerto 3004)
├── matching-service/       # Go     - Asignacion conductor-pasajero (puerto 3005)
├── pricing-service/        # Go     - Tarifas dinamicas, surge (puerto 3006)
├── location-service/       # Go     - GPS en tiempo real (puerto 3007)
├── dispatch-service/       # Go     - Taxi privado on-demand (puerto 3008)
├── payment-service/        # NestJS - Stripe, pagos (puerto 3009)
├── rating-service/         # NestJS - Calificaciones (puerto 3010)
├── notification-service/   # NestJS - Push, SMS, email (puerto 3011)
├── admin-bff/              # NestJS - Backend for Frontend admin (puerto 3012)
├── admin-web/              # React  - Panel administrativo (puerto 5173)
├── ruky_app/               # Flutter - App pasajero
├── ruky_driver/            # Flutter - App conductor
├── kong/                   # Configuracion API Gateway
│   └── kong.yml
├── k8s/                    # Manifiestos Kubernetes
│   ├── base/               # Namespace, ConfigMap, Secret, Ingress
│   ├── infra/              # PostgreSQL, Redis, RabbitMQ, TimescaleDB
│   └── services/           # Deployments de cada microservicio
├── monitoring/             # Prometheus, Grafana, Loki
│   ├── prometheus/
│   ├── grafana/
│   ├── loki/
│   └── promtail/
├── scripts/                # Scripts de utilidad
│   ├── init-postgres.sh    # Crea las 9 bases de datos
│   ├── run-migrations.sh   # Ejecuta migraciones
│   ├── seed-all.sh         # Seeds de datos iniciales
│   └── health-check.sh     # Verifica salud de servicios
├── .github/workflows/      # CI/CD
│   ├── ci.yml              # Tests + lint en cada PR
│   ├── cd-staging.yml      # Deploy a staging (push a main)
│   └── cd-prod.yml         # Deploy a produccion (tags v*.*.*)
├── docker-compose.yml           # Orquestacion principal
├── docker-compose.monitoring.yml # Stack de monitoreo
├── Makefile                     # Comandos rapidos
└── .env.example                 # Variables de entorno
```

---

## 3. Configuracion Inicial

### Paso 1: Clonar el repositorio

```bash
git clone https://github.com/ruky-ec/ruky.git
cd ruky
```

### Paso 2: Crear archivo .env

```bash
cp .env.example .env
```

### Paso 3: Configurar variables de entorno

Edita `.env` con tus credenciales reales:

```env
# ─── TWILIO (SMS / OTP) ───
# El inicio de sesión usa el rostro: sin OTP_SMS_ENABLED=true no se envían SMS.
# Obtener en: https://console.twilio.com
TWILIO_ACCOUNT_SID=AC...
TWILIO_AUTH_TOKEN=...
TWILIO_PHONE_NUMBER=+1...

# ─── SENDGRID (Email) ───
# Obtener en: https://app.sendgrid.com/settings/api_keys
SENDGRID_API_KEY=SG...

# ─── FIREBASE (Push Notifications) ───
# Obtener en: https://console.firebase.google.com
FIREBASE_PROJECT_ID=ruky-xxxxx

# ─── STRIPE (Payments) ───
# Obtener en: https://dashboard.stripe.com/test/apikeys
STRIPE_SECRET_KEY=sk_test_...
STRIPE_WEBHOOK_SECRET=whsec_...

# ─── MAPBOX (Geocoding / Routing) ───
# Obtener en: https://account.mapbox.com/access-tokens/
MAPBOX_ACCESS_TOKEN=pk.ey...

# ─── POSTGRES (no cambiar en dev) ───
POSTGRES_USER=ruky
POSTGRES_PASSWORD=ruky_dev_2024
POSTGRES_DB=ruky_main

# ─── REDIS (no cambiar en dev) ───
REDIS_HOST=redis
REDIS_PORT=6379

# ─── RABBITMQ (no cambiar en dev) ───
RABBITMQ_DEFAULT_USER=ruky
RABBITMQ_DEFAULT_PASS=ruky

# ─── JWT (no cambiar en dev) ───
JWT_SECRET=dev-jwt-secret-change-in-prod
JWT_REFRESH_SECRET=dev-jwt-refresh-secret
JWT_EXPIRATION=15m
JWT_REFRESH_EXPIRATION=7d

# ─── DOCKER REGISTRY ───
REGISTRY=ghcr.io/ruky-ec
```

> **Nota:** Para desarrollo local, Twilio/SendGrid/Firebase/Stripe pueden quedar vacios.
> Los servicios arrancan sin ellos pero las funciones de SMS, email, push y pagos no funcionaran.

### Paso 4: Instalar dependencias locales (opcional, solo si vas a desarrollar fuera de Docker)

```bash
make install
```

Esto ejecuta `npm ci` en cada servicio NestJS y `go mod download` en cada servicio Go.

---

## 4. Levantar en Desarrollo (Local)

### Opcion A: Todo con un solo comando (recomendado)

```bash
make up
```

Este comando:
1. Construye todas las imagenes Docker (primera vez toma ~5-10 min)
2. Levanta la infraestructura (PostgreSQL, TimescaleDB, Redis, RabbitMQ)
3. Espera a que la infraestructura este sana (healthchecks)
4. Levanta los 11 microservicios + admin-web
5. Levanta Kong API Gateway (espera a que auth, catalog, booking esten sanos)
6. Ejecuta el health check de todos los servicios

### Paso siguiente: Migraciones y Seeds

Despues de que todos los servicios esten levantados por primera vez:

```bash
# Ejecutar migraciones de todas las bases de datos
make migrate

# Cargar datos iniciales (categorias, rutas, paradas, etc.)
make seed
```

### Verificar que todo funciona

```bash
make health
```

Salida esperada:
```
Checking service health...

  ✓ admin-bff (200)
  ✓ auth-service (200)
  ✓ booking-service (200)
  ✓ catalog-service (200)
  ✓ dispatch-service (200)
  ✓ kong (200)
  ✓ location-service (200)
  ✓ matching-service (200)
  ✓ notification-service (200)
  ✓ payment-service (200)
  ✓ pricing-service (200)
  ✓ rabbitmq (200)
  ✓ rating-service (200)

Results: 13/13 healthy
```

### Opcion B: Levantar solo la infraestructura + servicios especificos

Si solo necesitas trabajar en un servicio:

```bash
# Levantar solo infraestructura
docker compose up -d postgres timescaledb redis rabbitmq

# Levantar un servicio especifico
docker compose up -d auth-service

# O correr el servicio NestJS en modo hot-reload fuera de Docker
cd auth-service
npm run start:dev
```

### Ver logs de un servicio

```bash
# Todos los logs
make logs

# Logs de un servicio especifico
make logs s=booking-service

# Alternativa directa
docker compose logs -f dispatch-service
```

### Reiniciar un servicio

```bash
# Reiniciar uno especifico
make restart s=auth-service

# Reiniciar todos
make restart
```

### Reconstruir un servicio despues de cambios de codigo

```bash
# Servicios Go (necesitan rebuild)
docker compose build booking-service && docker compose up -d booking-service

# Admin-web (tiene hot-reload via volume mount)
# Los cambios en admin-web/src/ se reflejan automaticamente

# Servicios NestJS (necesitan rebuild en Docker)
docker compose build auth-service && docker compose up -d auth-service
```

### Detener todo

```bash
make down
```

### Limpiar todo (contenedores + volumenes + imagenes)

```bash
make clean
```

> **Advertencia:** `make clean` borra los volumenes de datos. Perderas todas las bases de datos y tendras que ejecutar `make migrate` y `make seed` de nuevo.

---

## 5. Levantar Servicios Individualmente

Cada servicio Go tiene su propio `docker-compose.yml` en `deployments/` con infraestructura aislada. Util para desarrollo/debugging individual.

### Servicio individual con su propia infra

```bash
# Booking service (PostgreSQL:5435, Redis:6382, RabbitMQ:5675)
cd booking-service
docker compose -f deployments/docker-compose.yml up -d

# Matching service (PostgreSQL:5436, Redis:6383, RabbitMQ:5676)
cd matching-service
docker compose -f deployments/docker-compose.yml up -d

# Pricing service (PostGIS:5437, Redis:6384, RabbitMQ:5677)
cd pricing-service
docker compose -f deployments/docker-compose.yml up -d

# Location service (TimescaleDB:5438, Redis:6385, RabbitMQ:5678)
cd location-service
docker compose -f deployments/docker-compose.yml up -d

# Dispatch service (PostGIS:5439, Redis:6386, RabbitMQ:5679)
cd dispatch-service
docker compose -f deployments/docker-compose.yml up -d
```

> **Nota:** Los puertos de infraestructura individual NO conflictuan con el docker-compose raiz porque usan puertos diferentes (5435-5439 vs 5432).

### Servicio NestJS fuera de Docker (hot-reload)

Para desarrollo con recarga automatica:

```bash
# 1. Levantar infraestructura desde la raiz
docker compose up -d postgres redis rabbitmq

# 2. En otra terminal, ir al servicio
cd auth-service
npm install
npx prisma migrate deploy
npm run start:dev
# El servicio arranca en http://localhost:3001
```

### Servicio Go fuera de Docker

```bash
# 1. Levantar infraestructura
docker compose up -d postgres redis rabbitmq

# 2. Ir al servicio y ejecutar
cd booking-service
cp .env.example .env
# Editar .env: DB_HOST=localhost, REDIS_HOST=localhost, etc.
go run cmd/server/main.go
```

---

## 6. Stack de Monitoreo

### Levantar monitoreo

```bash
make monitoring
```

Esto levanta:
- **Prometheus** (http://localhost:9090) - Metricas
- **Grafana** (http://localhost:3000) - Dashboards visuales
- **Loki** (http://localhost:3100) - Agregacion de logs
- **Promtail** - Agente que envia logs a Loki
- **Node Exporter** (http://localhost:9100) - Metricas del host
- **Postgres Exporter** (http://localhost:9187) - Metricas PostgreSQL
- **Redis Exporter** (http://localhost:9121) - Metricas Redis

### Acceder a Grafana

1. Ir a http://localhost:3000
2. Login: `admin` / `admin`
3. Dashboards pre-configurados:
   - **System Overview** - Metricas RED por servicio, infraestructura
   - **Booking Funnel** - Embudo de reservas, conversiones, ingresos
   - **Driver Operations** - Estado de conductores, GPS, WebSocket

### Acceder a Prometheus

1. Ir a http://localhost:9090
2. Queries de ejemplo:
   ```promql
   # Tasa de requests por servicio
   rate(http_requests_total[5m])

   # Latencia p99 del booking-service
   histogram_quantile(0.99, rate(http_request_duration_seconds_bucket{service="booking-service"}[5m]))

   # Conexiones WebSocket activas
   websocket_connections_active
   ```

### Detener monitoreo

```bash
make monitoring-down
```

---

## 7. Comandos Make Disponibles

| Comando                    | Descripcion                                          |
|----------------------------|------------------------------------------------------|
| `make help`                | Muestra todos los comandos disponibles               |
| `make up`                  | Levanta todos los servicios + health check           |
| `make down`                | Detiene todos los servicios                          |
| `make restart`             | Reinicia todos los servicios                         |
| `make restart s=<svc>`     | Reinicia un servicio especifico                      |
| `make logs`                | Muestra logs de todos los servicios                  |
| `make logs s=<svc>`        | Muestra logs de un servicio especifico               |
| `make ps`                  | Muestra estado de los contenedores                   |
| `make migrate`             | Ejecuta migraciones de todas las BDs                 |
| `make seed`                | Carga datos iniciales en todas las BDs               |
| `make test`                | Ejecuta tests de todos los servicios                 |
| `make test s=<svc>`        | Ejecuta tests de un servicio especifico              |
| `make lint`                | Lint de Go (golangci-lint) y NestJS (eslint)         |
| `make build`               | Construye imagenes Docker de produccion              |
| `make push`                | Sube imagenes al registry (ghcr.io)                  |
| `make health`              | Verifica salud de todos los servicios                |
| `make monitoring`          | Levanta Prometheus + Grafana + Loki                  |
| `make monitoring-down`     | Detiene el stack de monitoreo                        |
| `make clean`               | Elimina contenedores, volumenes e imagenes           |
| `make install`             | Instala dependencias de todos los servicios          |

---

## 8. Despliegue a Produccion (Kubernetes)

### Prerequisitos de produccion

```bash
# Instalar y configurar AWS CLI
aws configure
# Region: us-east-1 (o la configurada)
# Necesitas: AWS_ACCESS_KEY_ID, AWS_SECRET_ACCESS_KEY

# Conectar con el cluster EKS
aws eks update-kubeconfig --name ruky-cluster --region us-east-1
```

### Estructura de Kubernetes

```
k8s/
├── base/
│   ├── namespace.yaml      # ruky-staging, ruky-prod
│   ├── configmap.yaml      # Variables compartidas
│   ├── secret.yaml         # Secretos (base64)
│   └── ingress.yaml        # Reglas de enrutamiento + TLS
├── infra/
│   ├── postgres.yaml       # StatefulSet PostgreSQL
│   ├── redis.yaml          # StatefulSet Redis
│   ├── rabbitmq.yaml       # StatefulSet RabbitMQ
│   └── timescaledb.yaml    # StatefulSet TimescaleDB
└── services/
    ├── auth-service.yaml        # Deployment + Service + HPA
    ├── catalog-service.yaml
    ├── booking-service.yaml
    ├── matching-service.yaml
    ├── pricing-service.yaml
    ├── location-service.yaml
    ├── dispatch-service.yaml
    ├── notification-service.yaml
    ├── payment-service.yaml
    ├── rating-service.yaml
    ├── admin-bff.yaml
    └── admin-web.yaml
```

### Despliegue manual paso a paso

```bash
# 1. Crear namespaces
kubectl apply -f k8s/base/namespace.yaml

# 2. Crear secretos (editar secret.yaml con valores reales en base64)
kubectl apply -f k8s/base/secret.yaml

# 3. Crear ConfigMap
kubectl apply -f k8s/base/configmap.yaml

# 4. Desplegar infraestructura
kubectl apply -f k8s/infra/

# 5. Esperar a que la infra este lista
kubectl -n ruky-staging get pods -w
# Esperar hasta que postgres, redis, rabbitmq, timescaledb esten Running

# 6. Desplegar servicios
kubectl apply -f k8s/services/

# 7. Aplicar Ingress
kubectl apply -f k8s/base/ingress.yaml

# 8. Verificar
kubectl -n ruky-staging get pods
kubectl -n ruky-staging get svc
kubectl -n ruky-staging get ingress
```

### Codificar secretos en base64

```bash
# Ejemplo: codificar el JWT secret
echo -n "mi-jwt-secret-de-produccion" | base64
# Resultado: bWktand0LXNlY3JldC1kZS1wcm9kdWNjaW9u

# Editar k8s/base/secret.yaml con los valores codificados
```

### Verificar despliegue

```bash
# Ver estado de pods
kubectl -n ruky-staging get pods

# Ver logs de un servicio
kubectl -n ruky-staging logs -f deploy/booking-service

# Ejecutar health check dentro del cluster
kubectl -n ruky-staging exec deploy/auth-service -- wget -qO- http://localhost:3001/api/v1/health

# Ver metricas de HPA
kubectl -n ruky-staging get hpa
```

### Dominios de produccion

| Dominio           | Servicio     | Descripcion                |
|-------------------|--------------|----------------------------|
| api.ruky.ec       | Kong/Ingress | API publica (todos los endpoints) |
| admin.ruky.ec     | admin-web    | Panel de administracion    |

### Actualizar una imagen en produccion

```bash
# Construir y subir nueva imagen
docker build -t ghcr.io/ruky-ec/booking-service:v1.2.0 \
  -f booking-service/deployments/Dockerfile booking-service
docker push ghcr.io/ruky-ec/booking-service:v1.2.0

# Actualizar deployment
kubectl -n ruky-prod set image deployment/booking-service \
  booking-service=ghcr.io/ruky-ec/booking-service:v1.2.0

# Verificar rollout
kubectl -n ruky-prod rollout status deployment/booking-service

# Rollback si algo falla
kubectl -n ruky-prod rollout undo deployment/booking-service
```

---

## 9. CI/CD (GitHub Actions)

### Flujo automatizado

```
   PR a main          Push a main          Tag v*.*.*
       │                    │                    │
       ▼                    ▼                    ▼
   ┌───────┐          ┌──────────┐         ┌──────────┐
   │  CI   │          │ CD       │         │ CD       │
   │       │          │ Staging  │         │ Prod     │
   │ Lint  │          │          │         │          │
   │ Test  │          │ Build    │         │ Build    │
   │ Build │          │ Push     │         │ Push     │
   │       │          │ Deploy   │         │ Deploy   │
   │       │          │ Smoke    │         │ Verify   │
   │       │          │ Tests    │         │ Release  │
   └───────┘          └──────────┘         └──────────┘
```

### ci.yml - Integracion Continua

Se ejecuta en cada **Pull Request** a `main`.

- **Deteccion de cambios**: Solo ejecuta jobs para servicios que cambiaron (paths-filter)
- **Go services**: `golangci-lint` + `go test` con PostgreSQL/Redis de servicio
- **NestJS services**: `eslint` + `jest` con PostgreSQL/Redis de servicio
- **Admin web**: `eslint` + `tsc --noEmit` + `vitest`
- **Docker build**: Verifica que todas las imagenes compilan

### cd-staging.yml - Deploy a Staging

Se ejecuta automaticamente en cada **push a main**.

1. Construye imagenes Docker con tag `sha-<commit>` y `staging`
2. Las sube a `ghcr.io/ruky-ec/<servicio>`
3. Actualiza deployments en Kubernetes (`ruky-staging`)
4. Espera rollout de todos los servicios (timeout 120s)
5. Ejecuta smoke tests (health checks internos)

### cd-prod.yml - Deploy a Produccion

Se ejecuta al crear un **tag** con formato `v*.*.*` (ej: `v1.2.0`).

1. Construye imagenes con tags semver (`1.2.0`, `1.2`, `1`, `latest`)
2. Las sube a `ghcr.io/ruky-ec/<servicio>`
3. Actualiza deployments en Kubernetes (`ruky-prod`)
4. Espera rollout con **rollback automatico** si falla (timeout 180s)
5. Ejecuta smoke tests de verificacion
6. Crea **GitHub Release** con release notes generadas

### Como hacer un release

```bash
# 1. Asegurate de estar en main con los ultimos cambios
git checkout main
git pull origin main

# 2. Crear tag con version semantica
git tag v1.2.0
git push origin v1.2.0
# Esto dispara cd-prod.yml automaticamente

# 3. Verificar en GitHub Actions
# https://github.com/ruky-ec/ruky/actions
```

---

## 10. Puertos y URLs de Acceso

### Desarrollo local

| Servicio              | Puerto | URL                                    |
|-----------------------|--------|----------------------------------------|
| **Kong Gateway**      | 8000   | http://localhost:8000                  |
| **Kong Admin**        | 8001   | http://localhost:8001                  |
| **Admin Web**         | 5173   | http://localhost:5173                  |
| auth-service          | 3001   | http://localhost:3001/api/v1/health    |
| catalog-service       | 3003   | http://localhost:3003/api/v1/health    |
| booking-service       | 3004   | http://localhost:3004/health           |
| matching-service      | 3005   | http://localhost:3005/health           |
| pricing-service       | 3006   | http://localhost:3006/health           |
| location-service      | 3007   | http://localhost:3007/health           |
| dispatch-service      | 3008   | http://localhost:3008/health           |
| payment-service       | 3009   | http://localhost:3009/api/v1/health    |
| rating-service        | 3010   | http://localhost:3010/api/v1/health    |
| notification-service  | 3011   | http://localhost:3011/api/v1/health    |
| admin-bff             | 3012   | http://localhost:3012/api/v1/health    |
| PostgreSQL            | 5432   | localhost:5432 (user: ruky)            |
| TimescaleDB           | 5438   | localhost:5438 (user: ruky)            |
| Redis                 | 6379   | localhost:6379                         |
| RabbitMQ AMQP         | 5672   | localhost:5672                         |
| RabbitMQ Management   | 15672  | http://localhost:15672 (ruky/ruky)     |

### Monitoreo (opcional)

| Servicio              | Puerto | URL                                    |
|-----------------------|--------|----------------------------------------|
| Prometheus            | 9090   | http://localhost:9090                  |
| Grafana               | 3000   | http://localhost:3000 (admin/admin)    |
| Loki                  | 3100   | http://localhost:3100                  |
| Node Exporter         | 9100   | http://localhost:9100/metrics          |
| Postgres Exporter     | 9187   | http://localhost:9187/metrics          |
| Redis Exporter        | 9121   | http://localhost:9121/metrics          |

### Rutas del API Gateway (Kong)

Todas las rutas pasan por `http://localhost:8000`:

```
POST   /api/v1/auth/register
POST   /api/v1/auth/login
POST   /api/v1/auth/verify-otp
GET    /api/v1/routes
GET    /api/v1/categories
GET    /api/v1/stops
GET    /api/v1/schedules
GET    /api/v1/vehicles
POST   /api/v1/bookings
GET    /api/v1/trips
POST   /api/v1/matching
GET    /api/v1/assignments
POST   /api/v1/pricing
POST   /api/v1/quotes
POST   /api/v1/locations/ping
GET    /api/v1/locations/drivers/nearby
WS     /ws/locations/trip/:id
POST   /api/v1/dispatch/quote
POST   /api/v1/dispatch/request
GET    /api/v1/dispatch/requests/me          (pasajero: carreras e historial)
GET    /api/v1/dispatch/offers/me            (conductor: ofertas pendientes, ruta dispatch-driver-poll)
POST   /api/v1/dispatch/offers/:id/respond
GET    /api/v1/dispatch/scheduled/available  (conductor: programadas para tomar)
GET    /api/v1/dispatch/scheduled/me
POST   /api/v1/dispatch/scheduled/:id/reserve   (DELETE = liberar)
GET    /api/v1/dispatch/trips/active         (ruta dispatch-driver-poll)
WS     /ws/dispatch/request/:id
POST   /api/v1/payments
POST   /api/v1/webhooks/stripe
GET    /api/v1/ratings
GET    /api/v1/reports
GET    /api/v1/notifications
GET    /api/v1/admin/*
```

---

## 11. Troubleshooting

### El contenedor no arranca

```bash
# Ver logs del contenedor con error
docker compose logs auth-service

# Ver estado detallado
docker compose ps -a

# Problema comun: puerto en uso
# Solucion: verificar que no hay otro proceso usando el puerto
lsof -i :3001  # Linux/Mac
netstat -ano | findstr :3001  # Windows
```

### Las migraciones fallan

```bash
# Verificar que PostgreSQL esta corriendo
docker compose ps postgres

# Conectar directamente a la BD
docker compose exec postgres psql -U ruky -d auth_db

# Ejecutar migraciones manualmente para un servicio
cd auth-service
DATABASE_URL="postgresql://ruky:ruky_dev_2024@localhost:5432/auth_db" npx prisma migrate deploy
```

### RabbitMQ no acepta conexiones

```bash
# Verificar estado
docker compose logs rabbitmq

# Esperar a que inicie completamente (puede tomar 30-60s)
docker compose exec rabbitmq rabbitmq-diagnostics -q ping

# Verificar exchanges creados
# Ir a http://localhost:15672 > Exchanges
# Deben existir: booking.events, matching.events, pricing.events,
#                location.events, dispatch.events, etc.
```

### Servicio Go no encuentra la BD

```bash
# Los servicios Go usan variables individuales, no DATABASE_URL
# Verificar en docker-compose.yml que estan definidas:
#   DB_HOST, DB_PORT, DB_USER, DB_PASSWORD, DB_NAME, DB_SSL_MODE

# Probar conexion directa
docker compose exec postgres psql -U ruky -d booking_db -c "SELECT 1"
```

### Kong no enruta correctamente

```bash
# Verificar configuracion cargada
curl -s http://localhost:8001/services | python3 -m json.tool

# Verificar rutas
curl -s http://localhost:8001/routes | python3 -m json.tool

# Recargar configuracion
docker compose restart kong
```

### Redis se queda sin memoria

```bash
# Verificar uso de memoria
docker compose exec redis redis-cli info memory

# Limpiar cache manualmente
docker compose exec redis redis-cli FLUSHALL

# El limite esta configurado en 256MB con politica allkeys-lru
```

### TimescaleDB (location-service) no arranca

```bash
# Ver logs especificos
docker compose logs timescaledb

# Verificar que el volumen no esta corrupto
docker compose down
docker volume rm proyecto_timescale_data  # Nombre puede variar
docker compose up -d timescaledb
```

### Admin-web no carga

```bash
# Verificar que Vite esta corriendo
docker compose logs admin-web

# El hot-reload funciona porque src/ esta montado como volumen
# Si hay problemas de permisos, reconstruir:
docker compose build admin-web && docker compose up -d admin-web

# Verificar variable de entorno
# VITE_API_URL debe apuntar a http://localhost:8000
```

### Limpiar y empezar de cero

```bash
# Nuclear option - borra TODO
make clean

# Levantar desde cero
make up
make migrate
make seed
make health
```

### Apps Flutter (desarrollo)

```bash
# App pasajero
cd ruky_app && flutter pub get
flutter run -d <emulador> --dart-define=FLAVOR=dev --dart-define=PRIVATE_RIDE_ENABLED=true

# App conductor
cd ruky_driver && flutter pub get
flutter run -d <emulador> --dart-define=PRIVATE_RIDE_ENABLED=true
```

Las apps apuntan a Kong (`:8000`); en emulador usar `adb -s <emulador> reverse tcp:8000 tcp:8000`.

#### Probar pasajero y conductor a la vez (dos emuladores)

```bash
# Crear el segundo AVD (una sola vez)
avdmanager create avd -n Ruky_Pasajero -k "system-images;android-35;google_apis;x86_64" -d pixel_7
# Habilitar el teclado del PC: en ~/.android/avd/Ruky_Pasajero.avd/config.ini → hw.keyboard = yes

emulator -avd S5_Pixel7 -no-snapshot-save        # emulator-5554 → app conductor
emulator -avd Ruky_Pasajero -no-snapshot-save    # emulator-5556 → app pasajero
adb -s emulator-5554 reverse tcp:8000 tcp:8000
adb -s emulator-5556 reverse tcp:8000 tcp:8000
adb -s emulator-5556 shell pm grant ec.ruky.ruky_app android.permission.ACCESS_FINE_LOCATION
```

- **GPS en emuladores:** solo entregan posición cuando reciben un `geo fix`. Para que el conductor
  siga en línea (60 s sin pings → desconexión), enviarlo periódicamente:
  ```bash
  while true; do
    adb -s emulator-5554 emu geo fix -78.4840 -0.1765   # conductor en Iñaquito
    adb -s emulator-5556 emu geo fix -78.4835 -0.1795   # pasajero cerca
    sleep 2
  done
  ```
- **Inicio de sesión con rostro (sin SMS):** el emulador necesita la webcam como cámara frontal:
  Device Manager → editar AVD → *Front camera: Webcam0* (o `hw.camera.front = webcam0` en `config.ini`).
  Las cuentas sembradas no tienen rostro: el primer inicio de sesión lo registra; para probar con otra
  persona, restablécelo en el panel (Clientes/Conductores → detalle → «Rostro de acceso»). Pasajeros: Ana 0991111111, Pedro 0995555555. Conductor: Juan 0992222222.
- **Panel:** `http://127.0.0.1:5173` (no `localhost`: `wslrelay` toma `[::1]:5173`),
  `admin@ruky.com` / `Adm1n@Ruky2026!`.
- Tras reiniciar la app del conductor, pulsar **CONECTAR** si el servidor ya lo desconectó.

#### Variables y parámetros agregados (2026-11-18/19)

| Servicio | Variable / parámetro | Valor por defecto | Uso |
|----------|----------------------|-------------------|-----|
| dispatch-service | `USER_SERVICE_URL` | `http://user-service:3002` | Verificar cuenta del conductor al tomar programadas |
| dispatch-service | `CATALOG_SERVICE_URL` | `http://catalog-service:3003` | Leer `DISPATCH_SEARCH_WINDOW_MINUTES` |
| dispatch-service | `DISPATCH_SCHEDULED_LEAD_MINUTES` | 15 | Activación de programadas / plazo para tomarlas |
| rating-service | `DISPATCH_SERVICE_URL` | `http://dispatch-service:3008` | Calificar carreras privadas |
| booking-service | `TRIP_START_GRACE_MINUTES` | 60 | Cancelar viajes no iniciados |
| booking-service | `TRIP_START_WINDOW_MINUTES` | 15 | Desde cuándo se puede iniciar una ruta |
| booking-service | `TRIP_MIN_PASSENGERS_DEFAULT` / `_CHECK_HOURS` | 3 / 3 | Mínimo de pasajeros y revisión |
| user-service | `DRIVER_MONTHLY_FEE` | 25 | Suscripción mensual del conductor |
| catalog (parámetro, panel) | `DISPATCH_SEARCH_WINDOW_MINUTES` | 5 (1–30) | Ventana de búsqueda de la carrera inmediata |

Migraciones nuevas: booking 000003–000006, dispatch 000004 (`dispatch_scheduled_reservations`),
catalog `0004_route_min_passengers`, `0005_pricing_rule_form_fields`, user-service
`20261118000000_driver_subscription`. Se aplican con `make migrate` (idempotentes).

---

## Resumen Rapido

```bash
# === PRIMERA VEZ ===
cp .env.example .env          # Configurar credenciales
make up                       # Levantar todo (~5 min primera vez)
make migrate                  # Crear tablas
make seed                     # Datos iniciales
make health                   # Verificar

# === USO DIARIO ===
make up                       # Levantar
make down                     # Detener
make logs s=booking-service   # Ver logs
make restart s=auth-service   # Reiniciar servicio
make test s=pricing-service   # Correr tests
make health                   # Verificar salud

# === MONITOREO ===
make monitoring               # Levantar Prometheus+Grafana
make monitoring-down          # Detener monitoreo

# === PRODUCCION ===
git tag v1.0.0 && git push origin v1.0.0  # Deploy automatico
```
