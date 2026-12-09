# Sección 1 — Diagrama de Arquitectura General

> Flechas sólidas (`-->`) = REST/HTTP síncrono o WebSocket.
> Flechas punteadas (` -.-> `) = eventos asíncronos vía RabbitMQ.

```mermaid
graph TD
    subgraph Clientes["Clientes"]
        APP_CLI["App Cliente<br/>Flutter 3.24+ / Dart 3.5+<br/>Android + iOS"]
        APP_DRV["App Conductor<br/>Flutter 3.24+ / Dart 3.5+<br/>Android + iOS"]
        APP_ADM["Panel Admin<br/>React 18 + TS + Vite<br/>Desktop Web"]
    end

    subgraph Gateway["API Gateway"]
        GW["Kong Gateway<br/>:8000<br/>Auth · Rate Limit · Routing"]
    end

    subgraph Core["Servicios Core"]
        AUTH["auth-service<br/>NestJS :3001<br/>Autenticación OTP + JWT"]
        USER["user-service<br/>NestJS :3002<br/>Perfiles y documentos"]
        CATALOG["catalog-service<br/>NestJS :3003<br/>Rutas, paradas, horarios"]
        BOOKING["booking-service<br/>Go :3004<br/>Reservas y ciclo de viaje"]
        MATCHING["matching-service<br/>Go :3005<br/>Asignación vehículo-asiento"]
        PRICING["pricing-service<br/>Go :3006<br/>Cálculo y reglas de tarifa"]
        LOCATION["location-service<br/>Go :3007<br/>GPS real-time + ETA"]
        DISPATCH["dispatch-service<br/>Go :3008<br/>Despacho on-demand Fase 2"]
    end

    subgraph Soporte["Servicios Soporte"]
        PAYMENT["payment-service<br/>NestJS :3009<br/>Cobros y reembolsos"]
        RATING["rating-service<br/>NestJS :3010<br/>Calificaciones"]
        NOTIF["notification-service<br/>NestJS :3011<br/>Push · SMS · Email"]
        BFF["admin-bff<br/>NestJS :3012<br/>Agregador panel admin"]
    end

    subgraph Datos["Capa de Datos"]
        PG_AUTH[("PostgreSQL<br/>auth_db")]
        PG_USER[("PostgreSQL<br/>user_db")]
        PG_CATALOG[("PostgreSQL + PostGIS<br/>catalog_db")]
        PG_BOOKING[("PostgreSQL + PostGIS<br/>booking_db")]
        PG_MATCHING[("PostgreSQL<br/>matching_db")]
        PG_PRICING[("PostgreSQL<br/>pricing_db")]
        PG_DISPATCH[("PostgreSQL<br/>dispatch_db")]
        PG_PAYMENT[("PostgreSQL<br/>payment_db")]
        PG_RATING[("PostgreSQL<br/>rating_db")]
        PG_NOTIF[("PostgreSQL<br/>notification_db")]
        TSDB[("TimescaleDB<br/>location_db")]
        REDIS[("Redis 7<br/>Cache · GeoIndex · Locks")]
        RABBIT["RabbitMQ<br/>Event Bus"]
    end

    subgraph Externos["Servicios Externos"]
        MAPBOX["Mapbox API<br/>Directions · Matrix<br/>Places · Geocoding"]
        FCM["FCM / APNs<br/>Push Notifications"]
        TWILIO["Twilio<br/>SMS OTP"]
        SENDGRID["SendGrid<br/>Email transaccional"]
        PAY_GW["Pasarela de Pago<br/>Stripe / dLocal"]
    end

    %% --- Clientes a Gateway ---
    APP_CLI --> GW
    APP_DRV --> GW
    APP_ADM --> GW

    %% --- Gateway a Servicios Core ---
    GW --> AUTH
    GW --> USER
    GW --> CATALOG
    GW --> BOOKING
    GW --> MATCHING
    GW --> PRICING
    GW --> LOCATION
    GW --> DISPATCH

    %% --- Gateway a Servicios Soporte ---
    GW --> PAYMENT
    GW --> RATING
    GW --> NOTIF
    GW --> BFF

    %% --- Servicios Core a sus BDs ---
    AUTH --> PG_AUTH
    USER --> PG_USER
    CATALOG --> PG_CATALOG
    BOOKING --> PG_BOOKING
    MATCHING --> PG_MATCHING
    PRICING --> PG_PRICING
    DISPATCH --> PG_DISPATCH
    LOCATION --> TSDB
    LOCATION --> REDIS
    DISPATCH --> REDIS

    %% --- Servicios Soporte a sus BDs ---
    PAYMENT --> PG_PAYMENT
    RATING --> PG_RATING
    NOTIF --> PG_NOTIF

    %% --- Eventos asíncronos a RabbitMQ ---
    BOOKING -.-> RABBIT
    MATCHING -.-> RABBIT
    PRICING -.-> RABBIT
    DISPATCH -.-> RABBIT
    PAYMENT -.-> RABBIT
    RATING -.-> RABBIT
    NOTIF -.-> RABBIT

    %% --- Consumo de eventos desde RabbitMQ ---
    RABBIT -.-> NOTIF
    RABBIT -.-> PAYMENT
    RABBIT -.-> MATCHING
    RABBIT -.-> RATING

    %% --- Servicios a Externos ---
    CATALOG --> MAPBOX
    LOCATION --> MAPBOX
    DISPATCH --> MAPBOX
    PRICING --> MAPBOX
    NOTIF --> FCM
    AUTH --> TWILIO
    NOTIF --> TWILIO
    NOTIF --> SENDGRID
    PAYMENT --> PAY_GW
```

## Notas del diagrama

| Convención | Significado |
|-----------|-------------|
| Flecha sólida `-->` | Comunicación síncrona REST/HTTP o WebSocket |
| Flecha punteada `-.->` | Evento asíncrono vía RabbitMQ (publish/subscribe) |
| Nodo cilíndrico `[("...")]` | Base de datos o almacén persistente |
| Nodo rectangular `["..."]` | Servicio o aplicación |

### Flujo de datos principal

1. Las tres aplicaciones cliente se comunican **exclusivamente** a través del API Gateway (Kong :8000).
2. Kong valida JWT, aplica rate limiting, y enruta al microservicio correspondiente según prefijo de path.
3. Los servicios en Go (booking, matching, pricing, location, dispatch) manejan la lógica crítica de baja latencia.
4. Los servicios en NestJS (auth, user, catalog, payment, rating, notification, admin-bff) manejan CRUD y lógica de negocio estándar.
5. Cada microservicio posee su propia base de datos — nunca dos servicios escriben a la misma tabla.
6. La comunicación entre servicios se realiza preferentemente vía eventos asíncronos (RabbitMQ). Las llamadas síncronas entre servicios se limitan a flujos donde se requiere respuesta inmediata (e.g., pricing-service calcula tarifa para booking-service).
7. Redis actúa como cache compartido de lectura, geo-índice de conductores activos, y proveedor de distributed locks.
8. TimescaleDB almacena el histórico de posiciones GPS con particionamiento automático por tiempo.
