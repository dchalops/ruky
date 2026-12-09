# 3F — Admin crea ruta con paradas, horarios y tarifas

```mermaid
sequenceDiagram
    actor ADM as Admin (Panel React)
    participant GW as API Gateway<br/>Kong :8000
    participant BFF as admin-bff<br/>NestJS :3012
    participant CAT as catalog-service<br/>NestJS :3003
    participant PRI as pricing-service<br/>Go :3006
    participant MB as Mapbox API
    participant PG_CAT as PostgreSQL + PostGIS<br/>catalog_db
    participant PG_PRI as PostgreSQL<br/>pricing_db
    participant RMQ as RabbitMQ
    participant NOT as notification-service<br/>NestJS :3011

    Note over ADM,NOT: Admin crea una nueva ruta compartida<br/>con paradas, horarios y tarifas

    ADM->>ADM: Dibuja ruta en mapa Mapbox GL JS<br/>seleccionando puntos de inicio y fin

    ADM->>GW: POST /api/v1/admin/routes<br/>Headers: Authorization: Bearer {jwt_admin}<br/>{name: "Centro-Norte Express",<br/>description: "Ruta desde Centro Histórico<br/>hasta La Carolina",<br/>waypoints: [{lat, lng}, {lat, lng}, ...],<br/>active: false}

    GW->>GW: Valida JWT, verifica rol ADMIN o SUPER_ADMIN
    GW->>BFF: POST /admin/routes

    BFF->>BFF: Valida payload con class-validator

    BFF->>CAT: POST /routes<br/>{name, description, waypoints, active: false}

    CAT->>MB: POST /directions/v5/mapbox/driving<br/>?waypoints={encoded}
    MB-->>CAT: {geometry: encoded_polyline,<br/>distance_m: 12400, duration_s: 2100,<br/>legs: [...]}

    CAT->>PG_CAT: INSERT INTO routes<br/>(id, name, description,<br/>geometry: ST_GeomFromGeoJSON(polyline),<br/>distance_m, estimated_duration_s,<br/>active: false, created_by)
    PG_CAT-->>CAT: route_id: route_abc

    CAT-->>BFF: 201 Created — {route_id: route_abc,<br/>name, distance_m: 12400, duration_s: 2100}
    BFF-->>GW: 201 Created
    GW-->>ADM: Ruta base creada — Paso 1/3 completo

    Note over ADM,NOT: Paso 2 — Agregar paradas geolocalizadas

    ADM->>ADM: Marca paradas en el mapa sobre la ruta

    ADM->>GW: POST /api/v1/admin/routes/{route_id}/stops<br/>{stops: [<br/>  {name: "Plaza Grande", lat: -0.2201, lng: -78.5123,<br/>   order: 1, is_origin: true},<br/>  {name: "Av. Patria", lat: -0.2089, lng: -78.4987,<br/>   order: 2},<br/>  {name: "Parque El Ejido", lat: -0.2045, lng: -78.4956,<br/>   order: 3},<br/>  {name: "Av. Amazonas", lat: -0.1923, lng: -78.4891,<br/>   order: 4},<br/>  {name: "La Carolina", lat: -0.1821, lng: -78.4834,<br/>   order: 5, is_destination: true}<br/>]}
    GW->>BFF: POST /admin/routes/{id}/stops

    BFF->>CAT: POST /routes/{id}/stops

    loop Para cada parada
        CAT->>PG_CAT: Valida proximidad a la ruta:<br/>ST_Distance(<br/>  ST_MakePoint(lng, lat)::geography,<br/>  route.geometry::geography<br/>) < 200m
        CAT->>PG_CAT: INSERT INTO route_stops<br/>(route_id, name, position: ST_MakePoint(lng,lat),<br/>stop_order, is_origin, is_destination)
    end

    CAT->>MB: GET /matrix/v1/mapbox/driving<br/>?sources=0,1,2,3,4&destinations=0,1,2,3,4
    MB-->>CAT: Matriz de distancias y tiempos entre paradas

    CAT->>PG_CAT: INSERT INTO stop_distances<br/>(from_stop_id, to_stop_id,<br/>distance_m, duration_s)<br/>-- Para cada par consecutivo

    CAT-->>BFF: 201 Created — {stops: [{id, name, order, position}...],<br/>distances: [{from, to, meters, seconds}...]}
    BFF-->>GW: 201 Created
    GW-->>ADM: 5 paradas agregadas — Paso 2/3 completo

    Note over ADM,NOT: Paso 3a — Configurar horarios

    ADM->>GW: POST /api/v1/admin/routes/{route_id}/schedules<br/>{schedules: [<br/>  {departure_time: "06:30", days: ["MON","TUE","WED","THU","FRI"]},<br/>  {departure_time: "07:00", days: ["MON","TUE","WED","THU","FRI"]},<br/>  {departure_time: "07:30", days: ["MON","TUE","WED","THU","FRI"]},<br/>  {departure_time: "08:00", days: ["MON","TUE","WED","THU","FRI","SAT"]}<br/>]}
    GW->>BFF: POST /admin/routes/{id}/schedules

    BFF->>CAT: POST /routes/{id}/schedules

    CAT->>PG_CAT: INSERT INTO route_schedules<br/>(route_id, departure_time, days_of_week,<br/>recurrence: WEEKLY, active: true)<br/>-- Para cada horario

    CAT-->>BFF: 201 Created — {schedules: [{id, time, days}...]}
    BFF-->>GW: 201 Created
    GW-->>ADM: 4 horarios configurados

    Note over ADM,NOT: Paso 3b — Configurar tarifas

    ADM->>GW: POST /api/v1/admin/pricing/rules<br/>{route_id: route_abc,<br/>base_fare_per_seat: 2.50,<br/>currency: USD,<br/>occupancy_multipliers: {<br/>  "4": 1.00,<br/>  "3": 1.15,<br/>  "2": 1.35,<br/>  "1": 1.75<br/>},<br/>cancellation_policy: {<br/>  free_before_minutes: 60,<br/>  tiers: [<br/>    {min_before: 30, max_before: 59, percentage: 25},<br/>    {min_before: 15, max_before: 29, percentage: 50},<br/>    {min_before: 0, max_before: 14, percentage: 100}<br/>  ]<br/>},<br/>partial_route_discount: 0.15}
    GW->>BFF: POST /admin/pricing/rules
    BFF->>PRI: POST /pricing/rules

    PRI->>PRI: Valida multiplicadores (≥ 1.0),<br/>porcentajes (0-100), descuento (0-1)

    PRI->>PG_PRI: INSERT INTO pricing_rules<br/>(route_id, base_fare, currency,<br/>occupancy_multipliers: JSONB,<br/>cancellation_policy: JSONB,<br/>partial_route_discount,<br/>effective_from: NOW(), created_by)

    PRI-->>BFF: 201 Created — {rule_id, route_id, base_fare, multipliers}
    BFF-->>GW: 201 Created
    GW-->>ADM: Tarifas configuradas

    Note over ADM,NOT: Paso 4 — Activar la ruta

    ADM->>GW: PUT /api/v1/admin/routes/{route_id}<br/>{active: true}
    GW->>BFF: PUT /admin/routes/{id}
    BFF->>CAT: PUT /routes/{id}<br/>{active: true}

    CAT->>CAT: Valida que la ruta tiene:<br/>- Al menos 2 paradas<br/>- Al menos 1 horario<br/>- Reglas de tarifa configuradas

    CAT->>PG_CAT: UPDATE routes SET active = true,<br/>activated_at = NOW()

    CAT-->>BFF: 200 OK — {route_id, active: true}

    BFF->>RMQ: Publish route.activated<br/>{route_id, name, stops_count: 5,<br/>schedules_count: 4}

    BFF-->>GW: 200 OK
    GW-->>ADM: Ruta activada y visible para clientes

    RMQ->>NOT: Consume route.activated
    NOT->>NOT: Registra para posibles notificaciones<br/>a clientes en zonas cercanas (futuro)
```

## Notas del flujo

### Validaciones de la ruta

| Validación | Servicio | Regla |
|-----------|----------|-------|
| Parada dentro de 200m de la ruta | catalog-service | `ST_Distance(stop, route) < 200m` usando PostGIS |
| Mínimo de paradas | catalog-service | ≥ 2 paradas (origen + destino) |
| Orden de paradas | catalog-service | `stop_order` debe ser secuencial sin gaps |
| Horario válido | catalog-service | `departure_time` formato HH:MM, días válidos |
| Multiplicador ≥ 1.0 | pricing-service | Los multiplicadores no pueden ser menores a 1 (sin descuento por ocupación alta) |
| Ruta activa requiere tarifa | catalog-service | No se puede activar sin `pricing_rules` configuradas |

### Descuento por ruta parcial

- `partial_route_discount: 0.15` significa que un pasajero que toma la ruta a media ruta paga 15% menos proporcionalmente a la distancia que NO recorre.
- Ejemplo: si la ruta completa cuesta $2.50/asiento y el pasajero sube en la parada 3 de 5 (recorre 60% de la ruta), paga: `$2.50 × 0.60 × (1 - 0.15) = $1.28` [ASUMIDO: el descuento se aplica sobre la fracción proporcional de distancia].

### Matriz de distancias entre paradas

- Se usa Mapbox Matrix API para precalcular distancias y tiempos entre cada par de paradas consecutivas.
- Estos datos se almacenan en `stop_distances` para calcular ETAs sin llamar a Mapbox en cada request de cliente.
- La matriz se recalcula si se agregan o reordenan paradas.

### Estado de la ruta

```
DRAFT (active: false) → ACTIVE (active: true) → SUSPENDED → ARCHIVED
```

- **DRAFT**: En configuración por el admin. No visible para clientes.
- **ACTIVE**: Visible y reservable por clientes.
- **SUSPENDED**: Temporalmente desactivada (mantenimiento, incidente). Las reservas futuras se cancelan automáticamente con reembolso.
- **ARCHIVED**: Descontinuada permanentemente. Solo visible en reportes históricos.
