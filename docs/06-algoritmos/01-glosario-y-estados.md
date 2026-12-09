# RUKY — Especificación de Algoritmos: Glosario y Máquinas de Estado

---

## SECCIÓN 1 — Glosario Operativo

| Término | Definición |
|---------|-----------|
| **trip_instance** | Instancia concreta de un viaje programado en una fecha específica. Se crea cuando el primer pasajero reserva en un `schedule` para una fecha dada. Contiene la capacidad real, el conteo de pasajeros y el estado operativo del viaje. PK: UUID. Unicidad: `(schedule_id, departure_date)` por vehículo. |
| **booking** | Reserva individual de 1-4 asientos realizada por un cliente en un `trip_instance`. Representa el contrato entre pasajero y plataforma: incluye parada de subida, parada de bajada, tarifa bloqueada y estado de pago. Ciclo de vida completo desde `PENDING_PAYMENT` hasta `COMPLETED` o cancelación. |
| **assignment** | Vínculo entre un `booking` y un conductor/vehículo dentro de un `trip_instance`. En modo compartido se asigna al crear el trip_instance; en modo on-demand se busca conductor activamente. Registra `score_breakdown` del matching y mantiene historial de intentos fallidos. |
| **departure_lock** | Umbral temporal (configurable, default 2 minutos) antes de la hora de salida a partir del cual no se aceptan nuevas reservas ni cancelaciones. Cuando `departure_time - now() < departure_lock`, el `trip_instance` transiciona a estado `LOCKED` y el sistema rechaza mutaciones sobre sus bookings. |
| **fare_lock** | Tarifa cotizada y aceptada por el cliente que queda fijada (`locked_fare`) al momento de crear el booking. Independientemente de cambios posteriores en reglas de pricing, ocupación o surge, el cliente paga exactamente esta cantidad. La reconciliación ajusta solo la distribución plataforma/conductor. |
| **fill_threshold** | Porcentaje mínimo de ocupación (configurable por ruta, default 25% = 1 de 4 asientos) requerido para que un `trip_instance` se considere económicamente viable. Si al momento del `departure_lock` la ocupación está por debajo, el sistema puede cancelar el viaje y reasignar pasajeros a otro horario. |
| **reconciliation** | Proceso post-viaje que compara la tarifa cotizada (`locked_fare`) con los parámetros reales del viaje (ocupación final, paradas efectivas, distancia). Calcula la distribución final entre plataforma (`platform_fee`) y conductor (`driver_earning`), y emite evento para payment-service. |
| **distributed_lock** | Mecanismo de exclusión mutua implementado con Redis `SETNX` + TTL para serializar operaciones concurrentes sobre un mismo recurso (ej: asientos de un trip_instance). Usa token UUID para release seguro vía Lua script atómico. TTL=5s, max_retries=3, backoff=100ms. |
| **idempotency_key** | Token único (UUID v4) enviado por el cliente en el header `Idempotency-Key` de operaciones POST críticas. Se persiste en tabla `idempotency_keys` con hash SHA-256 del body y la respuesta cacheada. Garantiza que reintentos de red no produzcan duplicados. TTL: 24 horas. |
| **geofence_hit** | Evento generado cuando un conductor entra o sale de una zona geográfica definida (radio de parada, zona de pickup, límite operativo). Detectado por location-service comparando cada GPS ping contra polígonos PostGIS. Tipos: `ENTER`/`EXIT` × `PICKUP_ZONE`/`DROPOFF_ZONE`/`OPERATING_BOUNDARY`/`STOP_RADIUS`. |
| **dispatch_offer** | Propuesta enviada a un conductor específico durante el flujo on-demand. **Vigente (2026-11-19):** el conductor tiene 30 s; la app la obtiene con `GET /dispatch/offers/me` (cada 3 s). Si vence sin respuesta, el conductor vuelve a ser candidato en la siguiente ronda; si la rechaza, no. La búsqueda sigue hasta `DISPATCH_SEARCH_WINDOW_MINUTES` (por defecto 5 min) con radio 5→10→15 km. |
| **scheduled reservation** | Un conductor «toma» una carrera programada (`dispatch_scheduled_reservations`) hasta 15 min antes; al activarse se le asigna directo. |
| **surge_zone** | Zona geográfica (polígono PostGIS) con multiplicador de tarifa temporal activado por alta demanda o baja oferta. Rango permitido: 1.0x–5.0x. Tiene `expires_at` obligatorio; el multiplicador decae gradualmente. Calculado por analytics pipeline y aplicado en pricing-service. |

---

## SECCIÓN 2 — Máquina de Estados: Booking

### Diagrama

```mermaid
stateDiagram-v2
    [*] --> PENDING_PAYMENT : POST /bookings\n(CLIENT)

    PENDING_PAYMENT --> PAID : payment.succeeded\n(SYSTEM)\n📱 booking_confirmed
    PENDING_PAYMENT --> CANCELLED_SYSTEM : payment.failed after 3 retries\n(SYSTEM)\n📱 payment_failed
    PENDING_PAYMENT --> CANCELLED_CLIENT : POST /bookings/:id/cancel\n(CLIENT)\n📱 booking_cancelled

    PAID --> ASSIGNED : match.assigned\n(SYSTEM)\n📱 driver_assigned
    PAID --> CANCELLED_CLIENT : POST /bookings/:id/cancel\n(CLIENT)\n📱 booking_cancelled + refund
    PAID --> CANCELLED_SYSTEM : trip.cancelled\n(SYSTEM)\n📱 trip_cancelled + refund

    ASSIGNED --> DRIVER_ON_WAY : trip.started\n(DRIVER)\n📱 driver_on_way
    ASSIGNED --> CANCELLED_CLIENT : POST /bookings/:id/cancel\n(CLIENT)\n📱 booking_cancelled + partial refund
    ASSIGNED --> CANCELLED_SYSTEM : driver.disappeared\n(SYSTEM)\n📱 driver_reassignment / trip_cancelled

    DRIVER_ON_WAY --> DRIVER_ARRIVED : geofence.pickup_enter\n(SYSTEM)\n📱 driver_arrived
    DRIVER_ON_WAY --> CANCELLED_CLIENT : POST /bookings/:id/cancel\n(CLIENT)\n📱 booking_cancelled + partial refund
    DRIVER_ON_WAY --> CANCELLED_SYSTEM : driver.disappeared\n(SYSTEM)\n📱 reassigning_driver

    DRIVER_ARRIVED --> ON_BOARD : POST /trips/:id/board\n(DRIVER)\n📱 trip_boarding
    DRIVER_ARRIVED --> NO_SHOW : POST /trips/:id/no-show\n(DRIVER, after wait)\n📱 no_show_charged
    DRIVER_ARRIVED --> CANCELLED_CLIENT : POST /bookings/:id/cancel\n(CLIENT)\n📱 booking_cancelled + fee

    ON_BOARD --> COMPLETED : POST /trips/:id/complete\n(DRIVER)\n📱 trip_completed + rating_reminder
    ON_BOARD --> CANCELLED_SYSTEM : emergency / incident\n(ADMIN)\n📱 trip_interrupted + refund

    COMPLETED --> REFUNDED : admin.force_refund\n(ADMIN)\n📱 refund_processed

    CANCELLED_CLIENT --> REFUNDED : refund.processed\n(SYSTEM)\n📱 refund_processed
    CANCELLED_SYSTEM --> REFUNDED : refund.processed\n(SYSTEM)\n📱 refund_processed
    NO_SHOW --> [*]
    REFUNDED --> [*]
    COMPLETED --> [*]
```

### Tabla de Estados

| Estado | Descripción | Transiciones posibles | Notificación emitida |
|--------|-------------|----------------------|---------------------|
| `PENDING_PAYMENT` | Booking creado, esperando confirmación de cobro del payment gateway. TTL: 10 minutos antes de auto-cancelación. | → `PAID` (pago exitoso) | `booking_pending` (push al cliente) |
| | | → `CANCELLED_SYSTEM` (pago fallido tras 3 reintentos) | `payment_failed` (push + SMS) |
| | | → `CANCELLED_CLIENT` (cliente cancela antes de pagar) | `booking_cancelled` (push) |
| `PAID` | Pago confirmado. El booking está en cola para asignación de conductor/vehículo. | → `ASSIGNED` (matching asigna conductor) | `booking_confirmed` (push + SMS) |
| | | → `CANCELLED_CLIENT` (cliente cancela — refund 100%) | `booking_cancelled` + `refund_initiated` |
| | | → `CANCELLED_SYSTEM` (viaje cancelado por sistema) | `trip_cancelled` + `refund_initiated` |
| `ASSIGNED` | Conductor y vehículo asignados. Visible para el conductor en su lista de viajes. | → `DRIVER_ON_WAY` (conductor inicia viaje) | `driver_assigned` (push: nombre, placa, foto) |
| | | → `CANCELLED_CLIENT` (cancela con posible penalización) | `booking_cancelled` |
| | | → `CANCELLED_SYSTEM` (driver desaparece, reasignación falla) | `driver_reassignment` o `trip_cancelled` |
| `DRIVER_ON_WAY` | El conductor inició la ruta hacia las paradas de recogida. GPS activo cada 3s. | → `DRIVER_ARRIVED` (geofence detecta llegada a parada) | `driver_on_way` (push con ETA) |
| | | → `CANCELLED_CLIENT` (penalización según tiempo restante) | `booking_cancelled` |
| | | → `CANCELLED_SYSTEM` (driver sin GPS >60s) | `reassigning_driver` |
| `DRIVER_ARRIVED` | Conductor dentro del radio de la parada de recogida (50m). Temporizador de espera de 3 minutos. | → `ON_BOARD` (conductor confirma abordaje) | `driver_arrived` (push + SMS) |
| | | → `NO_SHOW` (3 min de espera cumplidos, conductor marca no-show) | `no_show_charged` (push + SMS) |
| | | → `CANCELLED_CLIENT` (cancela en parada — fee 70%) | `booking_cancelled` |
| `ON_BOARD` | Pasajero a bordo del vehículo. Viaje en curso. | → `COMPLETED` (conductor completa el viaje) | `trip_boarding` (push) |
| | | → `CANCELLED_SYSTEM` (emergencia/incidente — admin) | `trip_interrupted` + `refund_initiated` |
| `COMPLETED` | Viaje finalizado exitosamente. Fare reconciliado. Rating habilitado por 48h. | → `REFUNDED` (admin fuerza refund post-viaje) | `trip_completed` + `rating_reminder` (push, 30 min después) |
| `CANCELLED_CLIENT` | Cancelado por el cliente. Refund según política temporal. | → `REFUNDED` (refund procesado) | `booking_cancelled` (push) |
| `CANCELLED_SYSTEM` | Cancelado por el sistema (pago fallido, driver desapareció, viaje cancelado). | → `REFUNDED` (refund procesado) | `trip_cancelled` (push + SMS) |
| `NO_SHOW` | Cliente no se presentó. Fee del 50% cobrado. Estado terminal. | _(terminal)_ | `no_show_charged` (push + SMS) |
| `REFUNDED` | Refund procesado exitosamente. Estado terminal. | _(terminal)_ | `refund_processed` (push + email) |

### Reglas de transición

1. **Solo transiciones definidas**: cualquier intento de transición no listada retorna `400 INVALID_STATE_TRANSITION`.
2. **Logging obligatorio**: cada transición inserta un registro en `booking_state_log` con `from_status`, `to_status`, `triggered_by`, `actor_id`, `metadata` (JSON), `created_at`.
3. **Concurrencia**: las transiciones usan `UPDATE ... WHERE id = ? AND status = ? RETURNING *` para evitar race conditions. Si 0 rows affected → `409 CONFLICT`.
4. **Idempotencia**: transiciones repetidas al mismo estado destino retornan 200 con el estado actual (no error).

---

## SECCIÓN 3 — Máquina de Estados: TripInstance

### Diagrama

```mermaid
stateDiagram-v2
    [*] --> SCHEDULED : schedule activo + fecha futura\n(SYSTEM)

    SCHEDULED --> OPEN : primer booking creado\n(SYSTEM)\n📱 (ninguna)
    SCHEDULED --> CANCELLED : admin.cancel_schedule\n(ADMIN)\n📱 schedule_cancelled (masivo)

    OPEN --> OPEN : más bookings / cancelaciones\n(SYSTEM)
    OPEN --> LOCKED : departure_time - now() <= 2min\n(SYSTEM cron)\n📱 trip_departing_soon
    OPEN --> CANCELLED : admin.cancel_trip\n(ADMIN)\n📱 trip_cancelled (a todos)
    OPEN --> CANCELLED : fill_threshold no alcanzado al lock\n(SYSTEM)\n📱 trip_low_demand_cancelled

    LOCKED --> IN_PROGRESS : POST /trips/:id/start\n(DRIVER)\n📱 trip_started (a pasajeros)
    LOCKED --> CANCELLED : driver no inicia en 10 min\n(SYSTEM)\n📱 trip_cancelled + refunds
    LOCKED --> CANCELLED : admin.cancel_trip\n(ADMIN)\n📱 trip_cancelled

    IN_PROGRESS --> COMPLETED : POST /trips/:id/complete\n(DRIVER)\n📱 trip_completed (a pasajeros)
    IN_PROGRESS --> CANCELLED : emergencia\n(ADMIN)\n📱 trip_emergency_stop

    COMPLETED --> [*]
    CANCELLED --> [*]
```

### Tabla de Estados

| Estado | Descripción | Transiciones posibles | Notificación emitida |
|--------|-------------|----------------------|---------------------|
| `SCHEDULED` | Estado inicial virtual: existe un schedule activo para esta ruta/fecha pero aún no se ha creado el registro `trip_instance` (se crea lazy al primer booking). | → `OPEN` (primer booking llega) | Ninguna |
| | | → `CANCELLED` (admin cancela schedule) | `schedule_cancelled` (masivo a afectados) |
| `OPEN` | Trip instance creada y aceptando reservas. `passengers_count` se incrementa/decrementa con cada booking/cancelación. | → `OPEN` (booking add/remove) | Ninguna (actualizaciones internas) |
| | | → `LOCKED` (cron detecta `departure_time - now() <= 2min`) | `trip_departing_soon` (push a pasajeros y conductor) |
| | | → `CANCELLED` (admin cancela o fill_threshold no alcanzado) | `trip_cancelled` o `trip_low_demand_cancelled` |
| `LOCKED` | No se aceptan más reservas ni cancelaciones de cliente. El conductor debe iniciar el viaje. Timeout de 10 minutos. | → `IN_PROGRESS` (conductor presiona "Iniciar viaje") | `trip_locked` (push a conductor) |
| | | → `CANCELLED` (conductor no inicia en 10 min o admin cancela) | `trip_cancelled` + refunds automáticos |
| `IN_PROGRESS` | Viaje en curso. GPS del conductor se transmite cada 3 segundos. Se procesan abordajes y no-shows en cada parada. | → `COMPLETED` (conductor completa viaje) | `trip_started` (push a pasajeros con ETA) |
| | | → `CANCELLED` (emergencia — solo admin) | `trip_emergency_stop` + refunds proporcionales |
| `COMPLETED` | Viaje finalizado. Trigger de reconciliación de tarifas y habilitación de ratings. Estado terminal. | _(terminal)_ | `trip_completed` (push a todos los pasajeros) |
| `CANCELLED` | Viaje cancelado. Todos los bookings activos se mueven a `CANCELLED_SYSTEM` con refund automático. Estado terminal. | _(terminal)_ | `trip_cancelled` (push + SMS a pasajeros y conductor) |

### Reglas de negocio

1. **Creación lazy**: el `trip_instance` no existe hasta que llega el primer booking. Evita crear instancias vacías para schedules sin demanda.
2. **Lock automático**: un cron job (cada 30 segundos) busca trips en `OPEN` con `departure_time - now() <= departure_lock` y los transiciona a `LOCKED`.
3. **Fill threshold check**: al transicionar a `LOCKED`, si `passengers_count / capacity < fill_threshold`, el sistema puede cancelar el viaje (configurable por ruta; default: deshabilitado).
4. **Timeout en LOCKED**: si el conductor no inicia el viaje dentro de 10 minutos post-lock, se cancela automáticamente con refund total a todos los pasajeros.
5. **Capacidad dinámica**: al completar el viaje, `passengers_count` refleja solo los pasajeros que efectivamente abordaron (restando no-shows y cancelaciones tardías).

---

## SECCIÓN 4 — Máquina de Estados: DispatchRequest (Fase 2)

### Diagrama

```mermaid
stateDiagram-v2
    [*] --> QUOTED : POST /pricing/quotes/ondemand\n(CLIENT)

    QUOTED --> SEARCHING : POST /dispatch/requests\n(CLIENT, Idempotency-Key)\n📱 searching_driver
    QUOTED --> [*] : quote expires (90s)\n(SYSTEM)

    SEARCHING --> ASSIGNED : dispatch_offer.accepted\n(DRIVER)\n📱 driver_assigned (a cliente)
    SEARCHING --> CANCELLED : POST /dispatch/requests/:id/cancel\n(CLIENT)\n📱 request_cancelled
    SEARCHING --> CANCELLED : vence la ventana de búsqueda (5 min por defecto)\n(SYSTEM, NO_DRIVERS_AVAILABLE)\n📱 no_driver_found

    ASSIGNED --> DRIVER_EN_ROUTE : conductor confirma y navega\n(SYSTEM auto)\n📱 driver_en_route (ETA)
    ASSIGNED --> CANCELLED : POST /dispatch/requests/:id/cancel\n(CLIENT, fee)\n📱 request_cancelled
    ASSIGNED --> SEARCHING : driver.cancel_accepted\n(DRIVER)\n📱 reassigning_driver

    DRIVER_EN_ROUTE --> DRIVER_ARRIVED : POST /dispatch/:id/arrived\n(DRIVER)\n📱 driver_arrived
    DRIVER_EN_ROUTE --> CANCELLED : POST /dispatch/requests/:id/cancel\n(CLIENT, fee)\n📱 request_cancelled
    DRIVER_EN_ROUTE --> SEARCHING : driver.disappeared (60s no GPS)\n(SYSTEM)\n📱 reassigning_driver

    DRIVER_ARRIVED --> ON_TRIP : POST /dispatch/:id/start + OTP\n(DRIVER)\n📱 trip_started
    DRIVER_ARRIVED --> CANCELLED : no-show after 5 min\n(DRIVER/SYSTEM)\n📱 no_show_fee
    DRIVER_ARRIVED --> CANCELLED : POST /dispatch/requests/:id/cancel\n(CLIENT, fee 100%)\n📱 request_cancelled

    ON_TRIP --> COMPLETED : POST /dispatch/:id/complete\n(DRIVER)\n📱 trip_completed + receipt
    ON_TRIP --> CANCELLED : emergencia\n(ADMIN)\n📱 trip_emergency

    COMPLETED --> [*]
    CANCELLED --> [*]
```

> **Implementación vigente (2026-11-19):** el estado `DRIVER_EN_ROUTE` no existe como estado aparte
> (ASSIGNED cubre el trayecto al punto de recogida). Las carreras programadas empiezan en
> `SCHEDULED` y pasan a `ASSIGNED` (si un conductor la tomó) o a `SEARCHING` 15 min antes de la
> recogida. La cotización no bloquea la solicitud cuando no hay conductores cerca.

### Tabla de Estados

| Estado | Descripción | Transiciones posibles | Notificación emitida |
|--------|-------------|----------------------|---------------------|
| `QUOTED` | Cliente obtuvo cotización de pricing-service. Tiene 90 segundos para confirmar y crear el dispatch request. | → `SEARCHING` (cliente confirma) | Ninguna (UI muestra precio) |
| | | → _(expirado)_ (90s sin acción) | Ninguna |
| `SEARCHING` | Sistema busca conductor disponible. Envía dispatch_offer al mejor candidato (scoring). Timeout por offer: 15s. Máximo 3 intentos. | → `ASSIGNED` (conductor acepta) | `searching_driver` (push: "Buscando conductor...") |
| | | → `CANCELLED` (cliente cancela o 3 rechazos) | `request_cancelled` o `no_driver_found` |
| `ASSIGNED` | Conductor aceptó el viaje. Se muestra info del conductor y ETA al cliente. | → `DRIVER_EN_ROUTE` (automático tras aceptación) | `driver_assigned` (push: nombre, foto, placa, ETA) |
| | | → `CANCELLED` (cliente cancela — fee según policy) | `request_cancelled` |
| | | → `SEARCHING` (conductor cancela — penalización al driver) | `reassigning_driver` |
| `DRIVER_EN_ROUTE` | Conductor navegando al punto de recogida. GPS transmitido al cliente via WebSocket cada 3s. | → `DRIVER_ARRIVED` (conductor llega y confirma) | `driver_en_route` (push con ETA actualizado) |
| | | → `CANCELLED` (cliente cancela — fee) | `request_cancelled` |
| | | → `SEARCHING` (driver sin GPS >60s — reasignación) | `reassigning_driver` |
| `DRIVER_ARRIVED` | Conductor en punto de recogida. Timer de espera: 5 minutos (configurable). Cliente recibe OTP de 4 dígitos para confirmar identidad. | → `ON_TRIP` (conductor ingresa OTP correcto) | `driver_arrived` (push + SMS con OTP) |
| | | → `CANCELLED` (no-show tras 5 min) | `no_show_fee` (cobro al cliente) |
| | | → `CANCELLED` (cliente cancela — fee 100%) | `request_cancelled` |
| `ON_TRIP` | Viaje en curso. GPS activo, tracking en tiempo real para el cliente. Fare es upfront (precio fijo cotizado). | → `COMPLETED` (conductor finaliza) | `trip_started` (push) |
| | | → `CANCELLED` (emergencia — solo admin) | `trip_emergency` + refund |
| `COMPLETED` | Viaje finalizado. Reconciliación automática (upfront: cliente paga lo cotizado). Rating habilitado 48h. Estado terminal. | _(terminal)_ | `trip_completed` + `receipt` (push + email) |
| `CANCELLED` | Cancelado en cualquier punto. Fee y refund según el estado en que se canceló. Estado terminal. | _(terminal)_ | Según contexto (ver tabla de fees abajo) |

### Tabla de Fees de Cancelación (Dispatch On-Demand)

| Estado al cancelar | Actor | Fee al cliente | Refund | Penalización driver |
|-------------------|-------|---------------|--------|-------------------|
| `SEARCHING` | CLIENT | 0% | 100% | N/A |
| `SEARCHING` | SYSTEM (no driver) | 0% | 100% | N/A |
| `ASSIGNED` | CLIENT | 15% del fare | 85% | N/A |
| `ASSIGNED` | DRIVER | 0% | 100% | Incrementa rejection_rate |
| `DRIVER_EN_ROUTE` | CLIENT | 30% del fare | 70% | N/A |
| `DRIVER_EN_ROUTE` | SYSTEM (driver lost) | 0% | 100% | Driver marcado OFFLINE |
| `DRIVER_ARRIVED` | CLIENT | 100% del fare | 0% | N/A |
| `DRIVER_ARRIVED` | DRIVER/SYSTEM (no-show) | 50% cobrado | 0% | N/A (driver recibe 25%) |
| `ON_TRIP` | ADMIN (emergencia) | 0% | 100% proporcional | N/A |
