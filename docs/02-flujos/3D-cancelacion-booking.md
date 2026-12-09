# 3D — Cliente cancela un booking antes del departure

```mermaid
sequenceDiagram
    actor CLI as Cliente (App Flutter)
    participant GW as API Gateway<br/>Kong :8000
    participant BOK as booking-service<br/>Go :3004
    participant PRI as pricing-service<br/>Go :3006
    participant MAT as matching-service<br/>Go :3005
    participant PAY as payment-service<br/>NestJS :3009
    participant RMQ as RabbitMQ
    participant NOT as notification-service<br/>NestJS :3011
    actor DRV as Conductor (App Flutter)

    Note over CLI,DRV: Cancelación de ruta compartida<br/>antes del horario de salida

    CLI->>GW: POST /api/v1/bookings/{booking_id}/cancel<br/>{reason: "schedule_change"}
    GW->>BOK: POST /bookings/{id}/cancel

    BOK->>BOK: Valida estado booking = CONFIRMED<br/>o DRIVER_ASSIGNED

    BOK->>BOK: Calcula tiempo hasta departure:<br/>departure 07:30, now 06:45 → 45 min

    BOK->>PRI: POST /pricing/cancellation-fee<br/>{booking_id, minutes_before_departure: 45,<br/>booking_type: SHARED_ROUTE, seats: 2}

    PRI->>PRI: Evalúa política de cancelación:

    Note over PRI: Política de cancelación Ruta Compartida:<br/>≥ 60 min antes → $0.00 (gratis)<br/>30-59 min antes → 25% de tarifa<br/>15-29 min antes → 50% de tarifa<br/>< 15 min antes → 100% de tarifa

    PRI->>PRI: 45 min antes → 25% de $5.00 = $1.25
    PRI-->>BOK: {cancellation_fee: 1.25, policy: "25%",<br/>minutes_before: 45}

    alt Hay tarifa de cancelación
        BOK->>PAY: POST /payments<br/>Headers: Idempotency-Key: uuid-v4<br/>{booking_id, amount: 1.25, type: CANCELLATION_FEE,<br/>client_id, payment_method_id}
        PAY->>PAY: Procesa cobro de cancelación
        PAY-->>BOK: 201 Created — {payment_id, status: COMPLETED}
    end

    BOK->>MAT: POST /matching/release<br/>{booking_id, trip_id, seats: [2, 3]}
    MAT->>MAT: Libera asientos 2 y 3 del trip
    MAT->>MAT: Recalcula ocupación:<br/>4 total, 1 ocupado (antes 3 con el cancelado)
    MAT-->>BOK: 200 OK — {released_seats: [2, 3],<br/>new_occupancy: {occupied: 1, available: 3}}

    BOK->>BOK: Booking: CONFIRMED → CANCELLED<br/>cancelled_at = NOW()<br/>cancellation_fee = 1.25<br/>cancellation_reason = "schedule_change"

    BOK-->>GW: 200 OK — {booking_id, status: CANCELLED,<br/>cancellation_fee: 1.25,<br/>refund: null}
    GW-->>CLI: Reserva cancelada. Cargo: $1.25

    BOK->>RMQ: Publish booking.cancelled<br/>{booking_id, client_id, driver_id,<br/>route_id, trip_id, seats_released: [2, 3],<br/>cancellation_fee: 1.25, new_occupancy: 1}

    par Notificaciones en paralelo
        RMQ->>NOT: Consume booking.cancelled
        NOT->>CLI: Push: "Reserva cancelada.<br/>Cargo de cancelación: $1.25"
        NOT->>DRV: Push: "Un pasajero canceló.<br/>2 puestos liberados en tu próximo viaje"
    and Repricing para pasajeros restantes
        RMQ->>PRI: Consume booking.cancelled
        PRI->>PRI: Recalcula tarifa para pasajero restante:<br/>1 de 4 asientos → multiplicador 1.75<br/>Nuevo precio: $2.50 × 1.75 = $4.38

        Note over PRI: El pasajero restante NO paga más<br/>de lo que ya se le cotizó.<br/>La plataforma absorbe la diferencia.<br/>[ASUMIDO]

        PRI->>PRI: Registra fare_adjustment<br/>para reporting de pérdidas
    end

    Note over CLI,DRV: Caso alternativo: cancelación gratuita (≥ 60 min)

    Note right of PRI: Si minutes_before ≥ 60:<br/>cancellation_fee = 0.00<br/>Se omite el cobro al payment-service.<br/>El resto del flujo es idéntico.

    Note over CLI,DRV: Caso alternativo: booking on-demand (Fase 2)

    Note right of BOK: Política de cancelación On-demand:<br/>Antes de asignar conductor → $0.00<br/>Después de asignar, conductor < 2 min en camino → $0.50<br/>Conductor > 2 min en camino → $2.00<br/>Después de pickup → No cancelable (solo por conductor)
```

## Notas del flujo

### Políticas de cancelación

#### Ruta Compartida

| Tiempo antes de salida | Tarifa de cancelación | Justificación |
|------------------------|----------------------|---------------|
| ≥ 60 minutos | $0.00 (gratis) | Tiempo suficiente para reasignar asiento |
| 30–59 minutos | 25% de la tarifa reservada | Ventana intermedia, riesgo moderado |
| 15–29 minutos | 50% de la tarifa reservada | Alta probabilidad de asiento vacío |
| < 15 minutos | 100% de la tarifa reservada | Imposible reasignar, pérdida total |

#### Taxi On-demand (Fase 2)

| Estado del viaje | Tarifa de cancelación | Justificación |
|-----------------|----------------------|---------------|
| Antes de asignar conductor | $0.00 | Sin impacto |
| Conductor asignado, < 2 min en camino | $0.50 | Compensación mínima al conductor |
| Conductor asignado, ≥ 2 min en camino | $2.00 | Compensa tiempo y combustible |
| Después de pickup (IN_PROGRESS) | No cancelable por cliente | Solo el conductor puede finalizar |

[ASUMIDO: Las tarifas de cancelación y umbrales temporales son configurables por ADMIN desde el panel. Los valores presentados son defaults iniciales.]

### Impacto en ocupación y repricing

- Cuando un pasajero cancela en ruta compartida, la ocupación del trip baja.
- Si la ocupación baja de 4 a menos, la tarifa por asiento para los pasajeros restantes DEBERÍA subir según el multiplicador, pero **los pasajeros que ya reservaron mantienen su tarifa original**. La plataforma absorbe la diferencia como costo operativo.
- Los nuevos pasajeros que reserven DESPUÉS de la cancelación reciben la tarifa recalculada con el multiplicador actualizado.

### Reembolso vs no-cobro

- Si el booking era ruta compartida sin prepago, el `cancellation_fee` es un **cargo nuevo** (no un reembolso parcial).
- Si hubo prepago (Fase futura de prepago), se hace reembolso parcial = `tarifa_original - cancellation_fee`.
