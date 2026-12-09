# 3E — Pago con tarjeta: cargo, fallo, reintento, reembolso

```mermaid
sequenceDiagram
    actor CLI as Cliente (App Flutter)
    participant GW as API Gateway<br/>Kong :8000
    participant BOK as booking-service<br/>Go :3004
    participant PAY as payment-service<br/>NestJS :3009
    participant PG as PostgreSQL<br/>payment_db
    participant PGWY as Pasarela de Pago<br/>Stripe / dLocal
    participant RMQ as RabbitMQ
    participant NOT as notification-service<br/>NestJS :3011
    participant ADM as Panel Admin

    Note over CLI,ADM: Paso 1 — Cobro al completar el viaje

    BOK->>PAY: POST /payments<br/>Headers: Idempotency-Key: {booking_id}-charge<br/>{booking_id, client_id, amount: 7.40,<br/>currency: USD, payment_method_id: pm_abc,<br/>type: TRIP_CHARGE}

    PAY->>PG: SELECT * FROM payments<br/>WHERE idempotency_key = '{booking_id}-charge'
    PG-->>PAY: No existe (primera vez)

    PAY->>PG: INSERT INTO payments<br/>(id, booking_id, amount, status: PENDING,<br/>idempotency_key, created_at)

    PAY->>PG: INSERT INTO outbox<br/>(event_type: payment.initiated,<br/>payload, processed: false)

    PAY->>PGWY: POST /v1/charges<br/>{amount: 740, currency: usd,<br/>payment_method: pm_abc,<br/>idempotency_key: pay_xyz}

    Note over PAY,PGWY: Escenario A — Cargo exitoso

    PGWY-->>PAY: 200 OK — {charge_id: ch_123,<br/>status: succeeded}

    PAY->>PG: UPDATE payments SET status = COMPLETED,<br/>gateway_charge_id = 'ch_123',<br/>completed_at = NOW()

    PAY-->>BOK: 201 Created — {payment_id, status: COMPLETED,<br/>charge_id: ch_123}

    PAY->>RMQ: Publish payment.completed<br/>{payment_id, booking_id, amount: 7.40}

    RMQ->>NOT: Consume payment.completed
    NOT->>CLI: Push: "Pago de $7.40 procesado<br/>correctamente con •••• 4242"

    Note over PAY,PGWY: Escenario B — Fallo y reintentos

    PAY->>PGWY: POST /v1/charges<br/>{amount: 740, currency: usd,...}
    PGWY-->>PAY: 402 Payment Failed<br/>{error: card_declined, decline_code: insufficient_funds}

    PAY->>PG: UPDATE payments SET<br/>status = RETRY_1, last_error = 'insufficient_funds',<br/>retry_count = 1, next_retry_at = NOW() + 30s

    PAY->>PAY: Espera 30s (exponential backoff)

    Note over PAY: Reintento 1 (después de 30s)
    PAY->>PGWY: POST /v1/charges (mismo idempotency_key)
    PGWY-->>PAY: 402 Payment Failed<br/>{error: card_declined}

    PAY->>PG: UPDATE payments SET<br/>status = RETRY_2, retry_count = 2,<br/>next_retry_at = NOW() + 120s

    PAY->>PAY: Espera 120s (exponential backoff)

    Note over PAY: Reintento 2 (después de 2 min)
    PAY->>PGWY: POST /v1/charges (mismo idempotency_key)
    PGWY-->>PAY: 402 Payment Failed<br/>{error: card_declined}

    Note over PAY: Máximo de reintentos alcanzado (3)

    PAY->>PG: UPDATE payments SET<br/>status = FAILED, failed_at = NOW(),<br/>final_error = 'insufficient_funds'

    PAY->>RMQ: Publish payment.failed<br/>{payment_id, booking_id, client_id,<br/>error: insufficient_funds, attempts: 3}

    RMQ->>NOT: Consume payment.failed
    NOT->>CLI: Push: "No pudimos cobrar $7.40.<br/>Actualiza tu método de pago para evitar<br/>la suspensión de tu cuenta"

    RMQ->>BOK: Consume payment.failed
    BOK->>BOK: Booking marcado con payment_pending = true<br/>Cliente tiene 24h para resolver

    Note over CLI,ADM: Escenario C — Reembolso

    ADM->>GW: POST /api/v1/payments/{payment_id}/refund<br/>{reason: "passenger_complaint",<br/>amount: 7.40, type: FULL}
    GW->>PAY: POST /payments/{id}/refund

    PAY->>PG: SELECT * FROM payments WHERE id = {payment_id}
    PG-->>PAY: {status: COMPLETED, amount: 7.40,<br/>gateway_charge_id: ch_123}

    PAY->>PAY: Valida: estado COMPLETED,<br/>no existe reembolso previo,<br/>monto ≤ cargo original

    PAY->>PG: INSERT INTO refunds<br/>(payment_id, amount: 7.40, status: PENDING,<br/>reason: passenger_complaint, initiated_by: admin_id)

    PAY->>PGWY: POST /v1/refunds<br/>{charge: ch_123, amount: 740}
    PGWY-->>PAY: 200 OK — {refund_id: re_456,<br/>status: succeeded}

    PAY->>PG: UPDATE refunds SET status = COMPLETED,<br/>gateway_refund_id = 're_456'
    PAY->>PG: UPDATE payments SET<br/>refund_status = FULLY_REFUNDED

    PAY-->>GW: 200 OK — {refund_id, status: COMPLETED,<br/>amount: 7.40}
    GW-->>ADM: Reembolso procesado

    PAY->>RMQ: Publish payment.refunded<br/>{payment_id, refund_id, booking_id,<br/>amount: 7.40, reason}

    RMQ->>NOT: Consume payment.refunded
    NOT->>CLI: Push: "Reembolso de $7.40 procesado.<br/>Verás el monto en 3-5 días hábiles"
```

## Notas del flujo

### Estrategia de reintentos

| Intento | Delay | Delay acumulado | Acción si falla |
|---------|-------|-----------------|-----------------|
| 1 (original) | 0 s | 0 s | Registra error, programa reintento |
| 2 | 30 s | 30 s | Registra error, programa reintento |
| 3 | 120 s (2 min) | 150 s | Registra error, programa reintento |
| 4 (final) | 300 s (5 min) | 450 s | Marca como FAILED, notifica al cliente |

[ASUMIDO: Se usan 3 reintentos con backoff exponencial base 30s × 2^n. Configurable via variable de entorno.]

### Idempotencia en pagos

- Cada intento de cobro usa el mismo `idempotency_key` en la pasarela para evitar cobros dobles.
- El `payment-service` también usa Idempotency-Key a nivel de API para proteger contra reintentos del booking-service.
- Patrón Outbox: el evento `payment.initiated` se escribe en la tabla `outbox` en la misma transacción que el INSERT del payment. Un worker separado publica los eventos pendientes a RabbitMQ.

### Tipos de reembolso

| Tipo | Monto | Iniciador | Caso de uso |
|------|-------|-----------|-------------|
| `FULL` | 100% del cargo | ADMIN, SUPPORT | Queja justificada, error del sistema |
| `PARTIAL` | % configurable | ADMIN, SUPPORT | Compensación parcial |
| `CANCELLATION_CREDIT` | Tarifa de cancelación | Sistema automático | Cancelación dentro de política gratuita pero cobrada por error |

### Manejo de disputas

- Si el pago falla definitivamente, el booking queda en estado `PAYMENT_PENDING`.
- El cliente tiene 24 horas para actualizar su método de pago y reintentar.
- Después de 24 horas, el booking se marca como `PAYMENT_DEFAULTED` y se restringe al cliente de hacer nuevas reservas hasta resolver la deuda.
- SUPPORT y ADMIN pueden resolver manualmente deudas pendientes desde el panel.

### Pasarela de pago

[ASUMIDO: Se usa Stripe como pasarela principal por su soporte en Ecuador y manejo de USD. dLocal como fallback para métodos de pago locales. La elección final depende de las condiciones comerciales al momento de integración.]
