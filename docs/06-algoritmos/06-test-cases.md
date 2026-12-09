# RUKY — Tabla de Casos de Prueba

---

## SECCIÓN 9 — Tabla de Casos de Prueba

| ID | Categoría | Escenario | Input | Estado inicial | Resultado esperado | Código de error |
|----|-----------|-----------|-------|----------------|-------------------|----------------|
| **T01** | happy_path | Booking exitoso: 1 seat, ruta completa | `{route_id: R1, seats: 1, date: 2026-06-01}` | trip OPEN, 2/4 ocupados | Booking PENDING_PAYMENT, trip passengers_count=3 | — |
| **T02** | happy_path | Booking exitoso: 4 seats, trip vacío | `{seats: 4, fare_quote_id: Q1}` | No existe trip_instance → se crea | Trip OPEN creado, booking con 4 seats, passengers_count=4 | — |
| **T03** | happy_path | Pago exitoso transiciona booking | `payment.succeeded {booking_id: B1}` | Booking PENDING_PAYMENT | Booking PAID → ASSIGNED, notificación booking_confirmed | — |
| **T04** | happy_path | Cancelación >30 min, refund total | `{booking_id: B1, reason: "cambio de planes"}` | Booking PAID, departure en 2 horas | CANCELLED_CLIENT, refund_amount=locked_fare, fee=0 | — |
| **T05** | happy_path | Trip completo: start → board → complete | `POST /trips/:id/start, /board, /complete` | Trip LOCKED, 3 bookings ASSIGNED | Trip COMPLETED, bookings COMPLETED, reconciliation emitida | — |
| **T06** | race_condition | Dos bookings simultáneos, 1 cupo libre | Request A: 1 seat, Request B: 1 seat | trip passengers_count=3, capacity=4 | A obtiene lock, inserta booking; B espera, revalida, crea nuevo trip | — |
| **T07** | race_condition | Booking + cancelación simultáneos | Request A: booking 1 seat, Request B: cancel booking X | trip passengers_count=3 | Ambos adquieren lock secuencialmente; passengers_count consistente | — |
| **T08** | race_condition | Doble submit con misma Idempotency-Key | Dos POST /bookings con misma key y mismo body | Ningún booking previo | Primer request crea booking; segundo retorna respuesta cacheada con header X-Idempotency-Replayed | — |
| **T09** | edge_case_temporal | Booking a 2 min de departure (borde del lock) | `{date: hoy, schedule con departure_time en +2min}` | trip OPEN | DEPARTURE_LOCK_ACTIVE — reserva rechazada | `DEPARTURE_LOCK_ACTIVE` |
| **T10** | edge_case_temporal | Booking a 3 min de departure (justo dentro) | `{date: hoy, schedule con departure_time en +3min}` | trip OPEN, 1/4 ocupados | Booking creado exitosamente (3 > 2 min threshold) | — |
| **T11** | edge_case_temporal | Cotización expirada (5 min + 1 segundo) | `{fare_quote_id: Q_expired}` | Quote creada hace 5min 1s | Booking rechazado — quote expirada | `FARE_EXPIRED` |
| **T12** | payment_failure | Pago falla 3 veces → booking cancelado | `payment.failed {booking_id: B2, attempts: 3}` | Booking PENDING_PAYMENT | CANCELLED_SYSTEM, passengers_count decrementado, notificación payment_failed | — |
| **T13** | payment_failure | Gateway timeout → resolución por polling | `payment.pending {booking_id: B3}` | Booking PENDING_PAYMENT | payment-service poll cada 30s; resuelve a COMPLETED o FAILED en ≤5 min | — |
| **T14** | payment_failure | Refund parcial falla en gateway | `refund {tx_id: T1, amount: 5.00}` → gateway error | Refund PENDING | Retry con backoff (30s, 120s, 300s); si 3 fallos → DEAD_LETTER + alerta admin | — |
| **T15** | service_down | matching-service no disponible | booking.created → call matching_service.assign() | Circuit breaker OPEN | Booking queda en PAID (no ASSIGNED). Retry cuando circuit se cierre. Notificación: "Buscando conductor..." | — |
| **T16** | service_down | Redis caído → lock no adquirible | POST /bookings | Redis no responde | 503 Service Unavailable con Retry-After header | `LOCK_TIMEOUT` |
| **T17** | service_down | RabbitMQ caído → outbox acumula | booking.created en outbox | RabbitMQ sin conexión | Outbox events quedan PENDING. Worker reintenta cada 1s. outbox_lag_seconds crece. Al restaurar, se procesan en orden. | — |
| **T18** | invalid_input | Seats = 0 | `{seats: 0}` | — | 400 Validation Error | `INVALID_SEATS` |
| **T19** | invalid_input | Seats = 5 (excede máximo) | `{seats: 5}` | — | 400 Validation Error | `INVALID_SEATS` |
| **T20** | invalid_input | Parada de subida después de bajada | `{pickup: stop_5, dropoff: stop_2}` | — | 400 Invalid stop combination | `INVALID_STOP_COMBINATION` |
| **T21** | invalid_input | Idempotency-Key reutilizada con body diferente | POST /bookings con key K1, body diferente al original | Key K1 ya existe con hash H1 | 422 Idempotency-Key conflict | `IDEMPOTENCY_KEY_CONFLICT` |
| **T22** | invalid_input | Fare quote de otra ruta | `{route_id: R1, fare_quote_id: Q_for_R2}` | — | 400 Quote no coincide | `QUOTE_MISMATCH` |
| **T23** | authorization | Cliente intenta cancelar booking de otro | `{booking_id: B_of_user_X}` por user Y (CLIENT) | Booking PAID de user X | 403 Forbidden | `FORBIDDEN` |
| **T24** | authorization | Driver marca board sin ser el asignado | POST /trips/:id/board por driver D2 | Trip asignado a driver D1 | 403 Driver no asignado | `DRIVER_NOT_ASSIGNED` |
| **T25** | authorization | Admin (no SUPER_ADMIN) intenta force status | PATCH /bookings/admin/:id/status por ADMIN | Booking COMPLETED | 403 Solo SUPER_ADMIN puede forzar | `FORBIDDEN` |
| **T26** | no_show | No-show tras esperar 3 minutos | POST /trips/:id/no-show después de 3 min en DRIVER_ARRIVED | Booking DRIVER_ARRIVED, 3+ min transcurridos | NO_SHOW, fee 50% cobrado al cliente, driver recibe 25% | — |
| **T27** | no_show | No-show prematuro (1 min de espera) | POST /trips/:id/no-show después de 1 min | Booking DRIVER_ARRIVED, 1 min transcurrido | 422 — debe esperar 2 min más | `NO_SHOW_WAIT_NOT_MET` |
| **T28** | no_show | No-show con booking que no es DRIVER_ARRIVED | POST /trips/:id/no-show | Booking ON_BOARD | 400 Invalid state transition | `INVALID_STATE_TRANSITION` |
| **T29** | cancellation | Cancelación 5-30 min antes → fee 30% | cancel booking, departure en 15 min | Booking ASSIGNED | CANCELLED_CLIENT, refund 70%, fee 30% | — |
| **T30** | cancellation | Cancelación <5 min → fee 70% | cancel booking, departure en 3 min | Booking DRIVER_ON_WAY | CANCELLED_CLIENT, refund 0%, fee 70% | — |
| **T31** | cancellation | Cancelación post-departure por admin | cancel booking, departure fue hace 10 min | Booking ASSIGNED | CANCELLED_SYSTEM (admin), refund 100% (ADMIN_FORCE_REFUND) | — |
| **T32** | cancellation | Admin cancela schedule completo | `{schedule_id: S1, date: 2026-06-01}` | 3 trips OPEN con 8 bookings totales | 3 trips CANCELLED, 8 bookings CANCELLED_SYSTEM, 8 refunds emitidos | — |
| **T33** | cancellation | Cancelar booking ON_BOARD (no permitido) | cancel booking en viaje activo | Booking ON_BOARD | 400 No se puede cancelar viaje en curso | `CANCELLATION_NOT_ALLOWED` |
| **T34** | reconciliation | Reconciliación compartida: ocupación real menor | `{booking_id: B1, actual_passengers: 2}` (cotizado con 4) | Trip COMPLETED, fare cotizado para 4 pax | Distribución ajustada: platform recibe más por menor ocupación. Cliente paga lo cotizado (fare_lock). | — |
| **T35** | reconciliation | Reconciliación on-demand: upfront pricing | `{booking_id: B5, actual_km: 12, actual_min: 35}` (cotizado 10km, 25min) | Dispatch COMPLETED | Cliente paga exactamente lo cotizado (upfront). Diferencia absorbida por driver/platform. | — |
| **T36** | reconciliation | Double reconciliation (idempotente) | `reconcile {booking_id: B1}` dos veces | Primera: procesa. Segunda: ya reconciliada. | Primera: OK. Segunda: 409 ALREADY_RECONCILED. | `ALREADY_RECONCILED` |
| **T37** | race_condition | Driver desaparece con pasajeros a bordo | GPS timeout 60s, trip IN_PROGRESS, 3 bookings ON_BOARD | Trip IN_PROGRESS, driver ONLINE | Intento de reasignación → si falla: CANCELLED, refund proporcional, alerta CRITICAL | — |
| **T38** | edge_case_temporal | Festivo + hora pico: pricing acumulativo | Quote para festivo 24 mayo 2026, 17:45 | Pricing rule con holiday_mult=1.30, peak_mult=1.25 | Ambos multiplicadores se aplican: fare × 1.20 (occ) × 1.25 (peak) × 1.30 (holiday) | — |
| **T39** | happy_path | Dispatch on-demand: flujo completo | POST /dispatch/requests → offer → accept → arrive → start (OTP) → complete | Quote vigente, driver disponible | QUOTED→SEARCHING→ASSIGNED→DRIVER_ARRIVED→ON_TRIP→COMPLETED | — |
| **T40** | service_down | Outbox dead letter tras 5 fallos | Outbox event, RabbitMQ falla 5 veces consecutivas | Event PENDING, attempts=4 | Status DEAD_LETTER, alerta Prometheus, log error | — |
