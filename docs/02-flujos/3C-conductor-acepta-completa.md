# 3C — Conductor recibe solicitud, acepta, recoge pasajero, completa viaje

> **Comportamiento vigente (2026-11-19)** — difiere del diseño original de abajo en:
> - **Recepción de la oferta:** la app consulta `GET /api/v1/dispatch/offers/me` cada 3 s y la abre
>   sola (el push FCM es opcional). La oferta dura **30 s**; si vence sin respuesta se vuelve a
>   ofrecer, y si se cerró su pantalla reaparece. También se lista en *Carreras privadas* e Inicio.
> - **Aceptar:** `POST /api/v1/dispatch/offers/:id/respond {accepted}`; el ciclo sigue en
>   `/api/v1/dispatch/trips/:id/{arrive,start,complete,cancel}` (estados del request
>   `ASSIGNED → DRIVER_ARRIVED → ON_TRIP → COMPLETED`). Retirarse estando ASSIGNED devuelve la
>   carrera a búsqueda.
> - **GPS:** pings HTTP `POST /api/v1/locations/ping` desde el servicio en segundo plano
>   (`GPS_INTERVAL_SECONDS`); se reinicia solo al abrir la app si el conductor está en línea y, sin
>   posición nueva, envía la última conocida. 60 s sin pings → desconexión (`NO_LOCATION_PINGS`).
> - **Carreras programadas** que el conductor toma por adelantado: ver [3G](3G-carrera-programada.md).
> - **Rutas compartidas:** la pantalla de ejecución muestra nombre, foto y asiento de cada pasajero;
>   la ruta se inicia desde 15 min antes de la salida y se cancela sola si no se inicia 60 min después.

```mermaid
sequenceDiagram
    actor DRV as Conductor (App Flutter)
    participant GW as API Gateway<br/>Kong :8000
    participant DSP as dispatch-service<br/>Go :3008
    participant BOK as booking-service<br/>Go :3004
    participant LOC as location-service<br/>Go :3007
    participant RED as Redis
    participant TSDB as TimescaleDB
    participant PRI as pricing-service<br/>Go :3006
    participant PAY as payment-service<br/>NestJS :3009
    participant RAT as rating-service<br/>NestJS :3010
    participant RMQ as RabbitMQ
    participant NOT as notification-service<br/>NestJS :3011
    actor CLI as Cliente (App Flutter)

    Note over DRV,CLI: El conductor ya está online y transmitiendo GPS

    DRV->>LOC: WS /location/ws<br/>{driver_id, lat, lng, heading, speed, ts}
    LOC->>RED: GEOADD drivers:active {lng} {lat} {driver_id}
    LOC->>TSDB: INSERT INTO gps_points<br/>(driver_id, position, heading, speed, ts)

    Note over DRV,CLI: Conductor recibe solicitud de viaje

    RMQ->>NOT: Consume dispatch.offer o booking.created
    NOT->>DRV: Push: "Nuevo viaje — Av. Amazonas → La Mariscal<br/>$7.40 · 8.5km · Pasajero: María"

    DRV->>DRV: Revisa detalles del viaje (15s para decidir)

    DRV->>GW: POST /api/v1/dispatch/{dispatch_id}/accept
    GW->>DSP: POST /dispatch/{id}/accept

    DSP->>RED: Verifica lock:dispatch:{id} — vigente
    DSP->>RED: Verifica que driver_id coincide con el ofrecido
    DSP->>DSP: Estado dispatch → ACCEPTED

    DSP->>BOK: PUT /bookings/{booking_id}/status<br/>{status: DRIVER_ASSIGNED, driver_id}
    BOK->>BOK: Booking: CONFIRMED → DRIVER_ASSIGNED

    DSP-->>GW: 200 OK — {dispatch_id, booking_id, pickup}
    GW-->>DRV: Viaje aceptado — navegar a punto de recogida

    DSP->>RMQ: Publish trip.driver_assigned<br/>{booking_id, driver_id, eta_pickup_s}
    RMQ->>NOT: Consume trip.driver_assigned
    NOT->>CLI: Push: "Tu conductor Juan va en camino<br/>ETA: 3 min · Toyota Corolla · ABC-1234"

    Note over DRV,CLI: Conductor en camino al punto de recogida

    loop Cada 3 segundos
        DRV->>LOC: WS frame: {lat, lng, heading, speed, ts}
        LOC->>RED: GEOADD drivers:active ...
        LOC->>TSDB: INSERT gps_points
    end

    CLI->>GW: GET /api/v1/location/track/{booking_id}
    GW->>LOC: GET /location/track/{booking_id}
    LOC->>RED: GEOPOS drivers:active {driver_id}
    LOC-->>GW: {lat, lng, eta_remaining_s: 45}
    GW-->>CLI: Posición del conductor en tiempo real

    Note over DRV,CLI: Conductor llega y recoge al pasajero

    DRV->>GW: POST /api/v1/bookings/{booking_id}/pickup
    GW->>BOK: POST /bookings/{id}/pickup

    BOK->>BOK: Valida estado = DRIVER_ASSIGNED
    BOK->>BOK: Booking: DRIVER_ASSIGNED → IN_PROGRESS<br/>pickup_at = NOW()

    BOK-->>GW: 200 OK — {booking_id, status: IN_PROGRESS}
    GW-->>DRV: Viaje iniciado

    BOK->>RMQ: Publish trip.started<br/>{booking_id, pickup_at}
    RMQ->>NOT: Consume trip.started
    NOT->>CLI: Push: "Viaje iniciado. Disfruta tu trayecto"

    Note over DRV,CLI: Viaje en curso — tracking GPS continuo

    loop Cada 3 segundos durante el viaje
        DRV->>LOC: WS frame: {lat, lng, heading, speed, ts}
        LOC->>RED: Actualiza posición
        LOC->>TSDB: Almacena histórico
    end

    Note over DRV,CLI: Conductor completa el viaje

    DRV->>GW: POST /api/v1/bookings/{booking_id}/complete
    GW->>BOK: POST /bookings/{id}/complete

    BOK->>BOK: Valida estado = IN_PROGRESS
    BOK->>LOC: GET /location/trip-summary/{booking_id}
    LOC-->>BOK: {actual_distance_m: 8700, actual_duration_s: 1080,<br/>route_polyline: "..."}

    BOK->>PRI: POST /pricing/finalize<br/>{booking_id, quote_id, actual_distance_m,<br/>actual_duration_s}
    PRI->>PRI: Tarifa cerrada: usa quote original $7.40<br/>(no recalcula por ruta diferente)
    PRI-->>BOK: {final_fare: 7.40, breakdown: {...}}

    BOK->>PAY: POST /payments<br/>Headers: Idempotency-Key: uuid-v4<br/>{booking_id, amount: 7.40, currency: USD,<br/>client_id, payment_method_id}
    PAY-->>BOK: 201 Created — {payment_id, status: COMPLETED}

    BOK->>BOK: Booking: IN_PROGRESS → COMPLETED<br/>completed_at = NOW(), final_fare = 7.40

    BOK-->>GW: 200 OK — {booking_id, status: COMPLETED,<br/>final_fare: 7.40, payment_id}
    GW-->>DRV: Viaje completado — $7.40

    BOK->>RMQ: Publish trip.completed<br/>{booking_id, client_id, driver_id,<br/>fare: 7.40, distance_m, duration_s}

    RMQ->>NOT: Consume trip.completed
    NOT->>CLI: Push: "Viaje completado. Total: $7.40<br/>Califica tu experiencia"
    NOT->>DRV: Push: "Ganancia del viaje: $6.29<br/>Califica al pasajero"

    RMQ->>RAT: Consume trip.completed
    RAT->>RAT: Crea registros de rating pendiente<br/>para cliente y conductor

    Note over DRV,CLI: Ambos califican después del viaje

    CLI->>GW: POST /api/v1/ratings<br/>{booking_id, target: driver, stars: 5, comment: "..."}
    GW->>RAT: POST /ratings
    RAT-->>GW: 201 Created
    GW-->>CLI: Gracias por calificar

    DRV->>GW: POST /api/v1/ratings<br/>{booking_id, target: client, stars: 5}
    GW->>RAT: POST /ratings
    RAT->>RAT: Recalcula promedios ponderados
    RAT-->>GW: 201 Created
    GW-->>DRV: Rating registrado
```

## Notas del flujo

### Máquina de estados del booking

```
PENDING → CONFIRMED → DRIVER_ASSIGNED → IN_PROGRESS → COMPLETED
                  ↘         ↘              ↘
               CANCELLED  CANCELLED     CANCELLED (con fee)
```

### Frecuencia de GPS

| Contexto | Intervalo | Justificación |
|----------|-----------|---------------|
| Conductor en espera (online, sin viaje) | 10 s | Suficiente para geo-index, ahorra batería |
| Conductor en camino a recogida | 3 s | Cliente necesita ETA preciso |
| Viaje en curso | 3 s | Tracking en tiempo real y cálculo de ruta real |

### Ganancia del conductor

[ASUMIDO: Comisión de la plataforma del 15% sobre la tarifa. $7.40 × 0.85 = $6.29 para el conductor. El porcentaje es configurable por SUPER_ADMIN.]

### Tarifa cerrada en la finalización

- `pricing-service` recibe la distancia y duración reales pero retorna la tarifa original del quote.
- Solo se recalcula si el cliente cambió el destino durante el viaje (evento `trip.destination_changed`).
- La diferencia entre tarifa cotizada y costo real se registra como `fare_adjustment` para analytics.
