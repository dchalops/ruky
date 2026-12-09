# RUKY — Especificación de Algoritmos de Matching y Pricing

Documentación exhaustiva de los algoritmos core de la plataforma Ruky.
Diseñada para que cualquier desarrollador pueda implementar sin ambigüedades.

## Índice

| Archivo | Secciones | Contenido |
|---------|-----------|-----------|
| [01-glosario-y-estados.md](01-glosario-y-estados.md) | §1, §2, §3, §4 | Glosario operativo (12 términos), máquinas de estado Booking (11 estados), TripInstance (6 estados), DispatchRequest (7 estados) con diagramas Mermaid y tablas de transición |
| [02-matching-compartido.md](02-matching-compartido.md) | §5A, §5B, §5C, §5D | Algoritmo de matching compartido: happy path, race conditions con diagrama de secuencia, creación de trip_instance, cancelación con políticas de penalización |
| [03-matching-edge-cases.md](03-matching-edge-cases.md) | §5E, §5F, §5G | Edge cases: driver desaparece (background worker + handler), no-show del cliente (validación de tiempo de espera), admin cancela schedule completo (batch processing) |
| [04-pricing.md](04-pricing.md) | §6, §7 | Pricing compartido (fórmula + 5 ejemplos numéricos paso a paso), pricing privado on-demand (Mapbox + surge + surcharges + 3 ejemplos) |
| [05-concurrencia.md](05-concurrencia.md) | §8A, §8B, §8C, §8D | Lock distribuido Redis (Go con Lua script), idempotencia HTTP (middleware), outbox worker (polling + retry + dead letter), saga de pago (diagrama coreografía) |
| [06-test-cases.md](06-test-cases.md) | §9 | 40 casos de prueba en 10 categorías: happy_path, race_condition, edge_case_temporal, payment_failure, service_down, invalid_input, authorization, no_show, cancellation, reconciliation |
| [07-metricas.md](07-metricas.md) | §10 | 40 métricas Prometheus organizadas por servicio, con tipo, labels, umbral de alerta y acción sugerida. 6 dashboards Grafana propuestos. |

## Servicios cubiertos

- **matching-service** (Go/Fiber): scoring, assignment, reasignación, audit
- **pricing-service** (Go/Fiber): cotización compartida, cotización on-demand, surge, reconciliación
- **booking-service** (Go/Fiber): reservas, cancelaciones, trip lifecycle, outbox
- **location-service** (Go/Fiber): GPS tracking, geofence, driver heartbeat
- **payment-service** (NestJS): cobros, refunds, payouts, webhooks
- **notification-service** (NestJS): push, SMS, email templating

## Convenciones

- Pseudocódigo en Python (legibilidad) con mapeo directo a Go/NestJS
- Dinero siempre en `NUMERIC(14,4)` / `Decimal`, redondeado a 2 decimales en UI
- Moneda: USD
- Timestamps: UTC (TIMESTAMPTZ)
- IDs: UUID v4
- Locks: Redis SETNX + Lua release
- Eventos: outbox pattern → RabbitMQ
