# RUKY — Matching: Casos Edge (5E, 5F, 5G)

---

### Caso 5E — Driver Desaparece (Sin GPS 60 Segundos con Viaje Activo)

#### Background Worker: location-service

```python
# ═══════════════════════════════════════════════════════════════
# location-service :: driver_heartbeat_checker (cron cada 10s)
# Detecta conductores con viaje activo que dejaron de enviar GPS
# ═══════════════════════════════════════════════════════════════

FUNCTION check_driver_heartbeats():
    """
    Ejecuta cada 10 segundos. Busca conductores con viaje IN_PROGRESS
    cuyo último ping es mayor al umbral configurado.
    """
    threshold_seconds = system_parameters['driver_gps_timeout_seconds']  # default: 60
    warning_seconds = 30  # primer warning a los 30s

    # Obtener conductores activos con viajes en curso desde Redis
    # Redis SET: "active_trip_drivers" → {driver_id: trip_instance_id, ...}
    active_drivers = redis.hgetall("active_trip_drivers")

    FOR driver_id, trip_instance_id IN active_drivers:
        last_ping_key = f"driver:last_ping:{driver_id}"
        last_ping_ts = redis.get(last_ping_key)

        IF last_ping_ts IS NULL:
            # Sin registro de ping → considerar como timeout inmediato
            seconds_since_last = threshold_seconds + 1
        ELSE:
            seconds_since_last = (now() - parse_timestamp(last_ping_ts)).total_seconds()

        # ─── Warning a los 30 segundos ───────────────────────
        IF seconds_since_last >= warning_seconds AND seconds_since_last < threshold_seconds:
            warning_key = f"driver:gps_warning:{driver_id}"
            IF NOT redis.exists(warning_key):
                redis.set(warning_key, "1", ttl=60)  # una sola warning por episodio

                # Enviar push al conductor
                EMIT event('driver.gps_warning', {
                    driver_id,
                    trip_instance_id,
                    seconds_without_gps: seconds_since_last,
                    message: "Tu GPS parece estar desconectado. Verifica tu conexión."
                })

                # Métricas
                prometheus.counter('driver_gps_warning_total').inc(
                    labels={driver_id, trip_instance_id}
                )

        # ─── Timeout a los 60 segundos ───────────────────────
        IF seconds_since_last >= threshold_seconds:
            # Evitar procesamiento duplicado
            timeout_key = f"driver:gps_timeout:{driver_id}"
            IF redis.setnx(timeout_key, trip_instance_id, ttl=300):  # lock 5 min
                LOG.error(f"Driver {driver_id} GPS timeout: {seconds_since_last}s, "
                         f"trip={trip_instance_id}")

                EMIT event('driver.gps_timeout', {
                    driver_id,
                    trip_instance_id,
                    seconds_without_gps: seconds_since_last,
                    last_known_location: redis.geopos("drivers:locations", driver_id),
                    timestamp: now()
                })

                prometheus.counter('driver_offline_detected_total').inc(
                    labels={driver_id, trip_instance_id, reason: 'gps_timeout'}
                )
```

#### Event Handler: booking-service

```python
# ═══════════════════════════════════════════════════════════════
# booking-service :: handle_driver_gps_timeout()
# Reacciona al evento driver.gps_timeout
# ═══════════════════════════════════════════════════════════════

FUNCTION handle_driver_gps_timeout(event):
    driver_id = event.driver_id
    trip_instance_id = event.trip_instance_id

    # ─── PASO 1: Verificar estado actual del trip ─────────────
    trip = SELECT * FROM trip_instances
           WHERE id = trip_instance_id
           FOR UPDATE

    IF trip IS NULL OR trip.status NOT IN ('LOCKED', 'IN_PROGRESS'):
        RETURN  # Trip ya no está activo, ignorar

    IF trip.driver_id != driver_id:
        RETURN  # Driver ya fue reasignado, ignorar

    # ─── PASO 2: Marcar driver como OFFLINE ───────────────────
    # Llamada interna a user-service
    user_service.update_driver_status(driver_id, status='OFFLINE')

    # Remover de Redis geo-index
    redis.zrem("drivers:locations", driver_id)
    redis.hdel("active_trip_drivers", driver_id)

    # ─── PASO 3: Intentar reasignación ────────────────────────
    LOG.warn(f"Attempting reassignment for trip {trip_instance_id}, "
             f"driver {driver_id} went offline")

    reassign_result = attempt_driver_reassignment(trip, driver_id)

    IF reassign_result.success:
        # ─── CASO A: Reasignación exitosa ─────────────────────
        new_driver = reassign_result.new_driver

        BEGIN TRANSACTION
        UPDATE trip_instances
           SET driver_id = new_driver.driver_id,
               vehicle_id = new_driver.vehicle_id,
               updated_at = now()
         WHERE id = trip_instance_id

        UPDATE assignments
           SET driver_id = new_driver.driver_id,
               vehicle_id = new_driver.vehicle_id,
               reassigned_at = now(),
               reassign_reason = 'DRIVER_GPS_TIMEOUT'
         WHERE trip_instance_id = trip_instance_id
           AND status = 'ACTIVE'

        INSERT INTO outbox_events (
            event_type = 'trip.driver_reassigned',
            payload = json({
                trip_instance_id,
                old_driver_id: driver_id,
                new_driver_id: new_driver.driver_id,
                new_vehicle_id: new_driver.vehicle_id,
                reason: 'GPS_TIMEOUT'
            }),
            status = 'PENDING'
        )
        COMMIT

        # Notificaciones (vía evento):
        # → Pasajeros: "Tu conductor fue reasignado. Nuevo conductor: {name}, placa: {plate}"
        # → Nuevo conductor: "Viaje de emergencia asignado: Ruta {name}, {n} pasajeros a bordo"
        # → Driver original: "Tu viaje fue reasignado por pérdida de conexión GPS"

    ELSE:
        # ─── CASO B: No hay driver disponible ─────────────────
        LOG.error(f"No replacement driver for trip {trip_instance_id}")

        IF trip.status == 'IN_PROGRESS':
            # Hay pasajeros a bordo → alerta de emergencia
            handle_emergency_no_driver(trip, driver_id)

        ELIF trip.status == 'LOCKED':
            # Viaje aún no inició → cancelar y refund total
            cancel_trip_with_full_refund(trip, reason='DRIVER_UNAVAILABLE')


FUNCTION attempt_driver_reassignment(trip, excluded_driver_id) -> ReassignResult:
    """
    Busca conductor de reemplazo usando matching-service.
    """
    TRY:
        result = matching_service.reassign(
            trip_instance_id = trip.id,
            route_id = trip.route_id,
            departure_time = trip.departure_time,
            required_capacity = trip.passengers_count,  # mínimo los que ya están
            exclude_driver_ids = [excluded_driver_id],
            urgency = 'HIGH'  # prioriza proximidad sobre rating
        )
        RETURN ReassignResult(success=True, new_driver=result)
    CATCH NoDriverAvailable:
        RETURN ReassignResult(success=False)
    CATCH ServiceUnavailable:
        # Circuit breaker abierto en matching-service
        RETURN ReassignResult(success=False)


FUNCTION handle_emergency_no_driver(trip, lost_driver_id):
    """
    Pasajeros a bordo pero conductor perdido. Máxima prioridad.
    """
    BEGIN TRANSACTION

    # Cancelar trip como emergencia
    UPDATE trip_instances
       SET status = 'CANCELLED',
           cancel_reason = 'DRIVER_LOST_WITH_PASSENGERS',
           cancelled_at = now()
     WHERE id = trip.id

    # Obtener todos los bookings activos
    bookings = SELECT * FROM bookings
               WHERE trip_instance_id = trip.id
                 AND status IN ('ON_BOARD', 'DRIVER_ON_WAY', 'DRIVER_ARRIVED', 'ASSIGNED')

    FOR booking IN bookings:
        # Refund proporcional: cobrar solo la fracción del viaje completada
        # basado en la última ubicación conocida vs recorrido total
        completed_fraction = calculate_completed_fraction(
            trip.route_id,
            booking.pickup_stop_id,
            booking.dropoff_stop_id,
            lost_driver_last_location
        )

        refund_amount = round(booking.locked_fare * (1.0 - completed_fraction), 2)

        UPDATE bookings
           SET status = 'CANCELLED_SYSTEM',
               updated_at = now()
         WHERE id = booking.id

        INSERT INTO cancellations (
            booking_id = booking.id,
            cancelled_by = NULL,  # SYSTEM
            reason = 'Driver lost contact with passengers on board',
            policy_applied = 'EMERGENCY_PROPORTIONAL_REFUND',
            refund_amount = refund_amount,
            fee_charged = 0
        )

        INSERT INTO outbox_events (
            event_type = 'booking.emergency_cancelled',
            payload = json({booking_id: booking.id, refund_amount, reason: 'DRIVER_LOST'})
        )

    COMMIT

    # ─── Alerta de emergencia a admin ─────────────────────────
    EMIT event('alert.emergency', {
        severity: 'CRITICAL',
        type: 'DRIVER_LOST_WITH_PASSENGERS',
        trip_instance_id: trip.id,
        driver_id: lost_driver_id,
        passengers_count: len(bookings),
        last_known_location: redis.geopos("drivers:locations", lost_driver_id),
        message: f"EMERGENCIA: Conductor {lost_driver_id} perdió contacto "
                 f"con {len(bookings)} pasajeros a bordo en ruta {trip.route_id}"
    })

    # Notificaciones a pasajeros:
    # → SMS + Push: "Tu viaje fue interrumpido por un problema técnico.
    #    Se procesará un reembolso proporcional. Un agente de soporte te contactará."


FUNCTION cancel_trip_with_full_refund(trip, reason):
    """
    Cancela un trip que aún no inició (LOCKED) con refund total.
    """
    BEGIN TRANSACTION

    UPDATE trip_instances
       SET status = 'CANCELLED',
           cancel_reason = reason,
           cancelled_at = now()
     WHERE id = trip.id

    bookings = SELECT * FROM bookings
               WHERE trip_instance_id = trip.id
                 AND status IN ('PAID', 'ASSIGNED')

    FOR booking IN bookings:
        UPDATE bookings SET status = 'CANCELLED_SYSTEM' WHERE id = booking.id

        INSERT INTO cancellations (
            booking_id = booking.id,
            cancelled_by = NULL,
            reason = reason,
            policy_applied = 'FULL_REFUND',
            refund_amount = booking.locked_fare,
            fee_charged = 0
        )

        INSERT INTO outbox_events (
            event_type = 'booking.cancelled',
            payload = json({
                booking_id: booking.id,
                refund_amount: booking.locked_fare,
                reason: reason
            })
        )

    COMMIT
    # notification-service enviará: "Tu viaje fue cancelado. Reembolso total en 3-5 días."
```

---

### Caso 5F — No-Show del Cliente

```python
# ═══════════════════════════════════════════════════════════════
# booking-service :: mark_no_show()
# El conductor marca a un pasajero como no-show tras esperar
# ═══════════════════════════════════════════════════════════════

FUNCTION mark_no_show(
    trip_instance_id: UUID,
    booking_id: UUID,
    driver_id: UUID          # del JWT del conductor
) -> NoShowResult:

    # ─── PASO 1: Validaciones ─────────────────────────────────
    trip = SELECT * FROM trip_instances WHERE id = trip_instance_id
    IF trip IS NULL:
        RAISE TRIP_NOT_FOUND

    IF trip.status != 'IN_PROGRESS':
        RAISE TRIP_NOT_IN_PROGRESS
        # "Solo se puede marcar no-show durante un viaje activo"

    IF trip.driver_id != driver_id:
        RAISE DRIVER_NOT_ASSIGNED
        # "No eres el conductor asignado a este viaje"

    booking = SELECT * FROM bookings WHERE id = booking_id FOR UPDATE
    IF booking IS NULL:
        RAISE BOOKING_NOT_FOUND

    IF booking.trip_instance_id != trip_instance_id:
        RAISE BOOKING_NOT_ON_TRIP
        # "Esta reserva no pertenece a este viaje"

    # Solo se puede marcar no-show si el conductor ya llegó a la parada
    IF booking.status != 'DRIVER_ARRIVED':
        RAISE INVALID_STATE_TRANSITION
        # "El pasajero solo puede ser marcado como no-show cuando el
        #  conductor ha llegado a su parada (DRIVER_ARRIVED)"

    # Verificar tiempo de espera mínimo
    wait_time_config = int(system_parameters['no_show_wait_minutes'])  # default: 3
    driver_arrived_at = SELECT created_at FROM booking_state_log
                        WHERE booking_id = booking_id
                          AND to_status = 'DRIVER_ARRIVED'
                        ORDER BY created_at DESC LIMIT 1

    IF driver_arrived_at IS NULL:
        RAISE INTERNAL_ERROR  # No debería pasar — log error

    time_since_arrival = (now() - driver_arrived_at).total_seconds() / 60

    IF time_since_arrival < wait_time_config:
        remaining = wait_time_config - time_since_arrival
        RAISE NO_SHOW_WAIT_NOT_MET
        # f"Debes esperar {remaining:.0f} minutos más antes de marcar no-show.
        #   Tiempo mínimo de espera: {wait_time_config} minutos."

    # ─── PASO 2: Calcular fees ────────────────────────────────
    no_show_fee_pct = 0.50  # 50% del fare se cobra al cliente
    driver_share_of_fee = 0.50  # driver recibe 50% del fee de no-show

    no_show_fee = round(booking.locked_fare * no_show_fee_pct, 2)
    driver_earning = round(no_show_fee * driver_share_of_fee, 2)
    platform_earning = no_show_fee - driver_earning

    # ─── PASO 3: Ejecutar (transacción atómica) ──────────────
    BEGIN TRANSACTION

    rows = UPDATE bookings
           SET status = 'NO_SHOW',
               updated_at = now()
           WHERE id = booking_id
             AND status = 'DRIVER_ARRIVED'  # CAS
           RETURNING *

    IF rows == 0:
        ROLLBACK
        RAISE CONFLICT  # Estado cambió concurrentemente

    INSERT INTO cancellations (
        id = uuid4(),
        booking_id = booking_id,
        cancelled_by = driver_id,
        reason = 'Pasajero no se presentó en la parada',
        policy_applied = 'NO_SHOW',
        refund_amount = 0,
        fee_charged = no_show_fee,
        created_at = now()
    )

    # Reducir conteo de pasajeros (no abordó)
    UPDATE trip_instances
       SET passengers_count = GREATEST(passengers_count - booking.seats, 0),
           updated_at = now()
     WHERE id = trip_instance_id

    INSERT INTO booking_state_log (
        id = uuid4(),
        booking_id = booking_id,
        from_status = 'DRIVER_ARRIVED',
        to_status = 'NO_SHOW',
        triggered_by = 'DRIVER',
        actor_id = driver_id,
        metadata = json({
            wait_minutes: round(time_since_arrival, 1),
            no_show_fee,
            driver_earning,
            platform_earning
        }),
        created_at = now()
    )

    INSERT INTO outbox_events (
        aggregate_type = 'booking',
        aggregate_id = booking_id,
        event_type = 'booking.no_show',
        payload = json({
            booking_id,
            user_id: booking.user_id,
            driver_id,
            trip_instance_id,
            no_show_fee,
            driver_earning,
            platform_earning,
            wait_minutes: round(time_since_arrival, 1)
        }),
        status = 'PENDING'
    )

    COMMIT

    # ─── PASO 4: Procesamiento asíncrono (vía eventos) ────────
    # payment-service escucha booking.no_show:
    #   → NO cobra adicional al cliente (ya se le cobró el fare completo)
    #   → Registra la distribución: driver_earning al balance del conductor
    #   → El sobrante (locked_fare - no_show_fee) se devuelve al cliente
    #     como refund parcial
    #
    # notification-service escucha:
    #   → Al cliente (push + SMS):
    #     "Fuiste marcado como no-show en tu viaje de las {time}.
    #      Se cobró USD {no_show_fee} como penalización.
    #      Reembolso parcial de USD {locked_fare - no_show_fee} en proceso."
    #   → Al conductor (push):
    #     "No-show registrado para el pasajero {name}.
    #      Ganancia por no-show: USD {driver_earning}. Continúa la ruta."

    RETURN NoShowResult(
        booking_id = booking_id,
        status = 'NO_SHOW',
        no_show_fee = no_show_fee,
        driver_earning = driver_earning,
        refund_to_client = booking.locked_fare - no_show_fee,
        wait_minutes = round(time_since_arrival, 1)
    )
```

---

### Caso 5G — Admin Cancela Schedule Completo (Afecta Múltiples Bookings)

```python
# ═══════════════════════════════════════════════════════════════
# booking-service :: admin_cancel_schedule()
# Cancela un schedule completo para una fecha. Procesa en batch
# todos los trip_instances y bookings asociados.
# ═══════════════════════════════════════════════════════════════

FUNCTION admin_cancel_schedule(
    schedule_id: UUID,
    date: Date,              # NULL = todos los trips futuros de este schedule
    reason: str,
    admin_id: UUID,
    suggest_alternatives: bool = True
) -> BatchCancellationResult:

    # ─── PASO 1: Validar permisos y cargar datos ─────────────
    admin = auth_service.get_user(admin_id)
    ASSERT admin.role IN ('ADMIN', 'SUPER_ADMIN')

    schedule = catalog_service.get_schedule(schedule_id)
    IF schedule IS NULL:
        RAISE SCHEDULE_NOT_FOUND

    # Determinar trips afectados
    IF date IS NOT NULL:
        trips = SELECT * FROM trip_instances
                WHERE schedule_id = schedule_id
                  AND departure_date = date
                  AND status IN ('OPEN', 'LOCKED', 'SCHEDULED')
    ELSE:
        trips = SELECT * FROM trip_instances
                WHERE schedule_id = schedule_id
                  AND departure_date >= today()
                  AND status IN ('OPEN', 'LOCKED', 'SCHEDULED')

    IF len(trips) == 0:
        RETURN BatchCancellationResult(
            trips_cancelled=0, bookings_cancelled=0, total_refund=0
        )

    # ─── PASO 2: Buscar alternativas (opcional) ──────────────
    alternatives = {}
    IF suggest_alternatives:
        FOR trip IN trips:
            alt_schedules = SELECT s.* FROM schedules s
                WHERE s.route_id = schedule.route_id
                  AND s.id != schedule_id
                  AND s.active = TRUE
                  AND ABS(EXTRACT(EPOCH FROM (s.departure_time - trip.departure_time))) < 7200
                ORDER BY ABS(EXTRACT(EPOCH FROM (s.departure_time - trip.departure_time)))
                LIMIT 3
            alternatives[trip.id] = alt_schedules

    # ─── PASO 3: Procesar en lotes de 50 bookings ────────────
    BATCH_SIZE = 50
    total_bookings_cancelled = 0
    total_refund = Decimal('0.00')
    all_affected_users = []
    failed_bookings = []

    FOR trip IN trips:
        # Obtener todos los bookings activos de este trip
        bookings = SELECT * FROM bookings
                   WHERE trip_instance_id = trip.id
                     AND status IN ('PENDING_PAYMENT', 'PAID', 'ASSIGNED',
                                    'DRIVER_ON_WAY', 'DRIVER_ARRIVED')
                   ORDER BY created_at

        # Procesar en lotes
        FOR batch_start IN range(0, len(bookings), BATCH_SIZE):
            batch = bookings[batch_start : batch_start + BATCH_SIZE]

            TRY:
                BEGIN TRANSACTION

                FOR booking IN batch:
                    # Política: cancelación por admin = refund 100%
                    refund_amount = booking.locked_fare

                    UPDATE bookings
                       SET status = 'CANCELLED_SYSTEM',
                           updated_at = now()
                     WHERE id = booking.id
                       AND status = booking.status  # CAS

                    INSERT INTO cancellations (
                        id = uuid4(),
                        booking_id = booking.id,
                        cancelled_by = admin_id,
                        reason = f"Schedule cancelado por admin: {reason}",
                        policy_applied = 'ADMIN_CANCEL_FULL_REFUND',
                        refund_amount = refund_amount,
                        fee_charged = 0
                    )

                    INSERT INTO booking_state_log (
                        booking_id = booking.id,
                        from_status = booking.status,
                        to_status = 'CANCELLED_SYSTEM',
                        triggered_by = 'ADMIN',
                        actor_id = admin_id,
                        metadata = json({reason, schedule_id, admin_cancel: True})
                    )

                    INSERT INTO outbox_events (
                        event_type = 'booking.cancelled',
                        payload = json({
                            booking_id: booking.id,
                            user_id: booking.user_id,
                            refund_amount,
                            reason: 'ADMIN_SCHEDULE_CANCEL',
                            alternative_schedules: alternatives.get(trip.id, [])
                        })
                    )

                    total_refund += refund_amount
                    total_bookings_cancelled += 1
                    all_affected_users.append({
                        user_id: booking.user_id,
                        booking_id: booking.id,
                        refund_amount: refund_amount,
                        trip_date: trip.departure_date,
                        trip_time: trip.departure_time
                    })

                # Cancelar el trip_instance
                UPDATE trip_instances
                   SET status = 'CANCELLED',
                       cancel_reason = f"Admin cancel: {reason}",
                       cancelled_at = now()
                 WHERE id = trip.id

                COMMIT

            CATCH Exception AS e:
                ROLLBACK
                LOG.error(f"Failed batch {batch_start}-{batch_start+BATCH_SIZE} "
                         f"for trip {trip.id}: {e}")
                failed_bookings.extend([b.id for b in batch])
                # Continuar con el siguiente lote (no abortar todo)
                CONTINUE

    # ─── PASO 4: Notificación masiva ─────────────────────────
    # Agrupar usuarios para envío bulk
    IF len(all_affected_users) > 0:
        notification_service.send_bulk(
            user_ids = [u['user_id'] for u in all_affected_users],
            template_key = 'schedule_cancelled_by_admin',
            channel = 'PUSH',  # + SMS para > 2h antes
            variables = {
                'reason': reason,
                'refund_note': 'Reembolso completo en 3-5 días hábiles'
            },
            criticality = 'HIGH'
        )

        # Email individual con detalles y alternativas
        FOR user_info IN all_affected_users:
            trip_alts = alternatives.get(trip.id, [])
            notification_service.send(
                user_id = user_info['user_id'],
                template_key = 'schedule_cancelled_details',
                channel = 'EMAIL',
                variables = {
                    'trip_date': user_info['trip_date'],
                    'trip_time': user_info['trip_time'],
                    'refund_amount': str(user_info['refund_amount']),
                    'reason': reason,
                    'alternatives': [
                        f"{s.departure_time} - {s.route_name}"
                        for s in trip_alts
                    ] if trip_alts else ['No hay alternativas disponibles']
                },
                criticality = 'HIGH'
            )

    # Notificar a conductores afectados
    affected_drivers = set(trip.driver_id for trip in trips if trip.driver_id)
    FOR driver_id IN affected_drivers:
        notification_service.send(
            user_id = driver_id,
            template_key = 'schedule_cancelled_driver',
            channel = 'PUSH',
            variables = {'reason': reason, 'date': str(date or 'múltiples fechas')},
            criticality = 'HIGH'
        )

    # ─── PASO 5: Audit log ───────────────────────────────────
    INSERT INTO outbox_events (
        event_type = 'admin.schedule_cancelled',
        payload = json({
            admin_id,
            schedule_id,
            date,
            reason,
            trips_cancelled: len(trips),
            bookings_cancelled: total_bookings_cancelled,
            total_refund: str(total_refund),
            failed_bookings: failed_bookings
        })
    )

    # ─── PASO 6: Alertas si hubo fallos ──────────────────────
    IF len(failed_bookings) > 0:
        EMIT event('alert.admin', {
            severity: 'HIGH',
            type: 'BATCH_CANCELLATION_PARTIAL_FAILURE',
            message: f"{len(failed_bookings)} bookings no pudieron ser cancelados",
            failed_ids: failed_bookings,
            admin_id: admin_id
        })

    RETURN BatchCancellationResult(
        schedule_id = schedule_id,
        date = date,
        trips_cancelled = len(trips),
        bookings_cancelled = total_bookings_cancelled,
        total_refund = total_refund,
        currency = 'USD',
        failed_bookings = failed_bookings,
        alternatives_suggested = suggest_alternatives,
        affected_users_count = len(all_affected_users)
    )
```
