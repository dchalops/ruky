# Sección 2 — Tabla de Microservicios

## Resumen de servicios

| Servicio | Lenguaje | Responsabilidad | Base de datos | Puerto | Endpoints públicos principales | Escala horizontal |
|----------|----------|----------------|---------------|--------|-------------------------------|-------------------|
| **auth-service** | NestJS / TS | Autenticación OTP (SMS), emisión y rotación de JWT (access + refresh), gestión de sesiones | PostgreSQL (`auth_db`) | 3001 | `POST /auth/otp/send`<br/>`POST /auth/otp/verify`<br/>`POST /auth/token/refresh`<br/>`POST /auth/logout`<br/>`GET /auth/me` | Stateless. HPA por CPU. 2–4 réplicas. |
| **user-service** | NestJS / TS | Gestión de perfiles (cliente y conductor), documentos de conductor, cambio de rol, avatar, preferencias | PostgreSQL (`user_db`) | 3002 | `GET /users/:id`<br/>`PUT /users/:id`<br/>`POST /users/:id/avatar`<br/>`GET /drivers/:id`<br/>`PUT /drivers/:id/documents`<br/>`PUT /drivers/:id/status`<br/>`GET /drivers/:id/vehicles` | Stateless. HPA por CPU. 2–4 réplicas. |
| **catalog-service** | NestJS / TS | CRUD de rutas fijas, paradas geolocalizadas, horarios de salida, vehículos asignables por ruta | PostgreSQL + PostGIS (`catalog_db`) | 3003 | `GET /routes`<br/>`GET /routes/:id`<br/>`POST /routes` (admin)<br/>`GET /routes/:id/stops`<br/>`POST /routes/:id/stops` (admin)<br/>`GET /routes/:id/schedules`<br/>`POST /routes/:id/schedules` (admin)<br/>`GET /routes/nearby?lat=&lng=` | Stateless. HPA por CPU. 2–3 réplicas. Cache Redis en lecturas frecuentes. |
| **booking-service** | Go / Fiber | Creación de reservas (compartida y on-demand), máquina de estados del viaje (PENDING → CONFIRMED → IN_PROGRESS → COMPLETED / CANCELLED), cancelaciones | PostgreSQL + PostGIS (`booking_db`) | 3004 | `POST /bookings`<br/>`GET /bookings/:id`<br/>`GET /bookings/my`<br/>`POST /bookings/:id/cancel`<br/>`POST /bookings/:id/pickup`<br/>`POST /bookings/:id/complete`<br/>`GET /bookings/:id/track` | Stateless. HPA por CPU/memoria. 3–6 réplicas. Distributed lock en Redis para asignación de asientos. |
| **matching-service** | Go / Fiber | Asignación de pasajero a vehículo+asiento en ruta compartida, cálculo de ocupación, liberación de asientos en cancelación | PostgreSQL (`matching_db`) | 3005 | `POST /matching/assign` (interno)<br/>`GET /matching/availability/:route_id/:schedule_id`<br/>`POST /matching/release` (interno)<br/>`GET /matching/occupancy/:trip_id` | Stateless. HPA por CPU. 2–4 réplicas. Lock distribuido para concurrencia de asientos. |
| **pricing-service** | Go / Fiber | Cálculo de tarifa compartida (base + multiplicador por ocupación), cotización upfront para on-demand, reglas de tarifa por ruta, tarifas de cancelación | PostgreSQL (`pricing_db`) | 3006 | `POST /pricing/calculate`<br/>`POST /pricing/quote`<br/>`GET /pricing/rules/:route_id` (admin)<br/>`POST /pricing/rules` (admin)<br/>`PUT /pricing/rules/:id` (admin)<br/>`POST /pricing/cancellation-fee` | Stateless. HPA por CPU. 2–4 réplicas. Cache Redis de reglas de tarifa. |
| **location-service** | Go / Fiber | Recepción de GPS de conductores vía WebSocket, almacenamiento en TimescaleDB, cálculo de ETA con datos históricos + GPS real, geo-queries de conductores cercanos | TimescaleDB (`location_db`) + Redis (geo-index) | 3007 | `WS /location/ws` (conductor)<br/>`GET /location/drivers/nearby?lat=&lng=&radius=`<br/>`GET /location/drivers/:id/position`<br/>`GET /location/eta?origin=&destination=`<br/>`GET /location/track/:trip_id` | Escala con sticky sessions para WebSocket. 3–8 réplicas. Redis GEOADD/GEORADIUS para queries en O(N+log(M)). |
| **dispatch-service** | Go / Fiber | Carreras privadas: cotización, búsqueda con ventana configurable (`DISPATCH_SEARCH_WINDOW_MINUTES`) y radio creciente 5→10→15 km, ofertas de 30 s consultadas por la app, carreras programadas que el conductor toma por adelantado, ciclo del viaje. Lee user-service (acceso del conductor) y catalog (parámetro) | PostgreSQL (`dispatch_db`, incl. `dispatch_scheduled_reservations`) + Redis | 3008 | `POST /dispatch/quote`, `POST /dispatch/request`<br/>`GET /dispatch/requests/me`<br/>`GET /dispatch/offers/me`, `POST /dispatch/offers/:id/respond`<br/>`GET /dispatch/scheduled/available\|me`, `POST\|DELETE /dispatch/scheduled/:id/reserve`<br/>`GET /dispatch/trips/active`, `/dispatch/trips/:id/{arrive,start,complete,cancel}` | Stateless con estado en Redis. HPA por CPU. 2–5 réplicas. Distributed lock por dispatch request. |
| **payment-service** | NestJS / TS | Procesamiento de pagos (Stripe/dLocal), tokenización de tarjetas, cobros, reembolsos, historial de transacciones, webhooks de pasarela | PostgreSQL (`payment_db`) | 3009 | `POST /payments`<br/>`GET /payments/:id`<br/>`POST /payments/:id/refund`<br/>`POST /payment-methods`<br/>`GET /payment-methods`<br/>`DELETE /payment-methods/:id`<br/>`GET /payments/history` | Stateless. HPA por CPU. 2–3 réplicas. Idempotency-Key obligatorio en POST. |
| **rating-service** | NestJS / TS | Calificaciones bidireccionales (cliente↔conductor), cálculo de promedio ponderado, reportes de incidentes | PostgreSQL (`rating_db`) | 3010 | `POST /ratings`<br/>`GET /ratings/driver/:id`<br/>`GET /ratings/client/:id`<br/>`GET /ratings/booking/:id`<br/>`POST /ratings/:id/report` | Stateless. HPA por CPU. 2 réplicas. Baja carga, crece con volumen de viajes. |
| **notification-service** | NestJS / TS | Envío multicanal: push (FCM/APNs), SMS (Twilio), email (SendGrid). Registro de device tokens, historial de notificaciones, templates i18n | PostgreSQL (`notification_db`) | 3011 | `POST /notifications/send` (interno)<br/>`GET /notifications`<br/>`PUT /notifications/:id/read`<br/>`POST /notifications/devices`<br/>`DELETE /notifications/devices/:token` | Stateless. HPA por cola de mensajes. 2–4 réplicas. Bull queue para fan-out. |
| **admin-bff** | NestJS / TS | Backend-for-Frontend del panel admin: agrega datos de múltiples servicios, dashboards, reportes, operaciones administrativas | No tiene BD propia (agrega otros servicios) | 3012 | `GET /admin/dashboard`<br/>`GET /admin/reports/revenue`<br/>`GET /admin/reports/trips`<br/>`GET /admin/users`<br/>`GET /admin/drivers`<br/>`GET /admin/bookings`<br/>`GET /admin/routes`<br/>`PUT /admin/drivers/:id/approve` | Stateless. HPA por CPU. 2 réplicas. Bajo tráfico (solo admins). |
| **api-gateway** | Kong | Punto de entrada único: autenticación JWT, rate limiting, routing, CORS, logging de requests, health checks | Sin BD propia (config declarativa) | 8000 | Proxy transparente a todos los servicios. Prefijo `/api/v1/` | Kong en modo DB-less o con PostgreSQL para config. 2–4 réplicas. HPA por conexiones. |

## Notas complementarias

### Convenciones de endpoints

- Todos los endpoints llevan el prefijo `/api/v1/` gestionado por Kong.
- Los endpoints marcados como `(admin)` requieren rol `ADMIN` o `SUPER_ADMIN`.
- Los endpoints marcados como `(interno)` son service-to-service y no están expuestos a través de Kong.
- Los POST críticos (bookings, payments, dispatch requests) requieren el header `Idempotency-Key: <UUID v4>`.

### Estrategia de escala horizontal

| Criterio de escalado | Servicios |
|---------------------|-----------|
| CPU / memoria | auth, user, catalog, booking, matching, pricing, dispatch, payment, rating, admin-bff |
| Conexiones WebSocket | location-service |
| Profundidad de cola RabbitMQ | notification-service |
| Conexiones activas | api-gateway (Kong) |

### Puertos de desarrollo

Los puertos 3001–3012 son para desarrollo local con `docker-compose`. En producción, todos los servicios se exponen internamente en el cluster K8s vía ClusterIP y el acceso externo pasa exclusivamente por Kong en el puerto 8000 (HTTP) / 8443 (HTTPS).
