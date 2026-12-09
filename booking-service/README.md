# Booking Service — Ruky

Microservicio de reservas para la plataforma Ruky. Gestiona creación atómica de bookings, transiciones de estado de trip_instances, y orquesta pagos mediante patrón Saga.

## Stack

| Componente | Tecnología |
|---|---|
| Lenguaje | Go 1.22+ |
| HTTP Framework | Fiber v2 |
| Base de datos | PostgreSQL 16 (pgx/v5 + pgxpool) |
| Cache / Lock | Redis 7 (go-redis/v9) |
| Mensajería | RabbitMQ (amqp091-go) |
| Observabilidad | Prometheus + OpenTelemetry + Zap |
| Validación | go-playground/validator/v10 |
| Migraciones | golang-migrate/migrate |
| Tests | testify + dockertest |

## Arquitectura (Clean Architecture)

```
booking-service/
├── cmd/server/main.go          # Entry point, DI wiring
├── internal/
│   ├── config/                  # Viper configuration
│   ├── domain/                  # Entities, state machines, typed errors
│   │   ├── booking.go           # Booking entity + 11-state machine
│   │   ├── trip_instance.go     # TripInstance + 6-state machine
│   │   ├── errors.go            # RFC 7807 typed errors
│   │   └── outbox.go            # OutboxEvent entity
│   ├── usecase/                 # Business logic (1 file per use case)
│   │   ├── create_booking.go    # Caso 5A: atomic booking with lock + capacity
│   │   ├── cancel_booking.go    # Caso 5D: penalty-based cancellation
│   │   ├── mark_no_show.go      # Caso 5F: driver marks no-show
│   │   ├── board_passenger.go   # DRIVER_ARRIVED → ON_BOARD
│   │   ├── start_trip.go        # LOCKED → IN_PROGRESS
│   │   └── complete_trip.go     # IN_PROGRESS → COMPLETED
│   ├── repository/
│   │   ├── interfaces.go        # All repository interfaces
│   │   ├── postgres/            # pgx implementations
│   │   └── redis/               # Lock manager + idempotency
│   ├── transport/
│   │   ├── http/                # Fiber handlers, middleware, DTOs
│   │   └── events/              # Outbox worker + RabbitMQ consumer
│   └── client/                  # HTTP clients for other services
├── migrations/                  # SQL migrations (golang-migrate)
├── pkg/                         # Logger, metrics, tracing
├── deployments/                 # Dockerfile (distroless <30MB) + docker-compose
├── test/                        # Integration tests
├── Makefile                     # run, test, build, migrate, docker
└── .env.example
```

## Algoritmos implementados

### Caso 5A — Create Booking (Happy Path)
1. Verificar idempotencia (SHA-256 hash + 24h cache)
2. Validaciones sincrónicas (seats, date, duplicate, fare quote)
3. Adquirir lock distribuido Redis (SETNX + Lua release, TTL 5s)
4. SELECT FOR UPDATE NOWAIT con retry + exponential backoff
5. Verificar capacidad → overflow a nuevo trip_instance si lleno
6. INSERT booking + INCREMENT passengers_count + outbox event
7. Saga: outbox → payment-service → payment.succeeded → PAID → ASSIGNED

### Caso 5D — Cancel Booking
Política temporal escalonada:
- **>30 min**: refund 100%, fee 0%
- **5-30 min**: refund 70%, fee 30%
- **0-5 min**: refund 0%, fee 70%
- **Ya partió**: solo admin con refund 100%

### Caso 5E — Driver Offline
Consumer escucha `driver.gps_timeout`:
- Trip LOCKED → cancelar trip + refund total a todos
- Trip IN_PROGRESS → cancelar como emergencia + refund proporcional

### Caso 5F — No-Show
- Driver marca no-show después de 3 min de espera
- Fee: 50% del fare al cliente
- Driver recibe 50% del fee (25% del fare total)

## Concurrencia

### Distributed Lock (§8A)
```
Redis SETNX "dlock:{route}:{schedule}:{date}" token TTL=5s
Release via Lua script (atomic GET + compare + DEL)
Backoff: 100ms × 2^attempt + jitter (max 1s)
```

### Idempotency (§8B)
```
Header: Idempotency-Key (UUID v4)
Body hash: SHA-256
States: PROCESSING → COMPLETED | FAILED
TTL: 24 hours
Same key + same body = cached response
Same key + different body = 422 CONFLICT
```

### Outbox Pattern (§8C)
```
Poll: 1s | Batch: 100 | Max attempts: 5
Backoff: 2^n seconds (2, 4, 8, 16, 32s)
Dead letter: after 5 failures → DEAD_LETTER + Prometheus alert
Retention: 7 days for PROCESSED events
```

## Inicio rápido

```bash
# 1. Levantar infraestructura
make docker-up

# 2. Ejecutar migración base (desde database/booking-service/)
# La migración se carga automáticamente via docker-entrypoint-initdb.d

# 3. Ejecutar migraciones adicionales
make migrate-up

# 4. Copiar y configurar env
cp .env.example .env

# 5. Ejecutar
make run
```

## Tests

```bash
# Requiere docker-compose up (postgres + redis)
make docker-up
make test

# Solo tests unitarios (sin DB)
make test-short

# Coverage
make test-cover
```

### Test suite:
1. **Race condition**: 10 goroutines reservando el último cupo → exactamente 1 gana
2. **Idempotencia**: misma Idempotency-Key → misma respuesta
3. **Outbox**: eventos quedan PENDING sin worker → procesados al restaurar
4. **Cancelación**: 4 ventanas temporales exactas (>30min, 5-30min, <5min, post-departure)

## Métricas Prometheus

| Métrica | Tipo | Descripción |
|---|---|---|
| `booking_created_total` | Counter | Bookings creados |
| `booking_cancelled_total` | Counter | Cancelaciones por razón y política |
| `cancellation_refund_amount_total` | Counter | Monto total de reembolsos |
| `booking_state_transition_total` | Counter | Transiciones de estado |
| `outbox_lag_seconds` | Gauge | Edad del evento PENDING más antiguo |
| `outbox_dead_letters_total` | Counter | Eventos en dead letter |
| `trip_instance_fill_rate` | Histogram | Ocupación al momento de LOCKED |
| `lock_wait_seconds` | Histogram | Tiempo de espera por lock |
| `lock_timeout_total` | Counter | Fallos de adquisición de lock |
| `http_request_duration_seconds` | Histogram | Latencia HTTP |
| `db_query_duration_seconds` | Histogram | Latencia de queries PostgreSQL |

## Eventos RabbitMQ

Exchange: `booking.events` (topic)

| Routing Key | Trigger |
|---|---|
| `booking.created` | Nuevo booking (→ payment-service) |
| `booking.confirmed` | Pago exitoso (→ notification-service) |
| `booking.cancelled` | Cancelación (→ payment-service para refund) |
| `booking.no_show` | No-show (→ payment-service para distribución) |
| `booking.payment_failed` | Pago falló (→ notification-service) |
| `booking.emergency_cancelled` | Driver perdido (→ notification + admin) |
| `trip.started` | Viaje iniciado |
| `trip.completed` | Viaje completado |
| `trip.new_instance_created` | Nuevo trip_instance overflow |

## Puertos

| Servicio | Puerto |
|---|---|
| Booking Service API | 3004 |
| PostgreSQL | 5435 |
| Redis | 6382 |
| RabbitMQ AMQP | 5675 |
| RabbitMQ Management | 15675 |

## Performance Target

- **500 RPS** en `POST /bookings` con p99 < 100ms (DB en localhost)
- Connection pool: 20 max connections
- Redis lock: 5s TTL, 3 retries, ~100ms backoff
- Outbox: 1s poll, 100 event batch
