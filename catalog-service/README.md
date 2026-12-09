# Catalog Service — Ruky

Microservicio de catálogo para la plataforma Ruky. Gestiona rutas, paradas, horarios, vehículos, tarifas versionables, zonas operativas, zonas de surge, feriados y parámetros del sistema.

## Stack

| Componente | Tecnología |
|---|---|
| Framework | NestJS 10 + Fastify |
| ORM | Prisma 5 |
| Base de datos | PostgreSQL 16 + PostGIS 3.4 |
| Cache / Pub-Sub | Redis 7 (ioredis) |
| Mensajería | RabbitMQ 3.13 (amqplib) |
| Geospatial | PostGIS raw SQL via `pg` |
| Auth | JWT (passport-jwt, secreto compartido con auth-service) |
| Validación | class-validator + class-transformer |

## Arquitectura

```
src/
├── common/              # Guards, filters, pipes, decorators, interceptors
├── config/              # Validación de env con class-validator
├── infrastructure/
│   ├── prisma/          # PrismaService (onModuleInit/Destroy)
│   ├── postgis/         # PostgisService (raw SQL via pg Pool)
│   ├── redis/           # RedisService (pub/sub) + CacheService (getOrSet)
│   └── rabbitmq/        # RabbitMQService (topic exchange)
├── modules/
│   ├── routes/          # CRUD + búsqueda geoespacial
│   ├── stops/           # Validación proximidad polyline ≤200m
│   ├── schedules/       # Horarios + excepciones
│   ├── vehicles/        # CRUD con placa única
│   ├── pricing-rules/   # Tarifas versionables (PATCH → nueva versión)
│   ├── service-categories/ # Categorías de servicio
│   ├── surge-zones/     # Zonas de surge (ST_Overlaps validation)
│   ├── operating-zones/ # Zona operativa (solo 1 activa)
│   ├── holidays/        # Feriados
│   └── system-parameters/ # Key-value config
├── app.module.ts
└── main.ts
```

## Inicio rápido

```bash
# 1. Levantar infraestructura
docker compose up -d postgres redis rabbitmq

# 2. Instalar dependencias
npm install

# 3. Configurar variables de entorno
cp .env.example .env
# Editar .env con tus valores

# 4. Generar cliente Prisma y migrar
npx prisma generate
npx prisma migrate deploy

# 5. Seed de datos iniciales
npx prisma db seed

# 6. Iniciar en desarrollo
npm run start:dev
```

## Scripts

| Comando | Descripción |
|---|---|
| `npm run start:dev` | Desarrollo con hot-reload |
| `npm run build` | Compilar a dist/ |
| `npm run start:prod` | Producción |
| `npm test` | Tests unitarios |
| `npm run test:e2e` | Tests de integración |
| `npm run test:cov` | Cobertura de tests |
| `npx prisma studio` | UI visual de la base de datos |

## Variables de entorno

| Variable | Descripción | Default |
|---|---|---|
| `PORT` | Puerto del servicio | `3003` |
| `DATABASE_URL` | Connection string PostgreSQL | — |
| `POSTGIS_HOST` | Host de PostgreSQL para pool pg | `localhost` |
| `POSTGIS_PORT` | Puerto de PostgreSQL | `5432` |
| `POSTGIS_DATABASE` | Nombre de la BD | `catalog_db` |
| `POSTGIS_USER` | Usuario PostgreSQL | — |
| `POSTGIS_PASSWORD` | Contraseña PostgreSQL | — |
| `REDIS_HOST` | Host de Redis | `localhost` |
| `REDIS_PORT` | Puerto de Redis | `6379` |
| `RABBITMQ_URL` | URL de conexión RabbitMQ | — |
| `RABBITMQ_EXCHANGE` | Exchange para eventos | `catalog.events` |
| `JWT_ACCESS_SECRET` | Secreto JWT compartido con auth-service | — |
| `CACHE_ROUTES_LIST_TTL` | TTL cache lista de rutas (s) | `60` |
| `CACHE_ROUTE_DETAIL_TTL` | TTL cache detalle de ruta (s) | `300` |
| `CACHE_STOPS_TTL` | TTL cache paradas (s) | `600` |
| `CACHE_CATEGORIES_TTL` | TTL cache categorías (s) | `3600` |
| `CACHE_ZONES_TTL` | TTL cache zonas (s) | `600` |
| `CACHE_SCHEDULES_TTL` | TTL cache horarios (s) | `300` |

## PostGIS

El servicio usa `pg` (node-postgres) Pool para queries PostGIS raw. Prisma no soporta tipos `geography` nativamente, por lo que las columnas geoespaciales se manejan fuera de Prisma:

- **`route_polylines`** — Polylines de rutas (`geography(LineString, 4326)`)
- **`operating_zones.geom`** — Geometría de zona operativa (`geography(Polygon, 4326)`)
- **`surge_zones.geom`** — Geometría de zona surge (`geography(Polygon, 4326)`)

Funciones PostGIS usadas:
- `ST_GeogFromText` — Crear geografía desde WKT
- `ST_GeomFromGeoJSON` — Crear geometría desde GeoJSON
- `ST_Distance` — Distancia entre geografías
- `ST_DWithin` — Filtro por proximidad
- `ST_Overlaps` — Validar solapamiento de zonas surge

## Reglas de negocio clave

### Pricing Rules (versionables)
- `PATCH /pricing-rules/:id` nunca modifica el registro activo
- Crea una nueva versión con `version = max + 1`, `status = ACTIVE`
- Marca la versión anterior como `HISTORICAL` con `valid_to = now()`

### Stops (proximidad + reordenamiento)
- Cada parada debe estar a ≤200m del polyline de la ruta (`ST_Distance`)
- Al insertar una parada en secuencia N, todas las paradas con `sequence >= N` se incrementan
- Al eliminar, las posteriores se decrementan

### Operating Zones (exclusividad)
- Solo puede haber 1 zona operativa activa a la vez
- `POST /activate/:id` desactiva todas las demás en una transacción

### Surge Zones (no solapamiento)
- Antes de crear/actualizar, se valida `ST_Overlaps` con zonas existentes del mismo rango horario

## Cache

Estrategia agresiva con invalidación via Redis pub/sub:

1. `CacheService.getOrSet(key, ttl, factory)` — Cache-aside pattern
2. En writes (create/update/delete), se llama `CacheService.invalidate(pattern)`
3. `invalidate` elimina keys por patrón y publica en canal `catalog:invalidate`
4. Todas las instancias suscritas al canal limpian su cache local

## Eventos RabbitMQ

Exchange: `catalog.events` (topic)

| Routing Key | Payload | Trigger |
|---|---|---|
| `route.created` | `{ routeId, name, ... }` | Crear ruta |
| `route.updated` | `{ routeId, changes }` | Actualizar ruta |
| `route.deleted` | `{ routeId }` | Eliminar ruta |
| `schedule.cancelled` | `{ scheduleId, routeId, date, reason }` | Excepción de horario |
| `pricing-rule.updated` | `{ ruleKey, version, ... }` | Nueva versión de tarifa |

## Docker

```bash
# Build y levantar todo
docker compose up --build

# Solo infraestructura (para desarrollo local)
docker compose up -d postgres redis rabbitmq
```

Puertos expuestos:
- **3003** — Catalog Service API
- **5434** — PostgreSQL + PostGIS
- **6381** — Redis
- **5674** — RabbitMQ AMQP
- **15674** — RabbitMQ Management UI

## Swagger

Disponible en `http://localhost:3003/api/docs` cuando el servicio está corriendo.

## Tests

```bash
# Unit tests
npm test

# E2E (requiere PostgreSQL + PostGIS + Redis)
npm run test:e2e

# Coverage
npm run test:cov
```

Los tests unitarios mockean Prisma, PostGIS, Redis y RabbitMQ. Los E2E usan la app real con overrides para RabbitMQ y Redis.
