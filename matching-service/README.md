# Matching Service — Ruky

Microservicio de matching para la plataforma Ruky. Gestiona la asignación de bookings a trip_instances con soporte de concurrencia, locks distribuidos y overflow a nuevos vehículos.

## Stack

| Componente | Tecnología |
|---|---|
| Lenguaje | Go 1.22+ |
| HTTP Framework | Fiber v2 |
| Base de datos | PostgreSQL 16 (pgx/v5 + pgxpool) |
| Cache / Lock | Redis 7 (go-redis/v9) |
| Mensajería | RabbitMQ (amqp091-go) |
| Observabilidad | Prometheus + OpenTelemetry + Zap |

## Arquitectura

matching-service owns `trip_instances` table for `FOR UPDATE NOWAIT` support. Data syncs to booking-service via events.

## Endpoints

| Method | Path | Description |
|---|---|---|
| POST | /api/v1/match | Match booking to trip (idempotent) |
| POST | /api/v1/match/:id/reassign | Admin: reassign between trips |
| GET | /api/v1/match/audit/:booking_id | Get matching audit log |
| GET | /health | Health check |
| GET | /metrics | Prometheus metrics |

## Events (exchange: matching.events)

| Routing Key | Description |
|---|---|
| match.assigned | Booking assigned to trip |
| match.reassigned | Booking moved between trips |
| match.released | Assignment released (booking cancelled) |
| match.no_capacity | No capacity available |
| trip.new_instance_created | New trip overflow created |

## Consumer listens

| Exchange | Routing Key | Action |
|---|---|---|
| booking.events | booking.cancelled | Release assignment, decrement passengers |

## Inicio rápido

make docker-up && make migrate-up && make run

## Tests

make docker-up && make test

## Puertos

| Servicio | Puerto |
|---|---|
| Matching Service API | 3005 |
| PostgreSQL | 5436 |
| Redis | 6383 |
| RabbitMQ AMQP | 5676 |
| RabbitMQ Management | 15676 |
