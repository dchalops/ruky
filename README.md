# Ruky - Plataforma de Transporte Compartido

Plataforma de movilidad urbana para Quito, Ecuador: rutas compartidas con reserva y viajes privados on-demand. Sistema de microservicios con apps moviles (Flutter) para pasajeros y conductores, panel admin (React) y 12 servicios backend (7 NestJS + 5 Go/Fiber).

## Documentación e historial

| Documento | Para qué |
|-----------|----------|
| [`CHANGELOG.md`](CHANGELOG.md) | Historial de cambios: qué cambió, cuándo y por qué |
| [`CLAUDE.md`](CLAUDE.md) | Estado técnico vigente, reglas de negocio y convenciones |
| [`docs/README.md`](docs/README.md) | Arquitectura, flujos, ADRs, seguridad, algoritmos |
| [`docs/MANUAL_USUARIO.md`](docs/MANUAL_USUARIO.md) | Pantallas de las 3 apps (pasajero, conductor, panel) |
| [`docs/MANUAL_SETUP.md`](docs/MANUAL_SETUP.md) | Levantar todo en local, pruebas con dos emuladores |
| [`openapi/`](openapi/) | Contratos de cada servicio |

## Arquitectura

```
┌─────────────┐  ┌─────────────┐  ┌─────────────┐
│  ruky_app   │  │ ruky_driver │  │  admin-web  │
│  (Flutter)  │  │  (Flutter)  │  │   (React)   │
└──────┬──────┘  └──────┬──────┘  └──────┬──────┘
       │                │                │
       └────────────────┼────────────────┘
                        │
                  ┌─────▼─────┐
                  │   Kong    │ :8000
                  │  Gateway  │
                  └─────┬─────┘
        ┌───────────────┼───────────────┐
        │               │               │
  ┌─────▼─────┐  ┌─────▼─────┐  ┌─────▼─────┐
  │   Auth    │  │  Catalog  │  │  Booking  │
  │  :3001    │  │  :3003    │  │  :3004    │
  └───────────┘  └───────────┘  └───────────┘
  ┌───────────┐
  │   User    │
  │  :3002    │
  └───────────┘
  ┌───────────┐  ┌───────────┐  ┌───────────┐
  │ Matching  │  │  Pricing  │  │ Location  │
  │  :3005    │  │  :3006    │  │  :3007    │
  └───────────┘  └───────────┘  └───────────┘
  ┌───────────┐  ┌───────────┐  ┌───────────┐
  │  Payment  │  │  Rating   │  │  Notif.   │
  │  :3009    │  │  :3010    │  │  :3011    │
  └───────────┘  └───────────┘  └───────────┘
  ┌───────────┐  ┌───────────┐
  │ Dispatch  │  │ Admin BFF │
  │  :3008    │  │  :3012    │
  └───────────┘  └───────────┘
        │
  ┌─────▼─────┐  ┌───────────┐  ┌───────────┐
  │ PostgreSQL│  │   Redis   │  │ RabbitMQ  │
  │  :5432    │  │  :6379    │  │  :5672    │
  └───────────┘  └───────────┘  └───────────┘
  ┌───────────┐
  │TimescaleDB│
  │  :5438    │
  └───────────┘
```

## Prerequisitos

- Docker 25+ y Docker Compose 2.24+
- Go 1.22+
- Node.js 20+ y npm 10+
- Flutter 3.41.6 y Dart 3.11.4
- kubectl y helm (para deploy)
- golang-migrate (opcional, para Go migrations)

## Quick Start

```bash
# 1. Clonar y configurar
git clone https://github.com/ruky-ec/ruky.git && cd ruky
cp .env.example .env  # Configurar variables

# 2. Levantar todo
make up

# 3. Correr migraciones y seeds
make migrate && make seed
```

**Panel admin:** http://localhost:5173
**Kong Gateway:** http://localhost:8000
**RabbitMQ Management:** http://localhost:15672 (ruky/ruky)

## Servicios

| Servicio | Tipo | Puerto | Descripcion |
|----------|------|--------|-------------|
| auth-service | NestJS | 3001 | Autenticacion, registro, JWT, roles y permisos |
| user-service | NestJS | 3002 | Perfiles de cliente y conductor, contactos de emergencia, favoritos, documentos KYC, estado online del conductor |
| catalog-service | NestJS | 3003 | Catalogo de vehiculos, tipos de servicio, tarifas base |
| booking-service | Go | 3004 | Reservas en rutas compartidas: creacion, cancelacion, consulta/listado, SOS, estados de viaje |
| matching-service | Go | 3005 | Matching conductor-pasajero en tiempo real |
| pricing-service | Go | 3006 | Calculo dinamico de tarifas, surge pricing |
| location-service | Go | 3007 | Tracking GPS en tiempo real (TimescaleDB) |
| dispatch-service | Go | 3008 | Viajes privados on-demand: ofertas a conductores, asignacion, tracking (WebSocket) |
| payment-service | NestJS | 3009 | Procesamiento de pagos, billetera, transacciones |
| rating-service | NestJS | 3010 | Calificaciones y resenas de viajes |
| notification-service | NestJS | 3011 | Notificaciones push, email, SMS |
| admin-bff | NestJS | 3012 | Backend-for-Frontend del panel: agrega datos y es la puerta unica de `/api/v1/admin/*` |
| admin-web | React | 5173 | Panel administrativo web |

## Infraestructura

| Componente | Puerto | Descripcion |
|------------|--------|-------------|
| PostgreSQL | 5432 | Base de datos principal |
| TimescaleDB | 5438 | Series temporales (location-service) |
| Redis | 6379 | Cache y sesiones |
| RabbitMQ | 5672 / 15672 | Mensajeria entre servicios |
| Kong Gateway | 8000 / 8001 | API Gateway y administracion |

## Comandos (make)

| Comando | Descripcion |
|---------|-------------|
| `make up` | Levanta todos los servicios |
| `make down` | Detiene todos los servicios |
| `make logs s=booking-service` | Ver logs de un servicio |
| `make migrate` | Correr migraciones |
| `make seed` | Poblar bases de datos |
| `make test` | Correr tests de todos los servicios |
| `make lint` | Lint de todos los proyectos |
| `make build` | Build de imagenes Docker |
| `make push` | Push imagenes al registry |
| `make monitoring` | Levantar Prometheus + Grafana |
| `make health` | Verificar salud de servicios |

## Monitoreo

```bash
make monitoring
```

- **Prometheus:** http://localhost:9090
- **Grafana:** http://localhost:3000 (admin/admin)

Dashboards precargados: System Overview, Booking Funnel, Driver Operations.

## Deploy

### Staging (automatico)

Push a `main` dispara el pipeline de CI/CD que:

1. Ejecuta lint y tests
2. Build de imagenes Docker
3. Push a `ghcr.io/ruky-ec`
4. Deploy a Kubernetes namespace `ruky-staging`
5. Smoke tests automaticos

### Produccion

```bash
git tag v1.0.0 && git push --tags
```

El pipeline de CD de produccion:

1. Build de imagenes con tags semver (ej: `1.0.0`, `1.0`, `1`, `latest`)
2. Push a `ghcr.io/ruky-ec`
3. Deploy a Kubernetes namespace `ruky-prod` con rolling update
4. Rollback automatico si el rollout falla
5. Smoke tests post-deploy
6. Creacion automatica de GitHub Release con notas generadas

## Agregar un nuevo servicio

1. Crear directorio con estructura (NestJS: `npx @nestjs/cli new`, Go: `mkdir -p cmd/server internal/`)
2. Agregar Dockerfile
3. Agregar entrada en `docker-compose.yml`
4. Agregar database en `scripts/init-postgres.sh`
5. Agregar rutas en `kong/kong.yml`
6. Agregar manifests en `k8s/services/{nombre}.yaml`
7. Agregar job en `.github/workflows/ci.yml`
8. Agregar scrape target en `monitoring/prometheus/prometheus.yml`

## Troubleshooting

1. **Puerto en uso:** `docker compose down && docker compose up -d`
2. **BD no creada:** `docker compose exec postgres psql -U ruky -c "\l"` para verificar
3. **Migrations fallan:** Verificar que postgres este healthy: `docker compose ps`
4. **RabbitMQ no conecta:** Esperar 30s tras arranque, verificar: `curl -u ruky:ruky http://localhost:15672/api/healthchecks/node`
5. **Kong 503:** Verificar que los servicios upstream esten healthy: `curl http://localhost:8001/status`
6. **Prisma Client error:** Correr `npx prisma generate` dentro del servicio
7. **Go module error:** Correr `go mod tidy` dentro del servicio
8. **Redis connection refused:** Verificar: `docker compose exec redis redis-cli ping`
9. **TimescaleDB extension:** Se crea automaticamente con la migration, verificar: `docker compose exec timescaledb psql -U ruky -d location_db -c "\dx"`
10. **OOM en Docker:** Aumentar memoria de Docker Desktop a 8GB minimo (recomendado 12GB)

## Variables de Entorno

Copiar `.env.example` a `.env` y configurar:

| Variable | Descripcion | Ejemplo |
|----------|-------------|---------|
| `TWILIO_ACCOUNT_SID` / `TWILIO_AUTH_TOKEN` / `TWILIO_PHONE_NUMBER` | SMS / OTP (auth-service, notification-service) | `AC...` |
| `SENDGRID_API_KEY` | Email (notification-service) | `SG...` |
| `FIREBASE_PROJECT_ID` | Push FCM (notification-service) | `ruky-ec` |
| `STRIPE_SECRET_KEY` / `STRIPE_WEBHOOK_SECRET` | Pagos (payment-service) | `sk_test_...` / `whsec_...` |
| `MAPBOX_ACCESS_TOKEN` | Geocoding / routing (pricing, dispatch) | `pk...` |
| `POSTGRES_USER` / `POSTGRES_PASSWORD` / `POSTGRES_DB` | Instancia PostgreSQL compartida | `ruky` / `ruky_dev_2024` / `ruky_main` |
| `REDIS_HOST` / `REDIS_PORT` | Redis | `redis` / `6379` |
| `RABBITMQ_DEFAULT_USER` / `RABBITMQ_DEFAULT_PASS` | RabbitMQ | `ruky` / `ruky` |
| `JWT_SECRET` / `JWT_REFRESH_SECRET` | Secretos JWT (cambiar en produccion) | `dev-jwt-secret-change-in-prod` |
| `JWT_EXPIRATION` / `JWT_REFRESH_EXPIRATION` | Expiracion de tokens | `15m` / `7d` |
| `REGISTRY` | Registry de imagenes (`make build` / `make push`) | `ghcr.io/ruky-ec` |
| `INTERNAL_API_KEY` | Clave para rutas `/internal` entre servicios (user-service → notification-service) | `dev-internal-api-key-ruky` |

Variables propias de notification-service (alertas a operaciones):

| Variable | Descripcion | Ejemplo |
|----------|-------------|---------|
| `ADMIN_PHONE_NUMBER` | Telefono que recibe alertas criticas por SMS (SOS, conductor offline) | `+593999999999` |
| `OPS_ALERT_EMAIL` | Email opcional que recibe las alertas SOS | `ops@ruky.ec` |

Apps Flutter: el token de Mapbox se pasa con `--dart-define` y Firebase requiere reemplazar el `google-services.json` placeholder por el real.

## Estructura del Proyecto

```
ruky/
├── .github/workflows/     # CI/CD pipelines
├── admin-bff/             # Backend-for-Frontend (NestJS)
├── admin-web/             # Panel admin (React + Vite)
├── auth-service/          # Autenticacion (NestJS)
├── user-service/          # Perfiles y conductores (NestJS)
├── booking-service/       # Gestion de viajes (Go)
├── catalog-service/       # Catalogo (NestJS)
├── database/              # Esquemas SQL y seeds por servicio
├── dispatch-service/      # Viajes privados on-demand (Go)
├── docker-compose.yml     # Orquestacion local
├── CHANGELOG.md           # Historial de cambios
├── docs/                  # Documentacion
├── k8s/                   # Manifests de Kubernetes
├── kong/                  # Configuracion de Kong Gateway
├── location-service/      # Tracking GPS (Go)
├── matching-service/      # Matching (Go)
├── monitoring/            # Prometheus + Grafana
├── notification-service/  # Notificaciones (NestJS)
├── openapi/               # Especificaciones OpenAPI
├── payment-service/       # Pagos (NestJS)
├── pricing-service/       # Tarifas (Go)
├── rating-service/        # Calificaciones (NestJS)
├── ruky_app/              # App pasajero (Flutter)
├── ruky_driver/           # App conductor (Flutter)
└── scripts/               # Scripts de utilidad
```

## Licencia

Privado - Ruky Ecuador
