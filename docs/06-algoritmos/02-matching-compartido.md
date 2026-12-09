# RUKY — Algoritmo de Matching: Modo Compartido

---

## SECCIÓN 5 — Algoritmo de Matching Modo Compartido

### Caso 5A — Happy Path: Cliente Reserva N Puestos

```python
# ═══════════════════════════════════════════════════════════════
# booking-service :: create_booking()
# Orquesta la reserva de asientos en un trip_instance
# ═══════════════════════════════════════════════════════════════

FUNCTION create_booking(
    booking_id: UUID,        # generado por el caller (o idempotency check)
    route_id: UUID,
    schedule_id: UUID,
    date: Date,
    seats: int,
    pickup_stop_id: UUID,
    dropoff_stop_id: UUID,
    fare_quote_id: UUID,
    payment_method_id: UUID,
    user_id: UUID,
    idempotency_key: str
) -> BookingResult:

    # ─── PASO 1: Verificar idempotencia ───────────────────────
    cached = idempotency_store.get(idempotency_key)
    IF cached IS NOT NULL:
        IF cached.request_hash == sha256(request_body):
            RETURN cached.response          # retorno idempotente
        ELSE:
            RAISE IDEMPOTENCY_KEY_CONFLICT  # mismo key, diferente body → 422

    # ─── PASO 2: Validaciones sincrónicas ─────────────────────
    IF seats < 1 OR seats > 4:
        RAISE INVALID_SEATS  # "seats debe estar entre 1 y 4"

    pickup_stop = catalog_service.get_stop(pickup_stop_id)
    dropoff_stop = catalog_service.get_stop(dropoff_stop_id)

    IF pickup_stop IS NULL OR dropoff_stop IS NULL:
        RAISE STOP_NOT_FOUND

    IF pickup_stop.route_id != route_id OR dropoff_stop.route_id != route_id:
        RAISE INVALID_STOP_COMBINATION  # "Las paradas no pertenecen a esta ruta"

    IF pickup_stop.stop_order >= dropoff_stop.stop_order:
        RAISE INVALID_STOP_COMBINATION  # "La parada de subida debe ser anterior a la de bajada"

    schedule = catalog_service.get_schedule(schedule_id)
    IF schedule IS NULL OR schedule.route_id != route_id:
        RAISE SCHEDULE_NOT_FOUND

    IF date < today():
        RAISE INVALID_DATE  # "No se puede reservar en fecha pasada"

    departure_datetime = combine(date, schedule.departure_time)
    IF departure_datetime - now() < timedelta(minutes=2):
        RAISE DEPARTURE_LOCK_ACTIVE  # "La ventana de reserva ha cerrado (< 2 min para salida)"

    # Verificar que el usuario no tenga booking duplicado en este trip
    existing = SELECT 1 FROM bookings
               WHERE user_id = user_id
                 AND route_id = route_id
                 AND schedule_id = schedule_id
                 AND departure_date = date
                 AND status NOT IN ('CANCELLED_CLIENT', 'CANCELLED_SYSTEM', 'REFUNDED')
    IF existing:
        RAISE DUPLICATE_BOOKING  # "Ya tienes una reserva en este viaje"

    # Validar cotización
    fare_quote = pricing_service.get_quote(fare_quote_id)
    IF fare_quote IS NULL:
        RAISE QUOTE_NOT_FOUND
    IF fare_quote.expires_at < now():
        RAISE FARE_EXPIRED  # "La cotización ha expirado. Solicita una nueva."
    IF fare_quote.seats != seats OR fare_quote.route_id != route_id:
        RAISE QUOTE_MISMATCH  # "La cotización no coincide con los parámetros de la reserva"

    # ─── PASO 3: Lock distribuido ─────────────────────────────
    lock_key = f"lock:trip:{route_id}:{schedule_id}:{date}"
    lock_token = NULL
    retries = 0
    max_retries = 3
    backoff_ms = 100

    WHILE retries < max_retries:
        lock_token = redis.set_nx(
            key=f"dlock:{lock_key}",
            value=uuid4(),
            ttl=5_seconds
        )
        IF lock_token IS NOT NULL:
            BREAK
        retries += 1
        sleep(backoff_ms * (2 ** retries))  # 200ms, 400ms, 800ms

    IF lock_token IS NULL:
        RAISE LOCK_TIMEOUT  # "No se pudo adquirir el lock. Intente nuevamente." → 503

    TRY:
        # ─── PASO 4: Buscar o crear trip_instance ─────────────
        attempt = 0
        max_trip_attempts = 2  # máximo 1 fallback a nuevo trip_instance

        WHILE attempt < max_trip_attempts:
            BEGIN TRANSACTION (isolation=READ_COMMITTED)

            trip = SELECT * FROM trip_instances
                   WHERE schedule_id = schedule_id
                     AND departure_date = date
                     AND status IN ('SCHEDULED', 'OPEN')
                   FOR UPDATE NOWAIT

            IF trip IS NULL AND attempt == 0:
                # Primer booking del día para este schedule → crear trip_instance
                trip = create_new_trip_instance(route_id, schedule_id, date)
                IF trip IS NULL:
                    ROLLBACK
                    RAISE NO_VEHICLES_AVAILABLE  # "No hay vehículos disponibles para este horario"

            ELIF trip IS NULL AND attempt > 0:
                ROLLBACK
                RAISE NO_VEHICLES_AVAILABLE

            # ─── PASO 5: Verificar capacidad ──────────────────
            available = trip.capacity - trip.passengers_count
            IF available < seats:
                ROLLBACK
                # Intentar crear nuevo trip_instance con otro vehículo
                attempt += 1
                IF attempt < max_trip_attempts:
                    BEGIN TRANSACTION
                    trip = create_new_trip_instance(route_id, schedule_id, date)
                    IF trip IS NULL:
                        ROLLBACK
                        RAISE NO_VEHICLES_AVAILABLE
                    # Continuar el loop con el nuevo trip
                    CONTINUE
                ELSE:
                    RAISE BOOKING_FULL  # "No hay asientos disponibles"

            # ─── PASO 6: Crear booking y assignment ───────────
            booking = INSERT INTO bookings (
                id = booking_id,
                trip_instance_id = trip.id,
                user_id = user_id,
                seats = seats,
                pickup_stop_id = pickup_stop_id,
                dropoff_stop_id = dropoff_stop_id,
                status = 'PENDING_PAYMENT',
                locked_fare = fare_quote.total,
                currency = fare_quote.currency,
                idempotency_key = idempotency_key,
                created_at = now(),
                updated_at = now()
            )

            INSERT INTO assignments (
                id = uuid4(),
                booking_id = booking_id,
                trip_instance_id = trip.id,
                vehicle_id = trip.vehicle_id,
                driver_id = trip.driver_id,
                status = 'ACTIVE',
                created_at = now()
            )

            UPDATE trip_instances
               SET passengers_count = passengers_count + seats,
                   updated_at = now()
             WHERE id = trip.id

            INSERT INTO booking_state_log (
                id = uuid4(),
                booking_id = booking_id,
                from_status = NULL,
                to_status = 'PENDING_PAYMENT',
                triggered_by = 'CLIENT',
                actor_id = user_id,
                metadata = json({seats, route_id, fare_quote_id}),
                created_at = now()
            )

            INSERT INTO outbox_events (
                id = nextval('outbox_events_id_seq'),
                aggregate_type = 'booking',
                aggregate_id = booking_id,
                event_type = 'booking.created',
                payload = json({
                    booking_id, trip_instance_id: trip.id,
                    vehicle_id: trip.vehicle_id, driver_id: trip.driver_id,
                    user_id, seats, locked_fare: fare_quote.total,
                    pickup_stop_id, dropoff_stop_id
                }),
                status = 'PENDING',
                created_at = now()
            )

            COMMIT
            BREAK  # Éxito, salir del loop

        # ─── PASO 7: Iniciar cobro asíncrono ─────────────────
        # El outbox worker publicará booking.created → payment-service escucha
        # payment-service ejecutará el cobro y emitirá payment.succeeded/failed
        # booking-service escucha y transiciona PENDING_PAYMENT → PAID o CANCELLED_SYSTEM

        result = BookingResult(
            booking_id = booking_id,
            trip_instance_id = trip.id,
            vehicle_id = trip.vehicle_id,
            driver_id = trip.driver_id,
            status = 'PENDING_PAYMENT',
            locked_fare = fare_quote.total,
            currency = fare_quote.currency,
            pickup_stop = pickup_stop,
            dropoff_stop = dropoff_stop,
            departure_date = date,
            departure_time = schedule.departure_time
        )

        # Guardar respuesta para idempotencia
        idempotency_store.set(
            key = idempotency_key,
            request_hash = sha256(request_body),
            response = result,
            ttl = 24_hours
        )

        RETURN result

    FINALLY:
        # ─── PASO 8: Liberar lock (siempre) ──────────────────
        redis.release_lock(key=f"dlock:{lock_key}", token=lock_token)
```

---

### Caso 5B — Race Condition: Dos Requests Simultáneos, 1 Cupo Disponible

#### Diagrama de Secuencia

```mermaid
sequenceDiagram
    participant C1 as Cliente A (1 seat)
    participant C2 as Cliente B (1 seat)
    participant API as booking-service
    participant Redis as Redis Lock
    participant DB as PostgreSQL

    Note over C1,DB: Trip T1 tiene capacity=4, passengers_count=3 (1 cupo libre)

    C1->>API: POST /bookings (seat=1, idem_key=K1)
    C2->>API: POST /bookings (seat=1, idem_key=K2)

    par Procesamiento paralelo
        API->>Redis: SETNX dlock:trip:R1:S1:2026-05-10 (token=T_A, ttl=5s)
        Redis-->>API: OK (lock adquirido por A)
    and
        API->>Redis: SETNX dlock:trip:R1:S1:2026-05-10 (token=T_B, ttl=5s)
        Redis-->>API: FAIL (lock ocupado)
    end

    Note over C2,Redis: Cliente B entra en retry loop (backoff: 200ms, 400ms, 800ms)

    API->>DB: BEGIN; SELECT ... FOR UPDATE NOWAIT (trip T1)
    DB-->>API: trip {passengers_count=3, capacity=4}
    API->>DB: available=1 >= 1 ✓ → INSERT booking, UPDATE passengers_count=4
    API->>DB: COMMIT
    API->>Redis: DEL dlock:... (Lua script verifica token=T_A)
    Redis-->>API: OK (lock liberado)
    API-->>C1: 201 Created {booking_id, status: PENDING_PAYMENT}

    Note over C2,Redis: Retry #1 tras 200ms

    C2->>Redis: SETNX dlock:trip:R1:S1:2026-05-10 (token=T_B, ttl=5s)
    Redis-->>C2: OK (lock adquirido por B)

    API->>DB: BEGIN; SELECT ... FOR UPDATE NOWAIT (trip T1)
    DB-->>API: trip {passengers_count=4, capacity=4}
    Note over API: available = 4 - 4 = 0 < 1 → ROLLBACK

    API->>DB: ROLLBACK
    Note over API: attempt++ → Buscar/crear nuevo trip_instance

    API->>DB: BEGIN; create_new_trip_instance(R1, S1, 2026-05-10)
    DB-->>API: Nuevo trip T2 {passengers_count=0, capacity=4, vehicle=V2, driver=D2}
    API->>DB: INSERT booking B2, UPDATE T2.passengers_count=1
    API->>DB: COMMIT
    API->>Redis: DEL dlock:... (Lua script verifica token=T_B)
    API-->>C2: 201 Created {booking_id, trip_instance_id: T2}
```

#### Pseudocódigo del Retry Loop con NOWAIT

```python
# ═══════════════════════════════════════════════════════════════
# Gestión del SELECT FOR UPDATE NOWAIT con retry
# ═══════════════════════════════════════════════════════════════

FUNCTION acquire_trip_for_update(schedule_id, date, max_retries=3):
    """
    Intenta obtener el lock de fila en trip_instances.
    FOR UPDATE NOWAIT lanza error inmediato si otra TX tiene el lock,
    en lugar de esperar (evita deadlocks y timeouts largos).
    """
    retries = 0

    WHILE retries < max_retries:
        TRY:
            trip = SELECT * FROM trip_instances
                   WHERE schedule_id = schedule_id
                     AND departure_date = date
                     AND status IN ('SCHEDULED', 'OPEN')
                   FOR UPDATE NOWAIT

            RETURN trip  # puede ser NULL si no existe

        CATCH LockNotAvailable:
            # Otra transacción tiene el row lock
            retries += 1
            IF retries >= max_retries:
                RAISE LOCK_TIMEOUT  # "Recurso ocupado, intente de nuevo"

            # Backoff exponencial con jitter
            base_wait = 50  # ms
            max_wait = 500  # ms
            wait = min(base_wait * (2 ** retries) + random(0, 50), max_wait)
            sleep(wait)

            # IMPORTANTE: El retry solo tiene sentido si estamos dentro
            # del mismo distributed lock de Redis. Si el Redis lock expiró
            # durante la espera, debemos re-adquirirlo primero.

    RAISE LOCK_TIMEOUT


# ═══════════════════════════════════════════════════════════════
# Flujo completo del segundo request (Cliente B)
# ═══════════════════════════════════════════════════════════════

FUNCTION handle_concurrent_booking(params):
    """
    Cuando el trip_instance está lleno tras adquirir el lock:
    1. ROLLBACK la transacción actual
    2. Intentar crear nuevo trip_instance (misma TX)
    3. Si no hay vehículos → error
    4. Si hay vehículo → asignar al nuevo trip
    """

    lock_token = acquire_redis_lock(f"lock:trip:{route}:{schedule}:{date}")

    TRY:
        trip = acquire_trip_for_update(schedule_id, date)

        IF trip IS NOT NULL:
            available = trip.capacity - trip.passengers_count

            IF available >= seats:
                # Happy path (Caso 5A) — asignar directamente
                assign_booking_to_trip(booking, trip, seats)
                RETURN success

            ELSE:
                # Trip lleno → crear nueva instancia
                ROLLBACK  # liberar el row lock del trip actual

                BEGIN TRANSACTION
                new_trip = create_new_trip_instance(route_id, schedule_id, date)

                IF new_trip IS NULL:
                    ROLLBACK
                    RAISE NO_VEHICLES_AVAILABLE

                assign_booking_to_trip(booking, new_trip, seats)
                COMMIT
                RETURN success

        ELSE:
            # No existe trip_instance → crear primera
            new_trip = create_new_trip_instance(route_id, schedule_id, date)
            IF new_trip IS NULL:
                ROLLBACK
                RAISE NO_VEHICLES_AVAILABLE
            assign_booking_to_trip(booking, new_trip, seats)
            COMMIT
            RETURN success

    FINALLY:
        release_redis_lock(lock_token)
```

#### Garantías de Consistencia

1. **Redis lock** serializa el acceso a nivel de `(route, schedule, date)` — solo un proceso modifica passengers_count a la vez.
2. **FOR UPDATE NOWAIT** en PostgreSQL previene esperas indefinidas si el Redis lock falla (defensa en profundidad).
3. **Unique constraint** `(schedule_id, departure_date)` por trip_instance original previene la creación de trips duplicados. Los trip_instances adicionales (overflow) tienen el mismo `schedule_id` pero diferente `vehicle_id`.
4. **Idempotency key** previene que retries del cliente creen bookings duplicados.

---

### Caso 5C — Crear Nueva trip_instance Cuando la Actual Está Llena

```python
# ═══════════════════════════════════════════════════════════════
# booking-service :: create_new_trip_instance()
# Crea un nuevo trip_instance con un vehículo/conductor disponible
# DEBE ejecutarse dentro de una transacción activa
# ═══════════════════════════════════════════════════════════════

FUNCTION create_new_trip_instance(
    route_id: UUID,
    schedule_id: UUID,
    date: Date
) -> TripInstance | NULL:

    # ─── PASO 1: Obtener datos del schedule ───────────────────
    schedule = SELECT * FROM schedules
               WHERE id = schedule_id AND active = TRUE
    IF schedule IS NULL:
        RAISE SCHEDULE_NOT_FOUND

    route = SELECT * FROM routes WHERE id = route_id AND active = TRUE
    IF route IS NULL:
        RAISE ROUTE_NOT_FOUND

    # ─── PASO 2: Buscar vehículo+conductor disponible ─────────
    # Criterios de elegibilidad:
    #   1. Vehículo con status APPROVED y categoría compatible con la ruta
    #   2. Conductor ONLINE (no en otro viaje activo)
    #   3. No asignado a otro trip_instance del mismo schedule+fecha
    #   4. No bloqueado por ningún pasajero existente en la ruta

    vehicle_driver = SELECT
            v.id AS vehicle_id,
            v.capacity AS vehicle_capacity,
            dp.id AS driver_id,
            dp.rating_avg AS driver_rating,
            dp.last_location AS driver_location,
            dp.updated_at AS last_seen_at
        FROM vehicles v
        INNER JOIN driver_profiles dp ON dp.id = v.driver_id
        WHERE v.status = 'APPROVED'
          AND v.category_id = route.category_id
          AND dp.online_status = 'ONLINE'
          AND dp.id NOT IN (
              -- Excluir conductores ya asignados a trips activos hoy
              SELECT ti.driver_id
              FROM trip_instances ti
              WHERE ti.departure_date = date
                AND ti.status IN ('OPEN', 'LOCKED', 'IN_PROGRESS')
                AND ti.driver_id IS NOT NULL
              -- Ventana de conflicto: ±2 horas del horario solicitado
              -- para evitar asignar al mismo conductor a horarios contiguos
                AND ABS(EXTRACT(EPOCH FROM (ti.departure_time - schedule.departure_time))) < 7200
          )
          AND dp.id NOT IN (
              -- Excluir conductores bloqueados por pasajeros de esta ruta/fecha
              SELECT ub.blocked_id
              FROM user_blocks ub
              INNER JOIN bookings b ON b.user_id = ub.blocker_id
              INNER JOIN trip_instances ti ON ti.id = b.trip_instance_id
              WHERE ti.route_id = route_id
                AND ti.departure_date = date
                AND b.status NOT IN ('CANCELLED_CLIENT', 'CANCELLED_SYSTEM', 'REFUNDED')
          )
        ORDER BY
            dp.rating_avg DESC,          -- Priorizar mejor rating
            dp.last_seen_at DESC         -- Luego el más recientemente activo
        LIMIT 1
        FOR UPDATE OF dp SKIP LOCKED     -- No esperar si otro proceso está evaluando al mismo driver

    IF vehicle_driver IS NULL:
        # No hay conductores disponibles
        # Registrar evento para monitoreo
        INSERT INTO outbox_events (
            event_type = 'matching.no_vehicle_available',
            payload = json({route_id, schedule_id, date,
                           reason: 'No eligible vehicle/driver found'}),
            status = 'PENDING'
        )
        RETURN NULL

    # ─── PASO 3: Crear el trip_instance ───────────────────────
    trip_id = uuid4()

    INSERT INTO trip_instances (
        id = trip_id,
        route_id = route_id,
        schedule_id = schedule_id,
        vehicle_id = vehicle_driver.vehicle_id,
        driver_id = vehicle_driver.driver_id,
        departure_date = date,
        departure_time = schedule.departure_time,
        status = 'OPEN',
        passengers_count = 0,
        capacity = vehicle_driver.vehicle_capacity,  # del vehículo real
        created_at = now(),
        updated_at = now()
    )

    # ─── PASO 4: Emitir evento de creación ────────────────────
    INSERT INTO outbox_events (
        aggregate_type = 'trip_instance',
        aggregate_id = trip_id,
        event_type = 'trip.new_instance_created',
        payload = json({
            trip_instance_id: trip_id,
            route_id, schedule_id, date,
            vehicle_id: vehicle_driver.vehicle_id,
            driver_id: vehicle_driver.driver_id,
            capacity: vehicle_driver.vehicle_capacity
        }),
        status = 'PENDING'
    )

    # ─── PASO 5: Notificar al conductor ───────────────────────
    # El evento trip.new_instance_created será procesado por notification-service
    # para enviar push al conductor: "Nuevo viaje asignado: Ruta X, fecha Y, hora Z"

    RETURN TripInstance(
        id = trip_id,
        route_id = route_id,
        vehicle_id = vehicle_driver.vehicle_id,
        driver_id = vehicle_driver.driver_id,
        capacity = vehicle_driver.vehicle_capacity,
        passengers_count = 0,
        status = 'OPEN'
    )
```

---

### Caso 5D — Cancelación con Reglas de Penalización

```python
# ═══════════════════════════════════════════════════════════════
# booking-service :: cancel_booking()
# Cancelación de reserva con política temporal de fees
# ═══════════════════════════════════════════════════════════════

FUNCTION cancel_booking(
    booking_id: UUID,
    cancelled_by: UUID,     # user_id del que cancela
    reason: str,
    actor_role: str         # CLIENT, ADMIN, SUPER_ADMIN
) -> CancellationResult:

    # ─── PASO 1: Cargar y validar booking ─────────────────────
    booking = SELECT * FROM bookings WHERE id = booking_id FOR UPDATE
    IF booking IS NULL:
        RAISE BOOKING_NOT_FOUND

    IF booking.status IN ('COMPLETED', 'CANCELLED_CLIENT', 'CANCELLED_SYSTEM', 'REFUNDED', 'NO_SHOW'):
        RAISE BOOKING_ALREADY_CANCELLED  # "Esta reserva ya fue cancelada o completada"

    IF booking.status == 'ON_BOARD':
        RAISE CANCELLATION_NOT_ALLOWED  # "No se puede cancelar un viaje en curso"

    # Solo el dueño del booking o un admin puede cancelar
    IF cancelled_by != booking.user_id AND actor_role NOT IN ('ADMIN', 'SUPER_ADMIN', 'SUPPORT'):
        RAISE FORBIDDEN  # "No tienes permiso para cancelar esta reserva"

    # ─── PASO 2: Calcular política de cancelación ─────────────
    trip = SELECT * FROM trip_instances WHERE id = booking.trip_instance_id

    departure_datetime = combine(trip.departure_date, trip.departure_time)
    minutes_to_departure = (departure_datetime - now()).total_seconds() / 60

    # Política escalonada:
    #   >30 min antes  → refund 100%, fee 0%
    #   5-30 min antes → refund 70%, fee 30%
    #   0-5 min antes  → refund 0%, fee 70% (plataforma retiene, driver recibe parte)
    #   ya partió       → no cancelable (excepto admin por emergencia)

    IF minutes_to_departure > 30:
        refund_pct = 1.00
        fee_pct = 0.00
        policy = 'FULL_REFUND'
    ELIF minutes_to_departure > 5:
        refund_pct = 0.70
        fee_pct = 0.30
        policy = 'PARTIAL_REFUND_30PCT_FEE'
    ELIF minutes_to_departure > 0:
        refund_pct = 0.00
        fee_pct = 0.70
        policy = 'NO_REFUND_70PCT_FEE'
    ELSE:
        # Viaje ya debió partir
        IF actor_role IN ('ADMIN', 'SUPER_ADMIN'):
            # Admin puede forzar cancelación post-departure
            refund_pct = 1.00
            fee_pct = 0.00
            policy = 'ADMIN_FORCE_REFUND'
        ELSE:
            RAISE CANCELLATION_WINDOW_CLOSED
            # "El viaje ya partió. Contacta soporte si necesitas ayuda."

    refund_amount = round(booking.locked_fare * refund_pct, 2)
    fee_charged = round(booking.locked_fare * fee_pct, 2)

    # Asegurar que refund + fee no supere el fare total (por redondeo)
    IF refund_amount + fee_charged > booking.locked_fare:
        fee_charged = booking.locked_fare - refund_amount

    # ─── PASO 3: Ejecutar cancelación (transacción atómica) ───
    BEGIN TRANSACTION

    # Actualizar booking
    rows = UPDATE bookings
           SET status = 'CANCELLED_CLIENT',
               updated_at = now()
           WHERE id = booking_id
             AND status = booking.status  # CAS: evitar race condition
           RETURNING *

    IF rows == 0:
        ROLLBACK
        RAISE CONFLICT  # "El estado del booking cambió. Intente de nuevo."

    # Registrar cancelación
    INSERT INTO cancellations (
        id = uuid4(),
        booking_id = booking_id,
        cancelled_by = cancelled_by,
        reason = reason,
        policy_applied = policy,
        refund_amount = refund_amount,
        fee_charged = fee_charged,
        minutes_before_departure = round(minutes_to_departure),
        created_at = now()
    )

    # Actualizar conteo de pasajeros en trip_instance
    UPDATE trip_instances
       SET passengers_count = GREATEST(passengers_count - booking.seats, 0),
           updated_at = now()
     WHERE id = booking.trip_instance_id

    # Log de estado
    INSERT INTO booking_state_log (
        id = uuid4(),
        booking_id = booking_id,
        from_status = booking.status,
        to_status = 'CANCELLED_CLIENT',
        triggered_by = CASE WHEN actor_role == 'CLIENT' THEN 'CLIENT' ELSE 'ADMIN' END,
        actor_id = cancelled_by,
        metadata = json({policy, refund_amount, fee_charged, minutes_to_departure}),
        created_at = now()
    )

    # Evento outbox para saga de refund
    INSERT INTO outbox_events (
        aggregate_type = 'booking',
        aggregate_id = booking_id,
        event_type = 'booking.cancelled',
        payload = json({
            booking_id,
            user_id: booking.user_id,
            trip_instance_id: booking.trip_instance_id,
            driver_id: trip.driver_id,
            transaction_id: booking.payment_id,
            refund_amount,
            fee_charged,
            policy,
            reason,
            cancelled_by
        }),
        status = 'PENDING'
    )

    COMMIT

    # ─── PASO 4: Procesamiento asíncrono (vía eventos) ────────
    # El outbox worker publica booking.cancelled a RabbitMQ:
    #
    # payment-service escucha → procesa refund si refund_amount > 0
    #   → emite payment.refund.completed
    #   → booking-service escucha → transiciona a REFUNDED
    #
    # notification-service escucha → envía notificaciones:
    #   → Al cliente: "Tu reserva fue cancelada. Reembolso de USD {refund_amount}
    #                  se procesará en 3-5 días hábiles."
    #   → Al conductor: "Un pasajero canceló su reserva en la Ruta {route_name}.
    #                    Quedan {new_count} pasajeros en tu unidad."
    #
    # pricing-service escucha → si la ruta recalcula dinámicamente,
    #   actualiza cotizaciones futuras con nueva ocupación esperada

    RETURN CancellationResult(
        booking_id = booking_id,
        status = 'CANCELLED_CLIENT',
        policy = policy,
        refund_amount = refund_amount,
        fee_charged = fee_charged,
        currency = booking.currency,
        message = CASE policy
            WHEN 'FULL_REFUND' THEN
                f"Reserva cancelada. Reembolso completo de USD {refund_amount}."
            WHEN 'PARTIAL_REFUND_30PCT_FEE' THEN
                f"Reserva cancelada. Reembolso de USD {refund_amount} (fee de USD {fee_charged} por cancelación tardía)."
            WHEN 'NO_REFUND_70PCT_FEE' THEN
                f"Reserva cancelada. Se cobró USD {fee_charged} por cancelación de último momento. Sin reembolso."
            WHEN 'ADMIN_FORCE_REFUND' THEN
                f"Reserva cancelada por administrador. Reembolso completo de USD {refund_amount}."
        END
    )
```
