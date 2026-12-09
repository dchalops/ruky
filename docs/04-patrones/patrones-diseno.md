# Sección 5 — Patrones de diseño aplicados

---

## 1. Saga (Coreografía)

**Dónde se aplica:** Flujo completo de reserva y completación de viaje (booking-service → matching-service → pricing-service → payment-service → notification-service → rating-service).

**Cómo se implementa:**
Cada servicio publica un evento al completar su paso y escucha eventos de otros servicios para continuar la cadena. No hay un orquestador central.

Cadena del happy path:
```
booking.created → matching consume → matching.assigned
matching.assigned → booking consume → booking.confirmed
trip.completed → pricing consume → pricing.finalized
pricing.finalized → payment consume → payment.completed
payment.completed → notification consume → notificación enviada
payment.completed → rating consume → rating.pending creado
```

Cadena de compensación (si payment falla):
```
payment.failed → booking consume → booking marca payment_pending
payment.failed → notification consume → notifica al cliente
(24h timeout) → booking consume → booking.payment_defaulted
```

Implementación técnica:
- En Go (booking-service): publisher via `amqp091-go` con publisher confirms, consumer con manual acks.
- En NestJS (payment-service): `@nestjs/microservices` con transport RabbitMQ, decoradores `@EventPattern('payment.completed')`.
- Cada evento incluye `saga_id` (= booking_id) para correlación y `trace_id` para observabilidad.
- Los eventos se almacenan en tabla `saga_events` de cada servicio para auditabilidad y debugging.

**Qué problema resuelve:**
Transacciones distribuidas sin two-phase commit (que bloquearía recursos). La coreografía permite que cada servicio progrese independientemente sin acoplamiento temporal. Si un servicio está caído, los mensajes esperan en la cola de RabbitMQ hasta que se recupere.

---

## 2. Outbox Pattern

**Dónde se aplica:** Todos los servicios que publican eventos a RabbitMQ tras una escritura en base de datos (booking-service, payment-service, matching-service, dispatch-service, rating-service).

**Cómo se implementa:**
En vez de publicar directamente a RabbitMQ después de un INSERT/UPDATE, el evento se escribe en una tabla `outbox` dentro de la misma transacción de base de datos.

```sql
BEGIN;
  INSERT INTO bookings (id, status, ...) VALUES (...);
  INSERT INTO outbox (id, event_type, payload, created_at, processed)
    VALUES (uuid, 'booking.created', '{"booking_id":...}', NOW(), false);
COMMIT;
```

Un worker separado (goroutine en Go, Bull job en NestJS) polling cada 500ms:
```sql
SELECT * FROM outbox WHERE processed = false ORDER BY created_at LIMIT 50;
```
Publica cada evento a RabbitMQ, y tras confirmación del broker:
```sql
UPDATE outbox SET processed = true, processed_at = NOW() WHERE id = $1;
```

Limpieza periódica:
```sql
DELETE FROM outbox WHERE processed = true AND processed_at < NOW() - INTERVAL '7 days';
```

**Qué problema resuelve:**
Garantiza consistencia entre la base de datos y el broker de mensajería. Sin Outbox, si la aplicación escribe en la BD pero falla antes de publicar a RabbitMQ (crash, timeout de red), el evento se pierde. Con Outbox, la BD actúa como fuente de verdad y el evento siempre se entregará eventualmente (at-least-once).

---

## 3. Circuit Breaker

**Dónde se aplica:**
- booking-service → pricing-service (cálculo de tarifa)
- booking-service → payment-service (cobro)
- dispatch-service → location-service (conductores cercanos)
- pricing-service → Mapbox Directions API (cálculo de ruta)
- notification-service → FCM / Twilio / SendGrid (servicios externos)

**Cómo se implementa:**
En Go (booking-service, dispatch-service): librería `sony/gobreaker` v2.

```go
cb := gobreaker.NewCircuitBreaker(gobreaker.Settings{
    Name:        "pricing-service",
    MaxRequests: 3,              // requests en half-open
    Interval:    30 * time.Second, // ventana de conteo
    Timeout:     10 * time.Second, // tiempo en open antes de half-open
    ReadyToTrip: func(counts gobreaker.Counts) bool {
        return counts.ConsecutiveFailures >= 5
    },
})

result, err := cb.Execute(func() (interface{}, error) {
    return httpClient.Post(pricingURL, payload)
})
```

En NestJS (notification-service): implementación custom con decorator:
```typescript
@CircuitBreaker({ failureThreshold: 5, resetTimeout: 10000 })
async sendPush(token: string, message: PushMessage): Promise<void> {
    await this.fcmClient.send({ token, ...message });
}
```

Estados del circuit breaker:
```
CLOSED (normal) → OPEN (5 fallos consecutivos) → HALF-OPEN (después de 10s)
                                                    ↙ éxito → CLOSED
                                                    ↘ fallo → OPEN
```

Fallbacks cuando el circuito está abierto:
- pricing-service: retorna última tarifa cacheada en Redis para la misma ruta + recargo de incertidumbre del 5%.
- Mapbox API: retorna ETA basada en datos históricos de TimescaleDB.
- FCM/Twilio: encola el mensaje para reintento posterior via Bull delayed job.

**Qué problema resuelve:**
Evita que un servicio degradado o un API externo caído provoque cascada de timeouts que tumben toda la plataforma. Sin circuit breaker, si Mapbox tarda 30s en responder, el pool de conexiones de pricing-service se agota, booking-service espera, y la app del cliente muestra un spinner infinito.

---

## 4. Cache-Aside (Lazy Loading)

**Dónde se aplica:**
- catalog-service: rutas activas, paradas, horarios (cache en Redis con TTL 5 min).
- pricing-service: reglas de tarifa por ruta (cache en Redis con TTL 10 min).
- user-service: perfiles de conductor consultados frecuentemente por dispatch (cache en Redis con TTL 2 min).
- location-service: ETAs históricas precalculadas por par de paradas + hora del día (cache en Redis con TTL 15 min).

**Cómo se implementa:**
Pseudocódigo del patrón en Go (pricing-service):

```go
func (s *PricingService) GetRules(ctx context.Context, routeID string) (*PricingRules, error) {
    cacheKey := fmt.Sprintf("pricing:rules:%s", routeID)

    // 1. Intentar leer de cache
    cached, err := s.redis.Get(ctx, cacheKey).Result()
    if err == nil {
        var rules PricingRules
        json.Unmarshal([]byte(cached), &rules)
        return &rules, nil
    }

    // 2. Cache miss → leer de PostgreSQL
    rules, err := s.repo.FindByRouteID(ctx, routeID)
    if err != nil {
        return nil, err
    }

    // 3. Escribir en cache con TTL
    data, _ := json.Marshal(rules)
    s.redis.Set(ctx, cacheKey, data, 10*time.Minute)

    return rules, nil
}
```

Invalidación de cache:
- Cuando un admin actualiza reglas de tarifa, pricing-service publica `pricing.rules_updated` a RabbitMQ.
- El mismo pricing-service (u otras réplicas) consume el evento y ejecuta `DEL pricing:rules:{route_id}`.
- La siguiente lectura recargará desde PostgreSQL.

**Qué problema resuelve:**
Reduce la latencia de lecturas frecuentes (rutas, tarifas, perfiles) de ~5-10ms (PostgreSQL) a ~0.5ms (Redis), y reduce la carga en PostgreSQL al servir el 90%+ de las lecturas desde cache. Crítico para pricing-service que es llamado en cada flujo de reserva.

---

## 5. API Gateway

**Dónde se aplica:** Kong (:8000) como punto de entrada único para las tres aplicaciones cliente.

**Cómo se implementa:**
Kong en modo declarativo (DB-less) con configuración en YAML versionada en git:

```yaml
_format_version: "3.0"
services:
  - name: auth-service
    url: http://auth-service:3001
    routes:
      - name: auth-routes
        paths:
          - /api/v1/auth
        strip_path: false
    plugins:
      - name: rate-limiting
        config:
          minute: 20
          policy: redis
          redis_host: redis

  - name: booking-service
    url: http://booking-service:3004
    routes:
      - name: booking-routes
        paths:
          - /api/v1/bookings
        strip_path: false
    plugins:
      - name: jwt
      - name: rate-limiting
        config:
          minute: 60
          policy: redis
          redis_host: redis
      - name: correlation-id
        config:
          header_name: X-Trace-Id
          generator: uuid
```

Responsabilidades del Gateway:
1. **Autenticación JWT:** Valida el access token en cada request (excepto /auth/*).
2. **Rate limiting:** Por IP y por consumer (user_id), con contadores en Redis.
3. **Routing:** Enruta `/api/v1/bookings/*` a booking-service:3004, etc.
4. **CORS:** Headers configurados para las apps Flutter y el admin web.
5. **Request/response logging:** Log estructurado con trace_id para correlación.
6. **Health checks:** Verificación activa de salud de cada upstream.
7. **Load balancing:** Round-robin entre réplicas de cada servicio en K8s.

**Qué problema resuelve:**
Centraliza cross-cutting concerns (auth, rate limiting, logging, CORS) en un solo punto, evitando duplicar esta lógica en cada microservicio. También oculta la topología interna de servicios a los clientes: las apps solo conocen `https://api.ruky.ec:8000`.

---

## 6. Backend-for-Frontend (BFF)

**Dónde se aplica:** admin-bff (NestJS :3012) como agregador exclusivo del Panel Admin React.

**Cómo se implementa:**
El admin-bff no tiene base de datos propia. Expone endpoints específicos para las necesidades del dashboard que agregan datos de múltiples servicios en una sola respuesta.

Ejemplo — Dashboard principal:
```typescript
@Get('dashboard')
@Roles(Role.ADMIN, Role.SUPER_ADMIN)
async getDashboard(): Promise<DashboardResponse> {
    const [activeTrips, todayRevenue, onlineDrivers, pendingBookings] =
        await Promise.all([
            this.bookingClient.getActiveTripsCount(),
            this.paymentClient.getTodayRevenue(),
            this.locationClient.getOnlineDriversCount(),
            this.bookingClient.getPendingBookingsCount(),
        ]);

    return {
        activeTrips,
        todayRevenue,
        onlineDrivers,
        pendingBookings,
        updatedAt: new Date().toISOString(),
    };
}
```

Ejemplo — Crear ruta completa (orquesta 3 servicios):
```typescript
@Post('routes')
@Roles(Role.ADMIN, Role.SUPER_ADMIN)
async createRoute(@Body() dto: CreateRouteDto): Promise<RouteResponse> {
    const route = await this.catalogClient.createRoute(dto.route);
    const stops = await this.catalogClient.createStops(route.id, dto.stops);
    const schedules = await this.catalogClient.createSchedules(route.id, dto.schedules);
    const pricing = await this.pricingClient.createRules(route.id, dto.pricing);

    return { route, stops, schedules, pricing };
}
```

**Qué problema resuelve:**
El panel admin necesita datos agregados de múltiples servicios (dashboards, reportes, flujos multi-paso). Sin BFF, el frontend React haría múltiples llamadas HTTP paralelas, manejando errores parciales, transformación de datos, y autorización granular en el cliente. El BFF centraliza esta lógica en el backend, reduciendo la complejidad del frontend y el número de requests desde el navegador.

---

## 7. Distributed Lock

**Dónde se aplica:**
- matching-service: asignación de asientos en ruta compartida (evita venta doble del mismo asiento).
- dispatch-service: aceptación de dispatch (evita que dos conductores acepten el mismo viaje).
- payment-service: procesamiento de pago (evita cobro doble por retry concurrente).

**Cómo se implementa:**
Redis `SET NX EX` (SET if Not eXists with EXpiration) como lock distribuido.

En Go (matching-service):
```go
func (s *MatchingService) AssignSeats(ctx context.Context, tripID string, seats int) (*Assignment, error) {
    lockKey := fmt.Sprintf("lock:trip:%s", tripID)
    lockValue := uuid.New().String() // valor único para safe release

    // Adquirir lock con TTL de 5 segundos
    ok, err := s.redis.SetNX(ctx, lockKey, lockValue, 5*time.Second).Result()
    if err != nil {
        return nil, fmt.Errorf("redis error: %w", err)
    }
    if !ok {
        return nil, ErrSeatAssignmentInProgress // 409 Conflict
    }

    // Asegurar release del lock
    defer func() {
        // Solo liberar si el valor coincide (evita liberar lock de otro proceso)
        script := redis.NewScript(`
            if redis.call("get", KEYS[1]) == ARGV[1] then
                return redis.call("del", KEYS[1])
            end
            return 0
        `)
        script.Run(ctx, s.redis, []string{lockKey}, lockValue)
    }()

    // Lógica de asignación protegida por el lock
    occupancy, err := s.repo.GetOccupancy(ctx, tripID)
    if err != nil {
        return nil, err
    }
    if occupancy.Available < seats {
        return nil, ErrInsufficientSeats // 409 Conflict
    }

    assignment, err := s.repo.CreateAssignment(ctx, tripID, seats)
    return assignment, err
}
```

Parámetros del lock:

| Servicio | Lock key | TTL | Justificación |
|----------|----------|-----|---------------|
| matching-service | `lock:trip:{trip_id}` | 5s | Asignación de asiento tarda < 100ms, TTL cubre outliers |
| dispatch-service | `lock:dispatch:{request_id}` | 20s | Cubre el timeout de 15s del conductor + latencia |
| payment-service | `lock:payment:{booking_id}` | 30s | Cubre roundtrip a la pasarela de pago |

**Qué problema resuelve:**
Sin distributed lock, dos requests concurrentes podrían leer la misma disponibilidad de asientos (e.g., 1 disponible), ambas decidir que hay espacio, y ambas asignar el asiento — resultando en overbooking. El lock serializa el acceso a la sección crítica, garantizando que solo un proceso modifica la asignación a la vez.

---

## 8. Idempotent Consumer

**Dónde se aplica:**
- Todos los consumers de eventos RabbitMQ (notification-service, payment-service, matching-service, rating-service).
- Todos los endpoints POST críticos que reciben `Idempotency-Key` header (booking-service, payment-service, dispatch-service).

**Cómo se implementa:**

### A nivel de API (HTTP):
```go
func (h *BookingHandler) CreateBooking(c *fiber.Ctx) error {
    idempotencyKey := c.Get("Idempotency-Key")
    if idempotencyKey == "" {
        return c.Status(400).JSON(RFC7807Error{
            Type:   "https://api.ruky.ec/errors/missing-idempotency-key",
            Title:  "Idempotency-Key requerido",
            Status: 400,
        })
    }

    // Verificar si ya se procesó esta key
    cacheKey := fmt.Sprintf("idempotency:booking:%s", idempotencyKey)
    cached, err := h.redis.Get(c.Context(), cacheKey).Result()
    if err == nil {
        // Ya procesado: retornar respuesta original
        var response BookingResponse
        json.Unmarshal([]byte(cached), &response)
        return c.Status(201).JSON(response)
    }

    // Procesar la reserva normalmente
    booking, err := h.service.Create(c.Context(), dto)
    if err != nil {
        return err
    }

    // Guardar respuesta con TTL de 24h
    data, _ := json.Marshal(booking)
    h.redis.Set(c.Context(), cacheKey, data, 24*time.Hour)

    return c.Status(201).JSON(booking)
}
```

### A nivel de consumer (RabbitMQ):
```typescript
@EventPattern('payment.completed')
async handlePaymentCompleted(event: PaymentCompletedEvent): Promise<void> {
    const deduplicationKey = `consumer:notification:${event.eventId}`;

    // Verificar si ya se procesó este evento
    const alreadyProcessed = await this.redis.get(deduplicationKey);
    if (alreadyProcessed) {
        this.logger.debug(`Evento duplicado ignorado: ${event.eventId}`);
        return; // ACK sin reprocesar
    }

    // Procesar el evento
    await this.sendTripCompletedNotification(event);

    // Marcar como procesado con TTL de 7 días
    await this.redis.set(deduplicationKey, '1', 'EX', 604800);
}
```

**Qué problema resuelve:**
RabbitMQ garantiza at-least-once delivery, lo que significa que un mensaje puede entregarse más de una vez (por reconexión del consumer, timeout de ACK, etc.). Sin idempotent consumer, un evento `payment.completed` procesado dos veces enviaría dos notificaciones push al cliente o intentaría cobrar dos veces. La deduplicación por `eventId` en Redis garantiza que el efecto ocurre exactamente una vez (exactly-once semantics a nivel de aplicación).

A nivel de API, los clientes móviles pueden reintentar requests por timeout de red. Sin `Idempotency-Key`, un retry de `POST /bookings` crearía una segunda reserva. La key en Redis garantiza que el segundo request retorna la respuesta original sin efectos secundarios.
