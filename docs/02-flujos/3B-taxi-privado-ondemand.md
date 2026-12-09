# 3B — Cliente solicita taxi privado on-demand (carrera inmediata)

> Actualizado 2026-11-19 según la implementación vigente (ver [`CHANGELOG.md`](../../CHANGELOG.md)).
> Las carreras **programadas** están en [3G](3G-carrera-programada.md).

```mermaid
sequenceDiagram
    actor CLI as Pasajero (ruky_app)
    participant GW as Kong :8000
    participant DSP as dispatch-service<br/>Go :3008
    participant PRI as pricing-service<br/>Go :3006
    participant LOC as location-service<br/>Go :3007
    participant CAT as catalog-service<br/>NestJS :3003
    participant RMQ as RabbitMQ
    participant NOT as notification-service
    actor DRV as Conductor (ruky_driver)

    CLI->>GW: POST /api/v1/dispatch/quote {origin, dest}
    GW->>DSP: quote
    DSP->>LOC: GET drivers/nearby (radio máx. 15 km, sin filtro de categoría)
    DSP->>PRI: POST /pricing/private/quote (base + km + minuto, recargos)
    DSP->>CAT: GET /internal/system-parameters/DISPATCH_SEARCH_WINDOW_MINUTES (caché 1 min)
    DSP-->>CLI: 201 {quote_id, fare, drivers_nearby, search_window_minutes, expires_at}
    Note over CLI: drivers_nearby = 0 → aviso "seguiremos buscando hasta N min"<br/>(ya no se rechaza con 503)

    CLI->>GW: POST /api/v1/dispatch/request (Idempotency-Key) {quote_id, direcciones}
    GW->>DSP: request
    DSP-->>CLI: 201 {request_id, status: SEARCHING}
    Note over CLI: La carrera aparece en Inicio y en Viajes → Carreras (taxi)

    loop Hasta que alguien acepte o venza la ventana (por defecto 5 min)
        DSP->>LOC: drivers/nearby (radio 5 km → 10 km a los 20 s → 15 km al minuto)
        DSP->>DSP: Score (cercanía, rating, rechazos, dirección)
        DSP->>DSP: Crea oferta PENDING (30 s) + outbox dispatch.new_offer
        DSP->>RMQ: dispatch.new_offer
        RMQ->>NOT: push al conductor (opcional: FCM)
        DRV->>GW: GET /api/v1/dispatch/offers/me (cada 3 s)
        GW->>DSP: offers/me
        DSP-->>DRV: {items:[oferta]}
        Note over DRV: La app abre la oferta sola<br/>(cuenta regresiva, Aceptar / Rechazar)
        alt Acepta
            DRV->>GW: POST /dispatch/offers/:id/respond {accepted: true}
            DSP->>DSP: SEARCHING → ASSIGNED (bloqueo de fila)
            DSP->>RMQ: dispatch.driver_assigned → push al pasajero
        else Rechaza
            DRV->>GW: respond {accepted: false}
            Note over DSP: No se le vuelve a ofrecer esta carrera
        else Deja vencer (30 s)
            Note over DSP: Oferta EXPIRED → se le puede volver a ofrecer<br/>en la siguiente ronda
        end
    end

    alt Nadie aceptó dentro de la ventana
        DSP->>DSP: SEARCHING → CANCELLED (NO_DRIVERS_AVAILABLE, sin costo)
        DSP->>RMQ: dispatch.cancelled
        RMQ->>NOT: push "ningún conductor la aceptó a tiempo. No se te cobró nada"
    end
```

## Reglas

| Parámetro | Valor | Dónde se configura |
|-----------|-------|--------------------|
| Ventana de búsqueda | 5 min (1–30) | Panel → Configuración → Parámetros → `DISPATCH_SEARCH_WINDOW_MINUTES` (SUPER_ADMIN) |
| Radio de búsqueda | 5 km (0–20 s) → 10 km (20–60 s) → 15 km (después) | `searchRadiusKm` (base `MaxSearchRadiusKm` = 5) |
| Duración de cada oferta | 30 s | `OfferTimeoutSeconds` (dispatch config) |
| Pausa entre rondas | 5 s | `DispatchRetryDelaySec` |
| Consulta de ofertas en la app | cada 3 s | `IncomingOfferListener` (ruky_driver) |
| Límite Kong para la consulta | 120/min por token | ruta `dispatch-driver-poll` |

- **Sin conductores cerca la carrera se registra igual.** La cotización informa `drivers_nearby` y la
  ventana; la app avisa antes de confirmar.
- **Re-oferta:** un conductor que dejó vencer la oferta (no respondió) vuelve a ser candidato en la
  siguiente ronda; uno que la **rechazó** o se **retiró** después de aceptar, no. La app no envía
  rechazo cuando vence la cuenta regresiva.
- **Reinicios:** la búsqueda vive en memoria; al arrancar, dispatch retoma las carreras `SEARCHING`
  dentro de su ventana y cancela las vencidas (`ResumeSearching`).
- **Categoría:** ni la cotización ni la búsqueda filtran por categoría de vehículo; la categoría solo
  define la tarifa (por defecto `PRIVATE_DEFAULT_CATEGORY_ID`).

### Score multifactor de dispatch

| Factor | Peso | Descripción |
|--------|------|-------------|
| Cercanía | 0.50 | `1 / (1 + distancia_km)` |
| Rating | 0.20 | Placeholder 0.8 (pendiente: rating real del conductor) |
| Rechazos | 0.20 | Placeholder 0.9 (pendiente: tasa real de rechazo) |
| Dirección compatible | 0.10 | Alineación del heading del conductor con el punto de recogida |

### Tarifa cerrada (upfront)

- El `quote_id` fija la tarifa; el pasajero paga exactamente lo cotizado salvo que cambie el destino
  (re-cotización confirmada → `final_fare`).
- La cotización expira a los 90 s; si el pasajero confirma después, se vuelve a cotizar.

### Estados de la carrera

`SEARCHING → ASSIGNED → DRIVER_ARRIVED → ON_TRIP → COMPLETED`, o `CANCELLED` (pasajero, conductor
por no-show, o sistema por `NO_DRIVERS_AVAILABLE`). Si el conductor se retira estando `ASSIGNED`,
la carrera vuelve a `SEARCHING` y se reanuda la búsqueda.

### Dónde lo ve cada uno

- **Pasajero:** Inicio («Tus carreras privadas») y **Viajes → Carreras (taxi)** (en curso,
  programadas e historial). El seguimiento se reengancha a la carrera al abrirse.
- **Conductor:** la oferta aparece sola en cualquier pantalla; si se pierde, reaparece y se lista en
  **Carreras privadas** y en la tarjeta de Inicio («¡Te solicitan una carrera ahora!»).
