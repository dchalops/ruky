# RUKY — Concurrencia, Idempotencia y Consistencia Eventual

---

## SECCIÓN 8 — Concurrencia, Idempotencia y Consistencia Eventual

### 8A — Implementación de Lock Distribuido en Redis

```go
// ═══════════════════════════════════════════════════════════════
// pkg/dlock/redis_lock.go
// Lock distribuido con Redis SETNX + TTL + Lua release
// ═══════════════════════════════════════════════════════════════

package dlock

import (
	"context"
	"errors"
	"math/rand"
	"time"

	"github.com/google/uuid"
	"github.com/redis/go-redis/v9"
)

var (
	ErrLockNotAcquired = errors.New("distributed lock not acquired")
	ErrLockNotHeld     = errors.New("cannot release lock not held by this owner")
)

type RedisLockManager struct {
	client *redis.Client
}

type LockOptions struct {
	TTL        time.Duration // Tiempo de vida del lock (default: 5s)
	MaxRetries int           // Intentos máximos (default: 3)
	BaseDelay  time.Duration // Delay base para backoff (default: 100ms)
	MaxDelay   time.Duration // Delay máximo (default: 1s)
}

func DefaultLockOptions() LockOptions {
	return LockOptions{
		TTL:        5 * time.Second,
		MaxRetries: 3,
		BaseDelay:  100 * time.Millisecond,
		MaxDelay:   1 * time.Second,
	}
}

// Acquire intenta adquirir un lock distribuido.
// Retorna un token único que DEBE usarse para Release.
// El token es un UUID v4 que identifica al holder del lock.
func (r *RedisLockManager) Acquire(
	ctx context.Context,
	key string,
	opts LockOptions,
) (token string, err error) {
	token = uuid.New().String()
	lockKey := "dlock:" + key

	for attempt := 0; attempt <= opts.MaxRetries; attempt++ {
		// SETNX: solo setea si la key NO existe
		// TTL: auto-expire para evitar deadlocks si el holder muere
		ok, err := r.client.SetNX(ctx, lockKey, token, opts.TTL).Result()
		if err != nil {
			return "", fmt.Errorf("redis error acquiring lock: %w", err)
		}

		if ok {
			// Lock adquirido exitosamente
			return token, nil
		}

		// Lock ocupado → backoff exponencial con jitter
		if attempt < opts.MaxRetries {
			delay := opts.BaseDelay * time.Duration(1<<uint(attempt))
			if delay > opts.MaxDelay {
				delay = opts.MaxDelay
			}
			// Jitter: ±25% del delay
			jitter := time.Duration(rand.Int63n(int64(delay) / 2))
			delay = delay + jitter - (delay / 4)

			select {
			case <-ctx.Done():
				return "", ctx.Err()
			case <-time.After(delay):
				continue
			}
		}
	}

	return "", ErrLockNotAcquired
}

// releaseScript es un Lua script que verifica el token antes de borrar.
//
// ¿POR QUÉ ES NECESARIO EL LUA SCRIPT?
//
// Sin Lua, el release sería:
//   1. GET dlock:key → obtener valor actual
//   2. IF valor == mi_token → DEL dlock:key
//
// Problema: entre el paso 1 y 2, otro proceso podría:
//   - El TTL expira → el lock se borra automáticamente
//   - Otro proceso adquiere el lock con nuevo token
//   - Nuestro DEL borra el lock del OTRO proceso → BUG CRÍTICO
//
// El Lua script ejecuta GET + comparación + DEL en UNA sola
// operación atómica dentro del motor de Redis (single-threaded).
// Esto garantiza que NUNCA borramos un lock que no nos pertenece.
var releaseScript = redis.NewScript(`
	if redis.call("GET", KEYS[1]) == ARGV[1] then
		return redis.call("DEL", KEYS[1])
	else
		return 0
	end
`)

// Release libera el lock SOLO si el token coincide.
// Es seguro llamar Release múltiples veces (idempotente).
func (r *RedisLockManager) Release(
	ctx context.Context,
	key string,
	token string,
) error {
	lockKey := "dlock:" + key

	result, err := releaseScript.Run(ctx, r.client, []string{lockKey}, token).Int64()
	if err != nil {
		return fmt.Errorf("redis error releasing lock: %w", err)
	}

	if result == 0 {
		// El lock ya no nos pertenece (expiró o fue tomado por otro)
		// Esto NO es un error fatal — el lock simplemente ya no es nuestro.
		// Log como warning para monitoreo.
		return ErrLockNotHeld
	}

	return nil
}

// Extend renueva el TTL del lock si aún lo poseemos.
// Útil para operaciones que tardan más de lo esperado.
var extendScript = redis.NewScript(`
	if redis.call("GET", KEYS[1]) == ARGV[1] then
		return redis.call("PEXPIRE", KEYS[1], ARGV[2])
	else
		return 0
	end
`)

func (r *RedisLockManager) Extend(
	ctx context.Context,
	key string,
	token string,
	newTTL time.Duration,
) error {
	lockKey := "dlock:" + key
	result, err := extendScript.Run(
		ctx, r.client, []string{lockKey}, token, newTTL.Milliseconds(),
	).Int64()
	if err != nil {
		return fmt.Errorf("redis error extending lock: %w", err)
	}
	if result == 0 {
		return ErrLockNotHeld
	}
	return nil
}
```

#### Métricas del Lock

```go
// Instrumentación Prometheus en el wrapper
func (r *RedisLockManager) AcquireWithMetrics(ctx context.Context, key string, opts LockOptions) (string, error) {
	timer := prometheus.NewTimer(lockWaitDuration.WithLabelValues(key))
	defer timer.ObserveDuration()

	token, err := r.Acquire(ctx, key, opts)
	if err != nil {
		lockTimeoutTotal.WithLabelValues(key).Inc()
		return "", err
	}
	lockAcquiredTotal.WithLabelValues(key).Inc()
	return token, nil
}
```

---

### 8B — Idempotencia con Tabla idempotency_keys

```python
# ═══════════════════════════════════════════════════════════════
# Interceptor HTTP de idempotencia (middleware)
# Se ejecuta ANTES del handler de negocio
# ═══════════════════════════════════════════════════════════════

FUNCTION idempotency_middleware(request, handler):
    """
    Intercepta requests POST/PUT/PATCH que llevan header Idempotency-Key.
    Garantiza que reintentos de red no produzcan efectos duplicados.
    """

    # ─── PASO 1: Extraer key del header ───────────────────────
    idempotency_key = request.headers.get('Idempotency-Key')

    IF idempotency_key IS NULL:
        # Endpoints que REQUIEREN idempotencia
        IF request.path IN IDEMPOTENT_REQUIRED_PATHS:
            RETURN 400, Error(
                type='MISSING_IDEMPOTENCY_KEY',
                title='Header Idempotency-Key requerido',
                status=400,
                detail='Este endpoint requiere el header Idempotency-Key (UUID v4)'
            )
        ELSE:
            # Endpoint no requiere idempotencia → ejecutar normal
            RETURN handler(request)

    # Validar formato UUID
    IF NOT is_valid_uuid(idempotency_key):
        RETURN 400, Error(
            type='INVALID_IDEMPOTENCY_KEY',
            title='Idempotency-Key inválido',
            status=400,
            detail='El Idempotency-Key debe ser un UUID v4 válido'
        )

    # ─── PASO 2: Computar hash del request body ──────────────
    request_hash = sha256(
        canonical_json(request.body)  # JSON normalizado (keys ordenadas, sin whitespace)
    ).hexdigest()

    # ─── PASO 3: Buscar en tabla ──────────────────────────────
    # Usar SELECT FOR UPDATE para prevenir race condition entre
    # dos requests con la misma key que llegan simultáneamente
    existing = SELECT * FROM idempotency_keys
               WHERE key = idempotency_key
               FOR UPDATE NOWAIT

    IF existing IS NOT NULL:
        # ─── CASO A: Key existe con mismo hash → retornar cache ──
        IF existing.request_hash == request_hash:
            IF existing.status == 'PROCESSING':
                # Otro request con la misma key está en proceso
                RETURN 409, Error(
                    type='IDEMPOTENCY_KEY_IN_PROGRESS',
                    title='Solicitud en proceso',
                    status=409,
                    detail='Una solicitud con esta Idempotency-Key está siendo procesada'
                )

            IF existing.status == 'COMPLETED':
                # Retornar respuesta cacheada (idempotente)
                RETURN existing.response_status, existing.response_body,
                       headers={'X-Idempotency-Replayed': 'true'}

            IF existing.status == 'FAILED':
                # El request anterior falló → permitir reintento
                UPDATE idempotency_keys
                   SET status = 'PROCESSING',
                       updated_at = now()
                 WHERE key = idempotency_key
                # Continuar al paso 4

        # ─── CASO B: Key existe con hash diferente → CONFLICTO ───
        ELSE:
            RETURN 422, Error(
                type='IDEMPOTENCY_KEY_CONFLICT',
                title='Conflicto de Idempotency-Key',
                status=422,
                detail='Esta Idempotency-Key ya fue usada con un body diferente. '
                       'Genera una nueva key para esta solicitud.'
            )

    ELSE:
        # ─── CASO C: Key nueva → registrar e iniciar ─────────
        INSERT INTO idempotency_keys (
            key = idempotency_key,
            request_hash = request_hash,
            request_path = request.path,
            request_method = request.method,
            status = 'PROCESSING',
            created_at = now(),
            expires_at = now() + interval '24 hours'
        )

    # ─── PASO 4: Ejecutar handler ────────────────────────────
    TRY:
        response_status, response_body = handler(request)

        # Guardar resultado exitoso
        UPDATE idempotency_keys
           SET status = 'COMPLETED',
               response_status = response_status,
               response_body = response_body,
               updated_at = now()
         WHERE key = idempotency_key

        RETURN response_status, response_body

    CATCH Exception AS e:
        # Guardar el fallo (permite reintento)
        UPDATE idempotency_keys
           SET status = 'FAILED',
               response_status = error_status(e),
               response_body = error_body(e),
               updated_at = now()
         WHERE key = idempotency_key

        RAISE e  # Propagar el error al cliente


# ─── Limpieza periódica (cron cada 1 hora) ───────────────────
FUNCTION cleanup_expired_idempotency_keys():
    DELETE FROM idempotency_keys
    WHERE expires_at < now()
    LIMIT 10000  # batch para no bloquear la tabla
```

---

### 8C — Outbox Pattern Worker

```python
# ═══════════════════════════════════════════════════════════════
# Outbox Worker (goroutine/background service)
# Cada servicio con outbox_events ejecuta una instancia
# Poll cada 1 segundo → publica a RabbitMQ → marca procesado
# ═══════════════════════════════════════════════════════════════

# Constantes de configuración
POLL_INTERVAL = 1_second
BATCH_SIZE = 100
MAX_ATTEMPTS = 5
BACKOFF_BASE = 2  # segundos
BACKOFF_MAX = 120  # segundos

FUNCTION outbox_worker_loop():
    """
    Loop principal del outbox worker.
    Ejecuta indefinidamente, procesando eventos pendientes.
    """
    WHILE TRUE:
        TRY:
            events_processed = process_pending_events()

            IF events_processed == 0:
                sleep(POLL_INTERVAL)
            # Si procesó eventos, iterar inmediatamente (puede haber más)

        CATCH Exception AS e:
            LOG.error(f"Outbox worker error: {e}")
            prometheus.counter('outbox_worker_errors_total').inc()
            sleep(POLL_INTERVAL * 5)  # backoff en error general


FUNCTION process_pending_events() -> int:
    """
    Lee y procesa un lote de eventos PENDING.
    Retorna la cantidad de eventos procesados.
    """

    # ─── PASO 1: Reclamar lote (UPDATE atómico con CAS) ──────
    # Usar UPDATE ... RETURNING para reclamar atómicamente un lote
    # Esto evita que múltiples workers (si hay réplicas) procesen lo mismo
    worker_id = get_worker_id()  # hostname + pid

    claimed_events = UPDATE outbox_events
        SET status = 'PROCESSING',
            processed_by = worker_id,
            updated_at = now()
        WHERE id IN (
            SELECT id FROM outbox_events
            WHERE status = 'PENDING'
              AND (scheduled_at IS NULL OR scheduled_at <= now())
            ORDER BY created_at ASC
            LIMIT BATCH_SIZE
            FOR UPDATE SKIP LOCKED
            -- SKIP LOCKED: si otro worker ya tiene el row, saltarlo
        )
        RETURNING *

    IF len(claimed_events) == 0:
        RETURN 0

    # ─── PASO 2: Publicar cada evento a RabbitMQ ─────────────
    processed_count = 0

    FOR event IN claimed_events:
        TRY:
            # Construir mensaje para RabbitMQ
            exchange = resolve_exchange(event.event_type)
            # Ej: "booking.created" → exchange "booking.events"
            #     "payment.refund.completed" → exchange "payment.events"

            routing_key = event.event_type
            # Ej: "booking.created", "trip.new_instance_created"

            message = {
                "event_id": event.id,
                "event_type": event.event_type,
                "aggregate_type": event.aggregate_type,
                "aggregate_id": str(event.aggregate_id),
                "payload": event.payload,
                "timestamp": event.created_at.isoformat(),
                "metadata": {
                    "source_service": SERVICE_NAME,
                    "correlation_id": event.correlation_id or str(event.id)
                }
            }

            # Publicar con confirmación del broker
            rabbitmq.publish(
                exchange = exchange,
                routing_key = routing_key,
                body = json(message),
                properties = {
                    "content_type": "application/json",
                    "delivery_mode": 2,  # persistent
                    "message_id": str(event.id),
                    "timestamp": int(event.created_at.timestamp())
                },
                mandatory = True  # Error si no hay queue bindeada
            )

            # ─── Éxito: marcar PROCESSED ──────────────────────
            UPDATE outbox_events
               SET status = 'PROCESSED',
                   processed_at = now(),
                   updated_at = now()
             WHERE id = event.id

            processed_count += 1

            prometheus.counter('outbox_events_published_total',
                labels={event_type: event.event_type}).inc()

        CATCH RabbitMQError AS e:
            # ─── Error: backoff y retry ───────────────────────
            new_attempts = event.attempts + 1

            IF new_attempts >= MAX_ATTEMPTS:
                # Mover a DEAD_LETTER tras 5 fallos
                UPDATE outbox_events
                   SET status = 'DEAD_LETTER',
                       attempts = new_attempts,
                       last_error = str(e),
                       updated_at = now()
                 WHERE id = event.id

                LOG.error(f"Outbox event {event.id} moved to DEAD_LETTER "
                         f"after {MAX_ATTEMPTS} attempts: {e}")

                prometheus.counter('outbox_dead_letters_total',
                    labels={event_type: event.event_type}).inc()

                # Alerta Prometheus
                prometheus.gauge('outbox_dead_letter_alert').set(1)

            ELSE:
                # Calcular próximo intento con backoff exponencial
                delay_seconds = min(
                    BACKOFF_BASE ** new_attempts,  # 2, 4, 8, 16, 32s
                    BACKOFF_MAX
                )
                next_scheduled = now() + timedelta(seconds=delay_seconds)

                UPDATE outbox_events
                   SET status = 'PENDING',  # volver a PENDING para re-proceso
                       attempts = new_attempts,
                       scheduled_at = next_scheduled,
                       last_error = str(e),
                       processed_by = NULL,
                       updated_at = now()
                 WHERE id = event.id

                LOG.warn(f"Outbox event {event.id} retry #{new_attempts}, "
                        f"next attempt at {next_scheduled}: {e}")

                prometheus.counter('outbox_retries_total',
                    labels={event_type: event.event_type, attempt: new_attempts}).inc()

    # ─── PASO 3: Métricas de lag ──────────────────────────────
    # Medir el lag entre created_at del evento más antiguo PENDING y now()
    oldest_pending = SELECT created_at FROM outbox_events
                     WHERE status = 'PENDING'
                     ORDER BY created_at ASC
                     LIMIT 1

    IF oldest_pending IS NOT NULL:
        lag_seconds = (now() - oldest_pending.created_at).total_seconds()
        prometheus.gauge('outbox_lag_seconds',
            labels={service: SERVICE_NAME}).set(lag_seconds)

    RETURN processed_count


# ═══════════════════════════════════════════════════════════════
# Limpieza periódica de eventos procesados (cron diario)
# ═══════════════════════════════════════════════════════════════

FUNCTION cleanup_processed_outbox():
    """Elimina eventos PROCESSED con más de 7 días."""
    deleted = DELETE FROM outbox_events
              WHERE status = 'PROCESSED'
                AND processed_at < now() - interval '7 days'
    LOG.info(f"Cleaned up {deleted} processed outbox events")
```

---

### 8D — Saga de Pago + Booking (Coreografía)

```mermaid
sequenceDiagram
    participant C as Cliente
    participant BK as booking-service
    participant OW as Outbox Worker
    participant RQ as RabbitMQ
    participant PM as payment-service
    participant NT as notification-service
    participant US as user-service

    Note over C,US: ═══ FLUJO NORMAL (Happy Path) ═══

    C->>BK: POST /bookings (Idempotency-Key)
    BK->>BK: Validar + Acquire lock + INSERT booking (PENDING_PAYMENT)
    BK->>BK: INSERT outbox_events (booking.created)
    BK-->>C: 201 {booking_id, status: PENDING_PAYMENT}

    Note over OW: Outbox worker poll (1s)
    OW->>RQ: Publish booking.created
    RQ->>PM: booking.created (consumer)

    PM->>PM: Procesar cobro via gateway (Stripe/MercadoPago)
    PM->>PM: INSERT transaction (status: COMPLETED)
    PM->>PM: INSERT outbox (payment.succeeded)

    Note over OW: Outbox worker (payment-service)
    OW->>RQ: Publish payment.succeeded

    par Consumidores en paralelo
        RQ->>BK: payment.succeeded
        BK->>BK: UPDATE booking PENDING_PAYMENT → PAID
        BK->>BK: UPDATE booking PAID → ASSIGNED (si trip tiene driver)
        BK->>BK: INSERT outbox (booking.confirmed)
    and
        RQ->>NT: payment.succeeded
        NT->>C: Push: "Pago confirmado. Tu reserva está lista."
    end

    OW->>RQ: Publish booking.confirmed
    RQ->>NT: booking.confirmed
    NT->>C: Push: "Conductor Juan Pérez, placa ABC-1234, te recogerá a las 08:00"
    RQ->>US: booking.confirmed
    US->>US: Incrementar total_trips del cliente

    Note over C,US: ═══ COMPENSACIÓN: Pago Falla ═══

    C->>BK: POST /bookings
    BK->>BK: INSERT booking (PENDING_PAYMENT)
    BK->>BK: INSERT outbox (booking.created)
    BK-->>C: 201 {status: PENDING_PAYMENT}

    OW->>RQ: Publish booking.created
    RQ->>PM: booking.created

    PM->>PM: Cobro intento #1 → FAIL (tarjeta declinada)
    Note over PM: Retry backoff: 30s
    PM->>PM: Cobro intento #2 → FAIL
    Note over PM: Retry backoff: 120s
    PM->>PM: Cobro intento #3 → FAIL (definitivo)

    PM->>PM: INSERT transaction (status: FAILED)
    PM->>PM: INSERT outbox (payment.failed)

    OW->>RQ: Publish payment.failed

    par Compensación
        RQ->>BK: payment.failed
        BK->>BK: COMPENSACIÓN: UPDATE booking PENDING_PAYMENT → CANCELLED_SYSTEM
        BK->>BK: UPDATE trip_instances passengers_count -= seats
        BK->>BK: INSERT booking_state_log
        BK->>BK: INSERT outbox (booking.payment_failed)
    and
        RQ->>NT: payment.failed
        NT->>C: Push + SMS: "El pago de tu reserva falló. Verifica tu método de pago."
    end

    Note over C,US: ═══ COMPENSACIÓN: Gateway Timeout ═══

    C->>BK: POST /bookings
    BK-->>C: 201 {status: PENDING_PAYMENT}
    OW->>RQ: Publish booking.created
    RQ->>PM: booking.created

    PM->>PM: Cobro → Gateway timeout (no se sabe si cobró o no)
    PM->>PM: Estado: PENDING (indeterminado)
    PM->>PM: INSERT outbox (payment.pending)

    Note over PM: payment-service consulta al gateway cada 30s (max 5 min)

    alt Gateway confirma cobro exitoso
        PM->>PM: UPDATE transaction COMPLETED
        PM->>PM: INSERT outbox (payment.succeeded)
        OW->>RQ: payment.succeeded
        RQ->>BK: → booking PAID (flujo normal)
    else Gateway confirma rechazo
        PM->>PM: UPDATE transaction FAILED
        PM->>PM: INSERT outbox (payment.failed)
        OW->>RQ: payment.failed
        RQ->>BK: → COMPENSACIÓN (booking CANCELLED_SYSTEM)
    else 5 min sin respuesta
        PM->>PM: UPDATE transaction FAILED (timeout)
        PM->>PM: INSERT outbox (payment.failed)
        OW->>RQ: payment.failed
        RQ->>BK: → COMPENSACIÓN + alerta admin para reconciliar manualmente
    end

    Note over C,US: ═══ COMPENSACIÓN: booking-service cae durante proceso ═══

    Note over BK: Si booking-service muere DESPUÉS del INSERT booking<br/>pero ANTES de publicar el evento:
    Note over BK: El outbox_events queda en PENDING en la DB.<br/>Al reiniciar, el outbox worker lo retoma<br/>y publica normalmente (at-least-once delivery).
    Note over BK: Si muere ANTES del COMMIT:<br/>La transacción hace ROLLBACK automático.<br/>El cliente reintenta con la misma Idempotency-Key.
```

#### Reglas de la Saga

| Paso | Evento trigger | Servicio | Acción | Compensación si falla |
|------|---------------|----------|--------|----------------------|
| 1 | _(request HTTP)_ | booking-service | Crear booking PENDING_PAYMENT + reservar asientos | N/A (aún no hay efecto externo) |
| 2 | `booking.created` | payment-service | Cobrar al cliente via gateway | Emitir `payment.failed` |
| 3 | `payment.succeeded` | booking-service | Transicionar PENDING_PAYMENT → PAID → ASSIGNED | Liberar asientos, cancelar booking |
| 3b | `payment.failed` | booking-service | COMPENSAR: PENDING_PAYMENT → CANCELLED_SYSTEM, liberar asientos | N/A (ya es compensación) |
| 4 | `booking.confirmed` | notification-service | Enviar push + SMS al cliente y conductor | Retry 3x, luego log warning |
| 4 | `booking.confirmed` | user-service | Incrementar total_trips | Eventual consistency (no crítico) |

#### Garantías

1. **At-least-once delivery**: el outbox pattern garantiza que el evento se publica al menos una vez. Los consumers deben ser idempotentes.
2. **Idempotencia del consumer**: payment-service usa `booking_id` como idempotency key natural — si recibe `booking.created` dos veces, detecta que ya procesó el cobro.
3. **Orden causal**: dentro de un mismo aggregate (booking), los eventos se procesan en orden por el outbox (BIGSERIAL con ORDER BY created_at).
4. **Dead letter**: si un evento falla 5 veces consecutivas → DEAD_LETTER. Alerta Prometheus. Un operador revisa y puede re-enqueue manualmente.
5. **Timeout del booking**: un cron job cancela bookings en `PENDING_PAYMENT` que llevan más de 10 minutos sin transicionar → CANCELLED_SYSTEM + liberar asientos.
