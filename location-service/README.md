# Location Service — Ruky

Microservicio de tracking GPS en tiempo real para la plataforma Ruky. Ingesta pings de conductores a alta frecuencia, mantiene un geo-índice Redis para consultas de conductores cercanos, expone WebSocket para seguimiento en vivo de viajes, persiste en TimescaleDB, y detecta eventos de conductor offline y geofence.

## Stack

| Componente | Tecnología |
|---|---|
| Lenguaje | Go 1.22+ |
| HTTP Framework | Fiber v2 + WebSocket contrib |
| Base de datos | TimescaleDB (PostgreSQL 16) |
| Cache / Geo | Redis 7 (GEOADD/GEOSEARCH) |
| Mensajería | RabbitMQ (amqp091-go) |
| Observabilidad | Prometheus + OpenTelemetry + Zap |
| Validación | go-playground/validator/v10 |
| Migraciones | golang-migrate/migrate |
| Tests | testify |

## Arquitectura (Clean Architecture)

```
location-service/
├── cmd/server/main.go          # Entry point, DI wiring
├── internal/
│   ├── config/                  # Viper configuration
│   ├── domain/                  # Entities, typed errors
│   │   ├── location_ping.go     # LocationPing entity
│   │   ├── driver_status.go     # DriverStatus + NearbyDriver
│   │   ├── geofence_event.go    # GeofenceEvent entity
│   │   ├── errors.go            # RFC 7807 typed errors
│   │   └── outbox.go            # OutboxEvent entity
│   ├── usecase/                 # Business logic
│   │   ├── ping.go              # Ingest GPS ping (validate+GEOADD+broadcast)
│   │   ├── nearby.go            # Search nearby drivers (GEOSEARCH)
│   │   ├── geofence_check.go    # Detect geofence enter/exit
│   │   └── interfaces.go        # BookingClient interface
│   ├── repository/
│   │   ├── interfaces.go        # All repository interfaces
│   │   ├── postgres/            # TimescaleDB implementations
│   │   └── redis/               # Geo-index + driver status
│   ├── geo/                     # Haversine, geohash, polygon, bearing
│   ├── websocket/               # Hub + Client (channel-based, no mutex)
│   ├── worker/                  # TimescaleWriter + OfflineDetector
│   ├── transport/
│   │   ├── http/                # Fiber handlers, middleware, DTOs
│   │   └── events/              # Outbox worker + RabbitMQ consumer
│   └── client/                  # HTTP client for booking-service
├── migrations/                  # SQL migrations (TimescaleDB hypertable)
├── pkg/                         # Logger, metrics, tracing
├── deployments/                 # Dockerfile (distroless) + docker-compose
├── test/                        # Integration tests
├── Makefile
└── .env.example
```

## Algoritmos implementados

### Ping Ingestion Pipeline
1. Validate coordinates (lat: -90..90, lng: -180..180)
2. Check accuracy ≤ 100m
3. Teleportation detection (implied speed > 200 km/h)
4. GEOADD to Redis geo-index
5. SET driver status with 30s TTL
6. Non-blocking send to ping channel (cap 1000)
7. If trip active: broadcast to WebSocket hub
8. If trip active: geofence enter/exit check

### Nearby Drivers
- Redis GEOSEARCH FROMLONLAT BYRADIUS ASC
- Filter by categoryID from driver status
- Sub-ms latency for geo queries

### Geofence Detection
- Load trip stops from booking-service (cached 5min)
- PointInCircle check per stop
- State tracking via sync.Map (enter/exit)
- On state change: insert event + outbox + broadcast

### Driver Offline Detection
- Ticker every 30s
- Check ZRANGE for online drivers
- If status TTL expired (GET returns nil): GeoRemove + outbox event

### Batch Persistence
- Channel-based decoupling (cap 1000)
- Flush on 100 pings OR 1s ticker
- pgx CopyFrom for max throughput
- Retry with backoff on failure

## Concurrencia

### WebSocket Hub (Single-Goroutine Pattern)
```
All room state changes via channels — no mutex on the map.
register/unregister/broadcast channels processed in Run() loop.
```

### Channel-Based Batching
```
HTTP handler → pingChan (cap 1000) → TimescaleWriter goroutine
Non-blocking send: drops ping if channel full (metric tracked)
```

### Geofence State (sync.Map)
```
Key: {tripID, stopID} → bool (inside/outside)
Lightweight in-memory tracking, no mutex contention
```

## Inicio rápido

```bash
# 1. Levantar infraestructura
make docker-up

# 2. Ejecutar migraciones
make migrate-up

# 3. Copiar y configurar env
cp .env.example .env

# 4. Ejecutar
make run
```

## Tests

```bash
# Requiere docker-compose up (timescaledb + redis)
make docker-up
make test

# Solo tests unitarios (sin DB)
make test-short

# Coverage
make test-cover
```

### Test suite:
1. **1000 pings/s benchmark** — all pings accepted, no drops
2. **5000 WS connections** — no goroutine leak after disconnect
3. **Geofence enter/exit** — state change detection + DB persistence
4. **Driver offline after TTL** — removed from geo-index
5. **Batch insert 100→1 INSERT** — CopyFrom throughput

## Métricas Prometheus

| Métrica | Tipo | Descripción |
|---|---|---|
| `ping_received_total` | Counter | Pings recibidos y aceptados |
| `ping_dropped_total` | Counter | Pings perdidos por buffer lleno |
| `ping_validation_errors_total` | Counter | Errores de validación por razón |
| `teleportation_detected_total` | Counter | Detecciones de teletransportación |
| `websocket_connections_active` | Gauge | Conexiones WebSocket activas |
| `websocket_messages_sent_total` | Counter | Mensajes WS enviados |
| `geofence_events_total` | Counter | Eventos geofence por tipo |
| `driver_went_offline_total` | Counter | Conductores offline por TTL |
| `batch_insert_duration_seconds` | Histogram | Duración de batch INSERT |
| `batch_insert_size` | Histogram | Tamaño de batch |
| `nearby_search_duration_seconds` | Histogram | Latencia de búsqueda cercana |
| `outbox_lag_seconds` | Gauge | Lag del outbox |

## Eventos RabbitMQ

Exchange: `location.events` (topic)

| Routing Key | Trigger |
|---|---|
| `location.driver_went_offline` | `driver:status` TTL (30 s) expired; payload `{driverId, reason, tripInstanceId?, requestId?, lastSeenAt, lat, lng, timestamp}` (→ user-service, notification-service) |
| `driver.gps_timeout` | Driver that went offline during a trip sent no ping for `DRIVER_GPS_TIMEOUT_SECONDS` (default 60); `{driverId, tripInstanceId?, requestId?, secondsWithoutGps, lastKnownLocation, lastSeenAt, timestamp}` (→ booking-service, Caso 5E) |
| `location.geofence_enter` | Driver entered stop radius |
| `location.geofence_exit` | Driver left stop radius |

Envelope (outbox): `{event_id, event_type, aggregate_type, aggregate_id, payload, timestamp, metadata}`.

### Availability gate

Pings only index a driver in `drivers:online` / `driver:status:{id}` while user-service's
marker `driver:availability:{id}` exists (`DRIVER_AVAILABILITY_GATE=true`, default).
Otherwise the ping returns `200 {indexed:false, reason:"DRIVER_NOT_AVAILABLE"}`; pings that
carry a trip are still persisted and broadcast. `driver:last_seen:{id}` (2 h TTL) and the
hash `drivers:gps_timeout_watch` back the GPS-timeout detector.

### Migrations

`migrations/` mirrors `database/location-service/001_initial_schema.sql` idempotently
(000001) and adds `outbox_events` (000002). Apply with `make migrate-up` or
`scripts/run-migrations.sh`.

Consumed from `booking.events`:

| Routing Key | Action |
|---|---|
| `trip.started` | Broadcast to WS room |
| `trip.completed` | Broadcast + cleanup geofence state |

## Puertos

| Servicio | Puerto |
|---|---|
| Location Service API | 3007 |
| TimescaleDB | 5438 |
| Redis | 6385 |
| RabbitMQ AMQP | 5678 |
| RabbitMQ Management | 15678 |

## Performance Target

- **POST /ping** p99 < 50ms
- **5000 WebSocket** connections without OOM
- **Ping loss** < 0.1%
- Batch insert: CopyFrom for max throughput
- Redis GEOSEARCH: sub-ms latency
