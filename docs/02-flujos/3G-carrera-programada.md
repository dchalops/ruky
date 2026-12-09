# 3G — Carrera privada programada (y el conductor que la toma por adelantado)

> Implementado 2026-11-18/19 (ver [`CHANGELOG.md`](../../CHANGELOG.md)). Carrera inmediata: [3B](3B-taxi-privado-ondemand.md).

```mermaid
sequenceDiagram
    actor CLI as Pasajero (ruky_app)
    participant DSP as dispatch-service :3008
    participant USR as user-service :3002
    participant RMQ as RabbitMQ / notification-service
    actor DRV as Conductor (ruky_driver)

    CLI->>DSP: POST /dispatch/quote {origin, dest, scheduled_at}
    Note over DSP: 30 min – 7 días; tarifa a la hora de recogida<br/>(recargo nocturno, feriados). No requiere conductores en línea.
    CLI->>DSP: POST /dispatch/request {quote_id, scheduled_at}
    DSP-->>CLI: 201 {status: SCHEDULED}
    Note over CLI: Aparece en Inicio y en Viajes → Carreras (taxi).<br/>Cancelable sin costo mientras esté SCHEDULED.

    DRV->>DSP: GET /dispatch/scheduled/available (cada 20 s en la app)
    DSP-->>DRV: programadas sin conductor (recogida > ahora + 15 min)
    DRV->>DSP: POST /dispatch/scheduled/:id/reserve
    DSP->>USR: GET /users/drivers/:id (token SERVICE) → access.enabled, KYC
    DSP->>DSP: Reglas: SCHEDULED, > 15 min, sin otra tomada a ±90 min
    DSP->>DSP: INSERT dispatch_scheduled_reservations (PK request_id)
    DSP->>RMQ: dispatch.scheduled_reserved → push "Tu carrera programada ya tiene conductor"

    opt El conductor la libera (hasta 15 min antes)
        DRV->>DSP: DELETE /dispatch/scheduled/:id/reserve
        DSP->>RMQ: dispatch.scheduled_released → push "Buscaremos otro conductor"
    end

    Note over DSP: Job cada 30 s: activa las SCHEDULED con recogida ≤ ahora + 15 min
    alt Tomada y el conductor puede hacerla (libre y habilitado)
        DSP->>DSP: SCHEDULED → ASSIGNED (oferta ACCEPTED registrada)
        DSP->>RMQ: dispatch.driver_assigned → push al pasajero
        DRV->>DSP: GET /dispatch/trips/active → tarjeta "Tienes una carrera en curso"
    else Sin tomar, o el conductor está ocupado / bloqueado
        DSP->>DSP: SCHEDULED → SEARCHING → búsqueda normal (flujo 3B)
    end
```

## Reglas

| Regla | Valor |
|-------|-------|
| Anticipación al pedir | 30 min – 7 días (`INVALID_SCHEDULE` fuera de rango) |
| Activación (búsqueda / asignación) | `DISPATCH_SCHEDULED_LEAD_MINUTES` = 15 min antes de la recogida |
| Tomar / liberar | Hasta 15 min antes (`SCHEDULED_TOO_LATE`) |
| Conflicto de horario | No dos tomadas con recogidas a menos de ±90 min (`SCHEDULED_CONFLICT`) |
| Cuenta del conductor | Activa, KYC aprobado, suscripción al día y sin bloqueo (`DRIVER_ACCESS_BLOCKED`) |
| Otro conductor ya la tomó | `SCHEDULED_NOT_AVAILABLE` (la PK impide dos reservas) |

## Dónde lo ve cada uno

- **Pasajero:** Inicio («Tus carreras privadas») y **Viajes → Carreras (taxi)**; el detalle muestra
  la hora de recogida en hora de Quito y permite cancelar sin costo.
- **Conductor:** Inicio → tarjeta **Carreras privadas** → pestañas *Disponibles* (Tomar carrera) y
  *Tomadas* (Liberar). A la hora se le asigna directamente; debe estar conectado unos minutos antes.
