# Pricing Service -- Ruky

Microservicio de pricing para la plataforma Ruky. Calcula cotizaciones de tarifa para viajes compartidos y privados, gestiona surge pricing, reconciliacion post-viaje y emite eventos via outbox pattern.

## Stack

| Componente | Tecnologia |
|---|---|
| Lenguaje | Go 1.22+ |
| HTTP Framework | Fiber v2 |
| Base de datos | PostgreSQL 16 + PostGIS (pgx/v5 + pgxpool) |
| Cache / Lock | Redis 7 (go-redis/v9) |
| Mensajeria | RabbitMQ (amqp091-go) |
| Observabilidad | Prometheus + OpenTelemetry + Zap |
| Calculo de tarifa | shopspring/decimal (cent-exact) |
| Mapas | Mapbox Directions API |

## Arquitectura

```
pricing-service/
|-- cmd/server/main.go           # Entrypoint, DI wiring
|-- internal/
|   |-- config/                  # Viper config
|   |-- domain/                  # Entities (FareQuote, FareReconciliation, OutboxEvent)
|   |-- usecase/                 # Business logic
|   |   |-- shared_quote.go     # Shared ride pricing (Section 6)
|   |   |-- private_quote.go    # Private ride pricing (Section 7)
|   |   |-- get_surge.go        # Surge lookup
|   |   |-- reconcile.go        # Fare reconciliation
|   |   +-- get_quote.go        # Quote retrieval (cache-first)
|   |-- repository/
|   |   |-- interfaces.go       # Repository + client interfaces
|   |   |-- postgres/           # PostgreSQL repos
|   |   +-- redis/              # Lock manager, idempotency, cache
|   |-- client/                  # HTTP clients (catalog, Mapbox)
|   |-- geo/                     # Haversine, geohash, polygon
|   +-- transport/
|       |-- http/
|       |   |-- server.go       # Fiber server + routes
|       |   |-- handlers/       # HTTP handlers
|       |   |-- dto/            # Request/response DTOs
|       |   +-- middleware/     # JWT auth, rate limit, trace ID
|       +-- events/
|           |-- publisher.go    # Outbox worker (RabbitMQ)
|           +-- consumer.go     # Event consumer (cache invalidation)
|-- pkg/
|   |-- logger/                 # Zap logger factory
|   |-- metrics/                # Prometheus metrics
|   +-- tracing/                # OpenTelemetry tracing
|-- deployments/
|   |-- Dockerfile              # Multi-stage (distroless)
|   +-- docker-compose.yml      # Local dev stack
|-- migrations/                  # SQL migrations
+-- test/
    +-- integration_test.go     # Integration tests (7 cases)
```

## Endpoints

| Method | Path | Description | Auth | Rate Limit |
|---|---|---|---|---|
| GET | /health | Health check | No | No |
| GET | /metrics | Prometheus metrics | No | No |
| POST | /api/v1/pricing/shared/quote | Shared ride fare quote | JWT | 100/min |
| POST | /api/v1/pricing/private/quote | Private ride fare quote | JWT | 100/min |
| GET | /api/v1/pricing/surge?lat=X&lng=Y | Surge lookup | JWT | No |
| POST | /api/v1/pricing/reconcile | Fare reconciliation | JWT | No |
| GET | /api/v1/quotes/:id | Get quote by ID | JWT | No |

## Events (exchange: pricing.events)

| Routing Key | Description |
|---|---|
| pricing.quoted | Fare quote calculated (shared or private) |
| pricing.reconciled | Fare reconciliation completed |

## Consumer Bindings

| Exchange | Routing Key | Queue | Action |
|---|---|---|---|
| catalog.events | pricing-rule.updated | pricing.rule.updated | Invalidate Redis pricing rule cache |

## Inicio rapido

```bash
# Start infrastructure
cd deployments && docker compose up -d

# Run migrations
make migrate-up

# Run the service
make run
```

## Tests

Run integration tests (requires Redis at localhost:6384):

```bash
cd deployments && docker compose up -d
go test -tags integration ./test/ -v
```

### Test Cases

| # | Test | Description |
|---|---|---|
| 1 | TestSharedQuote_CaseA | Full route, 4 pax, no peak, no holiday. fare=6.55, platform=1.31, driver=5.24 |
| 2 | TestSharedQuote_CaseB | Half route (stops 3-7), 2 pax, peak 1.25. Validates split correctness |
| 3 | TestSharedQuote_CaseC | Full route, 1 pax, holiday 1.30. fare=17.03, platform=3.41, driver=13.62 |
| 4 | TestSharedQuote_CaseD | Half route, 3 pax, peak+holiday. Validates split correctness |
| 5 | TestSharedQuote_CaseE | Full route, 2 seats, 4 pax, peak. farePerSeat=8.19, total=16.38, platform=3.28, driver=13.10 |
| 6 | TestPrivateQuote_Standard | Mock Mapbox 8km/20min, no surge. fare=6.70 (skipped until PrivateCatalogClient ready) |
| 7 | TestSurge_InsideOutside | Point inside surge polygon returns 1.50, outside returns 1.00 |

## Puertos

| Servicio | Puerto |
|---|---|
| Pricing Service API | 3006 |
| PostgreSQL | 5437 |
| Redis | 6384 |
| RabbitMQ AMQP | 5677 |
| RabbitMQ Management | 15677 |

## Metrics

| Metric | Type | Labels | Description |
|---|---|---|---|
| quote_calculated_total | Counter | type (shared/private) | Total fare quotes calculated |
| quote_cache_hit_total | Counter | - | Quote cache hits |
| pricing_rule_cache_miss_total | Counter | - | Pricing rule cache misses |
| surge_detected_total | Counter | - | Surge pricing applied |
| mapbox_call_total | Counter | cached (true/false) | Mapbox API calls |
| fare_calculation_duration_seconds | Histogram | - | Fare calculation latency |
| outbox_lag_seconds | Gauge | - | Oldest pending outbox event age |
| outbox_dead_letters_total | Counter | - | Dead-lettered outbox events |
| http_request_duration_seconds | Histogram | method, path | HTTP request latency |
| db_query_duration_seconds | Histogram | query_name | PostgreSQL query latency |
