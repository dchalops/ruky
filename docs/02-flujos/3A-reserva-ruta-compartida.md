# 3A — Cliente reserva en ruta compartida (Happy Path)

```mermaid
sequenceDiagram
    actor CLI as Cliente (App Flutter)
    participant GW as API Gateway<br/>Kong :8000
    participant CAT as catalog-service<br/>NestJS :3003
    participant PRI as pricing-service<br/>Go :3006
    participant BOK as booking-service<br/>Go :3004
    participant MAT as matching-service<br/>Go :3005
    participant RED as Redis
    participant RMQ as RabbitMQ
    participant NOT as notification-service<br/>NestJS :3011
    participant DRV as Conductor (App Flutter)

    Note over CLI,DRV: Fase 1 — Ruta compartida con paradas fijas

    CLI->>GW: GET /api/v1/routes?lat=-0.18&lng=-78.48
    GW->>CAT: GET /routes?lat=&lng=
    CAT-->>GW: 200 OK — Lista de rutas cercanas
    GW-->>CLI: Rutas disponibles con paradas y horarios

    CLI->>CLI: Selecciona ruta, parada de recogida,<br/>horario y número de puestos (1-4)

    CLI->>GW: POST /api/v1/pricing/calculate<br/>{route_id, schedule_id, stop_id, seats: 2}
    GW->>PRI: POST /pricing/calculate
    PRI->>PRI: Consulta reglas de tarifa de la ruta
    PRI->>MAT: GET /matching/occupancy/{trip_id}
    MAT-->>PRI: {total_seats: 4, occupied: 1, available: 3}
    PRI->>PRI: Calcula tarifa:<br/>base $2.50 + (ocupación 2/4 → mult 1.0)<br/>= $2.50/puesto × 2 = $5.00
    PRI-->>GW: 200 OK — {fare_per_seat: 2.50, total: 5.00,<br/>seats: 2, multiplier: 1.0}
    GW-->>CLI: Desglose de tarifa

    CLI->>GW: POST /api/v1/bookings<br/>Headers: Idempotency-Key: uuid-v4<br/>{route_id, schedule_id, pickup_stop_id,<br/>seats: 2, fare_quote_id}
    GW->>BOK: POST /bookings

    BOK->>RED: SET idempotency:{key} NX EX 86400
    RED-->>BOK: OK (primera vez)

    BOK->>MAT: POST /matching/assign<br/>{trip_id, seats: 2}
    MAT->>RED: SETNX lock:trip:{trip_id} EX 5
    RED-->>MAT: OK (lock adquirido)
    MAT->>MAT: Verifica disponibilidad:<br/>4 total - 1 ocupado = 3 libres ≥ 2
    MAT->>MAT: Asigna asientos 2 y 3 al cliente
    MAT->>RED: DEL lock:trip:{trip_id}
    MAT-->>BOK: 200 OK — {assignment_id, seats: [2,3],<br/>vehicle_id, driver_id}

    BOK->>BOK: Crea booking en estado CONFIRMED<br/>con assignment_id y fare

    BOK-->>GW: 201 Created — {booking_id, status: CONFIRMED,<br/>route, schedule, pickup_stop, seats,<br/>driver, vehicle, fare}
    GW-->>CLI: Booking confirmado con detalles

    BOK->>RMQ: Publish booking.created<br/>{booking_id, client_id, driver_id,<br/>route_id, schedule_id, seats}

    RMQ->>NOT: Consume booking.created
    NOT->>CLI: Push: "Reserva confirmada para Ruta Centro-Norte,<br/>salida 07:30, 2 puestos"
    NOT->>DRV: Push: "Nuevo pasajero asignado.<br/>Parada: Av. Amazonas, 2 puestos"
```

## Notas del flujo

### Cálculo de tarifa por ocupación

| Asientos ocupados (de 4) | Multiplicador | Tarifa/puesto (ejemplo base $2.50) |
|--------------------------|---------------|-------------------------------------|
| 4 (lleno) | 1.0 | $2.50 |
| 3 | 1.15 | $2.88 |
| 2 | 1.35 | $3.38 |
| 1 (solo) | 1.75 | $4.38 |

[ASUMIDO: Los multiplicadores por ocupación son configurables por ruta desde el panel admin. Los valores de la tabla son defaults razonables para Quito.]

### Idempotencia

- El header `Idempotency-Key` previene reservas duplicadas por reintentos de red.
- Redis almacena la clave con TTL de 24h. Si la clave ya existe, booking-service retorna la respuesta original sin crear duplicado.

### Concurrencia de asientos

- `matching-service` usa distributed lock en Redis (`SETNX`) con TTL de 5 segundos para serializar la asignación de asientos en el mismo trip.
- Si dos clientes intentan reservar el último asiento simultáneamente, el segundo recibe `409 Conflict` con detalle de asientos insuficientes.

### Recogida a media ruta

- Si `pickup_stop_id` no es la primera parada, `booking-service` solicita a `location-service` el ETA desde la posición actual del vehículo hasta la parada del cliente, combinando GPS en tiempo real con datos históricos de TimescaleDB para esa ruta y hora del día.
