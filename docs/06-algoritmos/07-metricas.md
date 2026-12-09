# RUKY — Métricas Prometheus

---

## SECCIÓN 10 — Métricas Prometheus

### matching-service

| # | Métrica | Tipo | Labels | Descripción | Umbral de alerta | Acción sugerida |
|---|---------|------|--------|-------------|-----------------|----------------|
| 1 | `match_latency_seconds` | Histogram | `route_id`, `outcome` | Tiempo total de la operación de matching (desde request hasta assignment). Buckets: 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10s. | p99 > 5s durante 5 min | Investigar queries lentas a PostgreSQL, verificar Redis lock contention, revisar índices en trip_instances. |
| 2 | `match_success_total` | Counter | `route_id`, `is_new_trip` | Assignments exitosos. `is_new_trip` indica si se creó un nuevo trip_instance o se asignó a uno existente. | Rate < 1/min por ruta activa durante 30 min | Verificar que hay conductores ONLINE, revisar horarios de schedules, confirmar que hay vehículos APPROVED. |
| 3 | `match_failures_total` | Counter | `route_id`, `reason` | Fallos de matching. Reasons: `no_vehicle`, `no_driver`, `lock_timeout`, `capacity_full`, `trip_cancelled`, `internal_error`. | `reason=no_vehicle` > 5 en 15 min por ruta | Alertar a operaciones para activar conductores de reserva. Si `lock_timeout` > 10/min → investigar Redis. |
| 4 | `trip_instance_created_total` | Counter | `route_id`, `schedule_id` | Nuevos trip_instances creados. Permite medir demanda real vs capacidad planificada. | > 3 por schedule por día (indica overflow frecuente) | Revisar capacidad de vehículos asignados a la ruta. Considerar agregar más schedules o vehículos más grandes. |
| 5 | `no_vehicle_available_total` | Counter | `route_id`, `schedule_id`, `day_of_week` | Reservas rechazadas por falta de vehículos disponibles. Métrica de demanda insatisfecha. | > 0 en 3 días consecutivos | Incorporar más conductores a la ruta, ajustar horarios de schedules, considerar vehículos con mayor capacidad. |
| 6 | `lock_wait_seconds` | Histogram | `lock_key_prefix` | Tiempo de espera para adquirir el distributed lock. Buckets: 0.01, 0.05, 0.1, 0.2, 0.5, 1, 2, 5s. | p95 > 1s durante 10 min | Alta contención en la misma ruta/schedule. Verificar si hay retry storms. Considerar aumentar TTL del lock. |
| 7 | `lock_timeout_total` | Counter | `lock_key_prefix` | Fallos en adquirir distributed lock tras agotar reintentos (3 intentos default). | > 5/min | Redis sobrecargado o lock holders lentos. Verificar duración de transacciones, connection pool de Redis, posible deadlock. |

### pricing-service

| # | Métrica | Tipo | Labels | Descripción | Umbral de alerta | Acción sugerida |
|---|---------|------|--------|-------------|-----------------|----------------|
| 8 | `quote_latency_seconds` | Histogram | `quote_type`, `route_id` | Tiempo para generar una cotización. `quote_type`: `shared`, `ondemand`. Incluye lookup de regla, cálculos y persistencia. | p99 > 2s (shared), p99 > 4s (ondemand) | Shared: revisar queries a pricing_rules e índices. On-demand: verificar latencia de Mapbox (métrica #9). |
| 9 | `mapbox_call_latency_seconds` | Histogram | `endpoint`, `cached` | Latencia de llamadas a Mapbox Directions API. `cached=true` indica hit de cache Redis (30s TTL). `endpoint`: `directions`, `matrix`. | p95 > 3s con `cached=false` | Verificar status de Mapbox (status.mapbox.com). Si persistente: aumentar cache TTL, implementar fallback a distance line-of-sight. |
| 10 | `mapbox_errors_total` | Counter | `endpoint`, `error_type` | Errores de Mapbox API. `error_type`: `timeout`, `rate_limited`, `server_error`, `invalid_request`. | > 10/min | `rate_limited`: reducir requests paralelos, aumentar cache. `timeout`: verificar conectividad. `server_error`: activar fallback. |
| 11 | `surge_active_gauge` | Gauge | `zone_id`, `zone_name` | Multiplicador de surge activo por zona. Valor 1.0 = sin surge. Permite visualizar mapa de calor de surge en Grafana. | > 3.0 durante 30 min en cualquier zona | Verificar si el surge es legítimo (demanda real) o si hay un error en el cálculo. Alertar a operaciones. |
| 12 | `quote_expired_total` | Counter | `quote_type` | Cotizaciones que expiraron sin ser usadas en un booking. Indica fricción en el flujo de reserva. | Rate > 50% de quotes generadas | UX issue: el usuario tarda mucho en confirmar. Considerar extender TTL de quotes o simplificar flujo de pago. |
| 13 | `fare_reconciliation_delta_seconds` | Histogram | `quote_type`, `route_id` | Diferencia entre fare cotizado y fare real post-viaje. Solo informativo (upfront pricing = delta 0 para cliente). | p95 delta > 20% del fare original | Reglas de pricing desactualizadas. Revisar pricing_rules y distancias de ruta. |

### booking-service

| # | Métrica | Tipo | Labels | Descripción | Umbral de alerta | Acción sugerida |
|---|---------|------|--------|-------------|-----------------|----------------|
| 14 | `booking_created_total` | Counter | `route_id`, `schedule_id`, `category` | Bookings creados (estado PENDING_PAYMENT). Métrica principal de volumen. | Rate < 1/hora en horario operativo (06:00–22:00) | Verificar estado de la app móvil, revisar si hay errores en el flujo de booking, confirmar que pricing-service responde. |
| 15 | `booking_cancelled_total` | Counter | `reason`, `policy`, `route_id` | Cancelaciones por motivo. `reason`: `client_voluntary`, `payment_failed`, `no_driver`, `admin_cancel`, `system_timeout`. `policy`: `FULL_REFUND`, `PARTIAL_30`, `NO_REFUND_70`. | `reason=payment_failed` > 20% del total | Problema con gateway de pagos. Verificar métricas de payment-service. Si `admin_cancel` alto → investigar causa operativa. |
| 16 | `cancellation_refund_amount_total` | Counter | `policy`, `currency` | Monto total de reembolsos por cancelaciones (USD). Permite calcular impacto financiero de cancelaciones. | > $500/día | Revisar patrones de cancelación. Si mayoría son >30min: ajustar políticas de overbooking. Si <5min: mejorar UX de confirmación. |
| 17 | `booking_state_transition_total` | Counter | `from_status`, `to_status`, `triggered_by` | Transiciones de estado de bookings. Permite construir el funnel conversion en Grafana. | `PENDING_PAYMENT→CANCELLED_SYSTEM` > 10% | Problema de pagos. Correlacionar con `payment_failure` metrics. |
| 18 | `outbox_lag_seconds` | Gauge | `service` | Diferencia entre now() y created_at del evento outbox más antiguo en PENDING. Indica backpressure en el sistema de eventos. | > 30s durante 5 min | Worker saturado o RabbitMQ con problemas. Escalar workers, verificar conexión a RabbitMQ, revisar dead letters. |
| 19 | `outbox_dead_letters_total` | Counter | `event_type`, `service` | Eventos que fallaron 5 veces y fueron movidos a DEAD_LETTER. Requieren intervención manual. | > 0 | Acción inmediata: revisar el error en logs, verificar el servicio consumidor, re-enqueue manualmente tras fix. |
| 20 | `trip_instance_fill_rate` | Histogram | `route_id`, `schedule_id` | Porcentaje de ocupación al momento de LOCKED (passengers_count/capacity). Buckets: 0.25, 0.5, 0.75, 1.0. | p50 < 0.25 (25%) durante 7 días | Ruta no es rentable a nivel de ocupación. Considerar consolidar horarios, ajustar pricing (bajar occ_mult), o marketing. |

### location-service

| # | Métrica | Tipo | Labels | Descripción | Umbral de alerta | Acción sugerida |
|---|---------|------|--------|-------------|-----------------|----------------|
| 21 | `ping_received_total` | Counter | `source` | Pings GPS recibidos. `source`: `http`, `websocket`. Métrica de throughput del servicio más demandante. | Rate < 100/min con > 10 drivers online | Drivers no están transmitiendo GPS. Verificar app móvil del conductor, conectividad WebSocket. |
| 22 | `ping_rate_per_driver` | Gauge | `driver_id`, `trip_active` | Rate de pings por segundo por conductor. `trip_active`: true durante viaje (expected: 0.33/s = cada 3s), false en idle (expected: 0.1/s = cada 10s). | < 0.1/s con `trip_active=true` durante 30s | Driver con problemas de GPS/conectividad. Emitir driver.gps_warning (ver Caso 5E). |
| 23 | `websocket_connections_gauge` | Gauge | `type` | Conexiones WebSocket activas. `type`: `driver_tracking`, `passenger_tracking`. | `driver_tracking` < online_drivers * 0.5 | Muchos conductores usando HTTP ping en vez de WebSocket. Verificar compatibilidad de versión de app. |
| 24 | `geofence_events_total` | Counter | `event_type`, `fence_type` | Eventos de geofence detectados. `event_type`: `ENTER`, `EXIT`. `fence_type`: `PICKUP_ZONE`, `DROPOFF_ZONE`, `STOP_RADIUS`, `OPERATING_BOUNDARY`. | `OPERATING_BOUNDARY` EXIT > 5/hora por driver | Conductor saliendo de zona operativa frecuentemente. Verificar si la zona está bien definida o si el driver hace viajes fuera de zona. |
| 25 | `driver_offline_detected_total` | Counter | `reason` | Conductores detectados como offline. `reason`: `gps_timeout`, `explicit_logout`, `app_background`. | `gps_timeout` > 3/hora con viajes activos | Problema sistémico de conectividad. Verificar provider de telecom, considerar fallback a pings HTTP más frecuentes. |
| 26 | `timescaledb_compression_ratio` | Gauge | `hypertable` | Ratio de compresión de TimescaleDB por hypertable. Monitoreo de eficiencia de almacenamiento. | < 5:1 | Revisar política de compresión, verificar que el segmentby está bien configurado. |

### payment-service

| # | Métrica | Tipo | Labels | Descripción | Umbral de alerta | Acción sugerida |
|---|---------|------|--------|-------------|-----------------|----------------|
| 27 | `payment_charge_total` | Counter | `gateway`, `status`, `category` | Intentos de cobro por gateway y resultado. `status`: `success`, `failed`, `pending`. | `failed` / total > 10% durante 15 min | Problema con gateway. Si un solo gateway: activar fallback. Revisar tipos de error (fondos, tarjeta expirada vs error técnico). |
| 28 | `payment_charge_latency_seconds` | Histogram | `gateway` | Latencia del cobro completo (incluyendo retries). Buckets: 0.5, 1, 2, 5, 10, 30, 60s. | p95 > 10s | Gateway lento. Si consistente: reducir timeout, activar circuit breaker. Si intermitente: backoff adaptativo. |
| 29 | `refund_processed_total` | Counter | `reason`, `policy` | Refunds procesados. `reason`: `client_cancel`, `system_cancel`, `admin_force`, `no_show_partial`. | Total > $1000/día | Revisar causa raíz de cancelaciones. Si `system_cancel` alto: problema técnico. Si `client_cancel`: UX o pricing issue. |
| 30 | `driver_payout_total` | Counter | `batch_id`, `status` | Payouts individuales procesados. `status`: `completed`, `failed`. | `failed` > 0 | Verificar datos bancarios del conductor, validar con gateway de payouts. Notificar al conductor si falla. |

### General (todos los servicios)

| # | Métrica | Tipo | Labels | Descripción | Umbral de alerta | Acción sugerida |
|---|---------|------|--------|-------------|-----------------|----------------|
| 31 | `http_requests_total` | Counter | `service`, `method`, `path`, `status_code` | Total de requests HTTP recibidos. Base para calcular error rate y throughput por servicio. | 5xx rate > 1% durante 5 min | Investigar logs del servicio afectado. Correlacionar con deployment reciente. Activar rollback si es post-deploy. |
| 32 | `http_request_duration_seconds` | Histogram | `service`, `method`, `path` | Latencia de endpoints HTTP. Buckets: 0.01, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10s. | p99 > 5s en cualquier endpoint crítico | Profiling del endpoint. Verificar queries lentas (metric #35), connection pool exhaustion, N+1 queries. |
| 33 | `http_requests_in_flight` | Gauge | `service` | Requests HTTP actualmente en proceso. Indicador de carga concurrente. | > 80% del pool de workers/goroutines | Escalar horizontalmente. Si un solo servicio: investigar bottleneck (DB, Redis, external API). |
| 34 | `circuit_breaker_state` | Gauge | `service`, `target_service` | Estado del circuit breaker. 0=closed, 1=half-open, 2=open. | Estado 2 (open) durante > 5 min | El servicio target no responde. Verificar health del target, revisar logs. Si es externo (Mapbox, Stripe): activar fallback. |
| 35 | `db_query_duration_seconds` | Histogram | `service`, `query_name`, `table` | Latencia de queries a PostgreSQL. `query_name` es un identificador semántico (ej: `find_trip_by_schedule`). Buckets: 0.001, 0.005, 0.01, 0.05, 0.1, 0.5, 1, 5s. | p99 > 500ms para cualquier query | Revisar EXPLAIN ANALYZE, verificar índices faltantes, connection pool sizing, vacuum stats. |
| 36 | `db_connection_pool_usage` | Gauge | `service`, `state` | Conexiones al DB pool. `state`: `active`, `idle`, `waiting`. | `waiting` > 0 durante 1 min | Pool agotado. Aumentar max_connections, optimizar queries lentas, considerar connection pooler (PgBouncer). |
| 37 | `redis_op_duration_seconds` | Histogram | `service`, `command`, `key_prefix` | Latencia de operaciones Redis. `command`: `GET`, `SET`, `SETNX`, `EVAL` (Lua), `GEORADIUS`. Buckets: 0.0005, 0.001, 0.005, 0.01, 0.05, 0.1s. | p99 > 50ms | Redis sobrecargado. Verificar memory usage, slow log, número de keys. Si GEORADIUS lento: optimizar radio de búsqueda. |
| 38 | `redis_connection_errors_total` | Counter | `service` | Errores de conexión a Redis. Incluye timeouts, connection refused, pool exhausted. | > 0 durante 1 min | Verificar estado del cluster Redis, network connectivity, max connections. Restart si necesario. |
| 39 | `rabbitmq_publish_latency_seconds` | Histogram | `service`, `exchange` | Latencia de publicación a RabbitMQ (con confirm). Buckets: 0.001, 0.005, 0.01, 0.05, 0.1, 0.5, 1s. | p95 > 200ms | RabbitMQ saturado. Verificar queue depths, consumer throughput, disk I/O. Considerar agregar consumers. |
| 40 | `rabbitmq_consume_lag_seconds` | Gauge | `service`, `queue` | Lag del consumer (diferencia entre timestamp del mensaje y procesamiento). Indica backpressure. | > 10s durante 5 min | Consumer no puede seguir el ritmo. Escalar consumers, optimizar handler, verificar si hay retry storms. |

### Dashboard Grafana sugeridos

1. **Operations Overview**: métricas 14, 15, 31, 32 — funnel de bookings, error rates, latencias
2. **Matching Health**: métricas 1-7 — success rate, latencia, lock contention, disponibilidad de vehículos
3. **Pricing & Revenue**: métricas 8-13 — latencia de quotes, surge map, cache hit ratio de Mapbox
4. **Payment Flow**: métricas 27-30 — charge success rate por gateway, refund volume, payout status
5. **Infrastructure**: métricas 31-40 — HTTP throughput, DB/Redis health, RabbitMQ lag, circuit breakers
6. **Real-time GPS**: métricas 21-26 — ping rate, WebSocket connections, geofence events, driver connectivity
