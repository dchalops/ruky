# Ruky - Plataforma de Transporte Urbano (Quito, Ecuador)

## Resumen del Proyecto

Plataforma de movilidad urbana con rutas compartidas y viajes privados on-demand.
Moneda: USD. Idioma principal: es. Ciudad: Quito, Ecuador.

## Arquitectura

- **12 microservicios backend** (7 NestJS + 5 Go/Fiber)
- **3 aplicaciones frontend** (2 Flutter + 1 React)
- **API Gateway**: Kong (:8000)
- **Infraestructura**: PostgreSQL 16, TimescaleDB, Redis 7, RabbitMQ 3.13
- **CI/CD**: GitHub Actions (ci, cd-staging, cd-prod)
- **Observabilidad**: Prometheus + Grafana + Loki

## Servicios y Puertos

| Servicio | Framework | Puerto | BD |
|----------|-----------|--------|----|
| auth-service | NestJS | 3001 | auth_db |
| user-service | NestJS | 3002 | user_db (PostGIS) |
| catalog-service | NestJS | 3003 | catalog_db |
| booking-service | Go/Fiber | 3004 | booking_db |
| matching-service | Go/Fiber | 3005 | matching_db |
| pricing-service | Go/Fiber | 3006 | pricing_db |
| location-service | Go/Fiber | 3007 | location_db (TimescaleDB) |
| dispatch-service | Go/Fiber | 3008 | dispatch_db |
| payment-service | NestJS | 3009 | payment_db |
| rating-service | NestJS | 3010 | rating_db |
| notification-service | NestJS | 3011 | notification_db |
| admin-bff | NestJS | 3012 | Solo Redis |
| admin-web | React/Vite | 5173 | - |

## Aplicaciones Frontend

### Admin Web (admin-web/)
- React 18 + TypeScript + Vite + TailwindCSS
- Componentes UI: shadcn/ui (Radix primitives)
- Data fetching: TanStack React Query
- Forms: React Hook Form + Zod
- Tablas: TanStack React Table
- Mapas: MapLibre GL + mosaicos OpenStreetMap (sin token; `src/lib/mapbox.ts` exporta `mapboxgl` = maplibre); rutas con OSRM
- Graficos: Recharts
- Puerto dev: 5173

### App Pasajero (ruky_app/)
- Flutter 3.41.6 / Dart 3.11.4
- State: Riverpod
- Navigation: GoRouter
- Maps: flutter_map + mosaicos OpenStreetMap (sin token); direcciones con Nominatim
- Package: ec.ruky.ruky_app
- APK debug: build/app/outputs/flutter-apk/app-debug.apk

- iPhone (pocos equipos): `ios/` + `codemagic.yaml` → `.ipa` sin firmar, instalado con Sideloadly (Apple ID gratuito, 7 días, sin push)

### App Conductor (ruky_driver/)
- Flutter 3.41.6 / Dart 3.11.4
- State: Riverpod
- Navigation: GoRouter
- Maps: flutter_map + mosaicos OpenStreetMap (sin token)
- Package: ec.ruky.ruky_driver
- APK debug: build/app/outputs/flutter-apk/app-debug.apk
- Color primario: Verde (#1B5E20) vs Azul del pasajero

## Estado de Implementacion

### Completado
- Toda la infraestructura (Docker, K8s, CI/CD, monitoring)
- 7 servicios NestJS (auth, user, catalog, notification, payment, rating, admin-bff)
- 5 servicios Go/Fiber (booking, matching, pricing, location, dispatch)
- Admin web completo (21 paginas: dashboard, rutas, vehiculos, conductores, clientes, reservas, tarifas, pagos, reportes, soporte, surge zones, settings, gestion admins)
- App pasajero completa (31 pantallas: auth, booking, tracking, profile, private ride, notifications, payments, support, rating)
- App conductor completa (14 pantallas: auth, home, rutas (postulación), mis viajes, trip execution, earnings, documents, profile, carreras privadas, private ride)
- Phase 2: Private Ride feature (dispatch-service + Flutter UI en ambas apps + admin web)
- Phase 3: Control de Conductores + RBAC Admin (suspension inmediata + permisos por rol)
- APKs debug generados para ambas apps Flutter
- Documentacion tecnica completa (arquitectura, flujos, ADRs, patrones, seguridad, algoritmos)
- 3 manuales operativos (setup local, deploy cloud, manual de usuario)
- Rutas compartidas por postulación, asientos, mínimo de pasajeros, suscripción del conductor (2026-11-18)
- Carreras privadas completas: inmediatas con ventana de búsqueda configurable, programadas que el conductor toma por adelantado, ofertas por consulta periódica, historial del pasajero (2026-11-19)
- Inicio de sesión con rostro en ambas apps, sin SMS (2026-11-27)
- Historial de cambios en `CHANGELOG.md`

### Configuracion VS Code
- `.vscode/launch.json` (6 configs: Admin Web Chrome/Edge, Flutter App/Driver Android/Chrome)
- `.vscode/tasks.json` (dev server task para Vite)
- `.vscode/settings.json` (editor, Flutter SDK, ESLint)
- `admin-web/.vscode/launch.json` y `tasks.json` (para abrir solo admin-web)
- Debugger type: `pwa-chrome` / `pwa-msedge` (built-in JS debugger)

## Fixes Aplicados (sesión inicial, 2026-11-17)

### Flutter - Ambas Apps
- `intl: ^0.19.0` → `^0.20.0` (compatibilidad flutter_localizations)
- `CardTheme` → `CardThemeData` (API rename en Flutter 3.41)
- Geolocator API: `locationSettings` param removido → `desiredAccuracy` + `timeLimit`
- MapWidget naming collision con mapbox_maps_flutter → prefix `as mapbox`
- `Size` collision con mapbox → `import 'dart:ui' show Size;`
- Firebase.initializeApp() envuelto en try-catch (evita pantalla negra sin google-services.json)
- google-services.json placeholder creado (reemplazar con Firebase real)
- Plugin com.google.gms.google-services agregado a gradle
- minSdk = 23 (compatibilidad Firebase)

### Flutter - App Pasajero (ruky_app/)
- `flutter_form_builder: ^9.3.0` → `^10.3.0`
- `AppLocalizations.of(context)` → `AppLocalizations.of(context)!` (75 archivos)
- `synthetic-package: false` removido de l10n.yaml
- Imports default vs named corregidos en app.tsx (4 archivos)
- android/ generado con `flutter create --platforms android`
- Fonts placeholder creados (Inter family)

### Flutter - App Conductor (ruky_driver/)
- `vibration: ^1.8.4` → `^2.0.0` (v1 embedding removal)
- `PrivateTrip?` → `trip!` (null assertion)
- android/ generado con `flutter create --platforms android`

### Admin Web (admin-web/)
- Creado `components/ui/alert-dialog.tsx` (shadcn/ui, Radix primitives)
- `ProtectedRoute` children prop: `ReactNode` → `ReactNode?` con `<Outlet />` fallback
- Import mismatches: 4 archivos cambiados de named a default import
- `pwa-chrome` debugger type (VS Code built-in)

## Integración end-to-end (2026-11-17/18)

Se cerraron los flujos completos de las 3 apps contra el backend real en Docker. Resumen por área (detalle en el código y en `openapi/*.yaml`, que se actualizaron con los contratos implementados):

### Convenciones transversales
- **Eventos**: los servicios Go publican vía outbox con sobre `{event_id, event_type, aggregate_type, aggregate_id, payload:{...}, timestamp, metadata}`; payment-service usa el mismo sobre. Los consumidores siempre desenvuelven `payload` (helper `event-envelope.ts` en notification-service).
- **Llamadas servicio a servicio**: JWT HS256 de corta vida `{sub:"<servicio>", role:"SERVICE"}` firmado con `JWT_ACCESS_SECRET` (admin-bff `common/auth/service-token.ts`, dispatch `internal/client/service_token.go`, booking, user-service). `SERVICE` solo se acepta en lecturas de staff, nunca en mutaciones ni en endpoints `/me`.
- **Rutas internas**: catalog expone `/api/v1/internal/*` (pricing, holidays, zones, vehicles available) sin token; Kong NO las enruta. notification-service `/internal/device-tokens` exige `x-internal-api-key` (`INTERNAL_API_KEY`).
- **Errores**: RFC7807 en todos los servicios; admin-bff reenvía tal cual los problemas de upstream.
- **Hora**: lógica de fechas en America/Guayaquil (UTC-5).

### Servicios
- **user-service (nuevo, :3002)**: perfiles cliente/conductor (con `bloodType` opcional, 2026-12-02, y `birthday` "MM-DD", 2026-12-06), contactos de emergencia (CRUD con `PATCH`, visibles en el detalle de staff), favoritos, avatar, documentos KYC (URLs firmadas), estado online/offline del conductor (escribe `driver:availability:{id}` en Redis; location solo indexa pings si existe), vehículo vía catalog `/vehicles/me` y `/vehicles/by-driver/:id`. Consume `user.registered`, `user.status_changed`, `rating.created`, `location.driver_went_offline`. Archivos en volumen `user_uploads`.
- **booking-service**: GET/listados con filtros (`status`, fechas, `userId`/`driverId`/`vehicleId` solo staff), `/bookings/count` y `/trips/active` (staff+SERVICE), SOS, vista de viaje del conductor, paradas arrive/depart, `/drivers/me/next-trip|schedule`, cancelación con motivo, expiración de pagos pendientes (10 min). Reenvía el JWT a matching `find-vehicle`.
- **Saga de pago de reservas**: `booking.created` → payment-service cobra tarjeta (idempotencia `booking:{id}`) o registra EFECTIVO (id fijo `ca540000-0000-4000-8000-000000000000`) → `payment.succeeded|failed` → booking PAID/ASSIGNED o CANCELLED_SYSTEM. `booking.completed` registra ganancias del conductor (efectivo: comisión adeudada como saldo negativo).
- **dispatch-service**: ciclo del conductor `/dispatch/trips/:id` (arrive/start/complete/cancel), aceptación de oferta síncrona, WS con control de acceso, endpoints admin `/dispatch/admin/{metrics,requests}`. Categoría privada por defecto `PRIVATE_DEFAULT_CATEGORY_ID`.
- **pricing/matching ↔ catalog**: reglas de tarifa con alcance ruta → categoría → global, feriados, zonas; `POST /api/v1/matching/find-vehicle` (booking es dueño de `trip_instances`; matching asigna vehículo/conductor sin solapes ±2h).
- **location-service**: migraciones alineadas con la BD real + `outbox_events`; acepta `radius_km|radiusKm`, `category_id|categoryId`; publica `location.driver_went_offline` y `driver.gps_timeout` (60 s).
- **notification-service**: todos los consumidores leen el sobre real; proyecciones locales de destinatarios; registro de tokens FCM (`/notifications/me/devices`, `/internal/device-tokens`); endpoints `/notifications/me/*`; plantillas CRITICAL ignoran preferencias; reintento único y descarte de mensajes venenosos.
- **payment-service**: métodos de pago con UUID propio + EFECTIVO, factura firmada, ganancias y retiros del conductor (`/drivers/me/earnings|payouts`), endpoints admin `/admin/payments`, `/admin/reports/revenue`. Endpoints de cobro solo SERVICE.
- **rating-service**: estrategia JWT registrada (antes todo daba 500), módulo de **tickets de soporte** (`/api/v1/support/tickets` y `/api/v1/admin/support/tickets`), `/admin/reports/count`, listado filtrado `/admin/reports?reportedUserId&status&page&limit`.
- **auth-service**: `/auth/me` 404 si no existe; consume `user.profile_updated|deletion_requested|deletion_cancelled|anonymized`.

### admin-bff = puerta única de `/api/v1/admin/*`
Kong envía todo `/api/v1/admin` a admin-bff. Módulos propios: bookings, drivers, clients, payments (+revenue), pricing (reglas versionadas en catalog), support, dashboard, dispatch, users, exports (descarga con enlace HMAC). El resto lo reenvía `modules/gateway` con las MISMAS reglas que el proxy de Vite (`admin-web/vite.config.ts`): **mantener ambos sincronizados**. El login del panel (`/api/v1/admin/auth/*`) también pasa por el gateway.

### Apps
- Pasajero: flujo de reserva con cotización + método de pago + Idempotency-Key, cancelación con motivo, SOS, selector en mapa, soporte con conversación, rutas/búsqueda contra catalog, notificaciones con cursor.
- Conductor: ejecución de viaje por paradas, viaje privado completo, GPS en segundo plano con token y renovación propia.
- Ambas: el refresh de token acepta `access_token|accessToken` (auth-service responde snake_case).

### Operación local
- `make migrate`: Prisma con `DATABASE_URL` por servicio; SQL de Go con `ON_ERROR_STOP` y, si no hay `psql` local, ejecutado dentro del contenedor de BD. Las migraciones Go son idempotentes.
- `make seed`: catalog siembra 3 rutas activas, reglas de tarifa, zona operativa, feriados, categoría privada `c1000000-0000-4000-8000-000000000001` y vehículo PBA-1234 del conductor sembrado.
- Credenciales externas (Twilio, SendGrid, Firebase, Stripe, Mapbox) siguen siendo de prueba: SMS/push/tarjeta fallan de forma controlada.

## Selección de asientos y unidad en la reserva (2026-11-18)

- **booking-service**: tabla `booking_seats` (migración 000003, PK `trip_instance_id+seat_number` → un asiento no se vende dos veces). `POST /bookings` acepta `seatNumbers` opcional (tantos como `seats`; si se omite se asignan los libres más bajos). Errores `SEATS_UNAVAILABLE` (409) e `INVALID_SEAT_NUMBERS` (400). Cancelación, pago fallido/expirado y no-show liberan los asientos. `GET /bookings/seat-map?routeId&scheduleId&date` devuelve capacidad, asientos ocupados y la unidad (vehículo + conductor: nombre e inicial, foto, calificación). `FindForUpdate` elige el viaje con cupo suficiente (el desborde a un segundo vehículo ya funciona). Numeración: 1 = copiloto, luego filas traseras de izquierda a derecha.
- **matching-service**: `find-vehicle` con `dryRun: true` previsualiza la unidad sin reservarla.
- **catalog-service**: `GET /api/v1/internal/vehicles/:id`; fotos en volumen `catalog_uploads`, servidas por Kong en `/uploads/vehicles/*`.
- **App pasajero** (paso 4): tarjeta de la unidad + dibujo del auto (vista superior) con asientos libres/ocupados/seleccionados; la cantidad de pasajeros = asientos elegidos.
- **Asientos según la unidad**: `vehicles.capacity` = pasajeros sin el chofer y solo admite **4 (auto de 5 asientos)** o **6 (van de 7 asientos)** (DTO de catalog + select del panel). Los asientos vendibles de un viaje salen del vehículo (`internal/vehicles/available` ya no los limita con `schedules.capacity`). La app dibuja auto (1 | 3) o van (1 | 3 | 2) según ese número.
- **Tarifas**: *ruta compartida* = `routes.price_per_seat` × asientos, plano (sin importar paradas, sin multiplicadores); catalog lo envía como `fixedFarePerSeat` en `internal/routes/:id/pricing-rule` y pricing-service lo usa (`breakdown.mode = ROUTE_FIXED`). Solo una ruta sin precio por asiento usa la fórmula de la regla (base + km + paradas × ocupación/pico/feriado, `mode = FORMULA`). *Carrera* (viaje privado, dispatch) = base + km + minuto de la regla PRIVATE, sin asientos. La zona operativa llega al norte hasta la Mitad del Mundo (lat 0.03).
- **Hora del servicio en la app**: `core/utils/service_time.dart` (`serviceNow()`, UTC-5) decide "hoy" y las salidas ya pasadas, sin depender de la zona horaria del teléfono.
- **Rutas MM** (seed de catalog, lunes a viernes): MM-01 Av. Naciones Unidas → Mitad del Mundo 06:00, 06:30, 07:00, 07:30, 17:00, 17:30, 18:00; MM-02 Mitad del Mundo → Av. Naciones Unidas 06:00, 06:30, 07:00, 07:30. Paradas: NNUU y Amazonas, Av. de la Prensa, El Condado, Pomasqui, Mitad del Mundo.
- **Datos de prueba**: `scripts/seed-demo-units.sh` (incluido en `make seed`): 8 conductores con KYC aprobado, avatar y vehículo con foto (`scripts/seed-assets/`); 7 autos de 5 asientos y la van PBN-5502 (Kia Carnival, 7 asientos, categoría Estándar → rutas MM).

## Rutas compartidas por postulación de conductores (2026-11-18)

- **Modelo**: el conductor *toma* (postula a) un horario+fecha desde la app (pestaña **Rutas**): `GET /api/v1/drivers/me/route-offers?date=`, `POST /api/v1/drivers/me/route-applications {routeId, scheduleId, date}`, `DELETE /api/v1/drivers/me/route-applications/:tripId` (solo sin pasajeros). Se crea su `trip_instance` con la capacidad de su vehículo. Plazo: hasta `TRIP_MIN_PASSENGERS_CHECK_HOURS` (3) antes de la salida; un conductor no puede tener dos viajes a menos de 2 h.
- **Pasajero**: el mapa de asientos (`GET /bookings/seat-map`) lista solo las **unidades que postularon** con cupo (`units[]`, cada una con asientos y tarjeta de vehículo/conductor); el pasajero elige unidad y asientos (`tripInstanceId` + `seatNumbers` en `POST /bookings`). **Sin unidades** reserva puestos en la *bolsa de espera* (trip sin `driver_id`, sin número de asiento ni auto). Al postular un conductor, la bolsa pasa a su unidad (más antiguas primero, las que quepan), se asignan asientos y se notifica `booking.unit_assigned`.
- **Revisión a las 3 h** (`CheckMinPassengersUseCase`, cada minuto): unidad con ≥ mínimo → confirmada; con menos → cancelada (`MIN_PASSENGERS_NOT_MET`), reservas CANCELLED_SYSTEM con reembolso total y push al pasajero; push al conductor (`trip.cancelled`) con los otros horarios del día que tienen pasajeros esperando o "no hay pasajeros en ningún horario". Bolsa sin unidad → `NO_UNIT_AVAILABLE`. Dentro del plazo ya no se aceptan reservas sin unidad.
- **Aviso a conductores** (`UnitNeededNotifier`, cada 5 min): bolsas con pasajeros → `trip.unit_needed` a todos los conductores activos con KYC aprobado y vehículo (lista desde user-service), indicando el mínimo; se repite solo si llegan más pasajeros (≥ 30 min).
- Mínimo por defecto `TRIP_MIN_PASSENGERS_DEFAULT=3`; por ruta `routes.min_passengers` (catalog). Migraciones booking 000004/000005 (se reemplazó la unicidad `(schedule_id, departure_date)` por: una bolsa activa por horario y un viaje por conductor y horario).
- Plantillas notification: `trip.cancelled_min_passengers`, `trip.cancelled_no_unit`, `booking.unit_assigned`, `trip.cancelled_driver`, `trip.unit_needed`.
- **Mapas**: `flutter_map` + mosaicos estándar de OpenStreetMap (sin token) en ambas apps (`shared/widgets/map_widget.dart`); en producción usar un proveedor de mosaicos propio/pago.
- **App conductor (Android)**: manifiesto con permisos de ubicación y servicio en primer plano tipo `location` (Android 14+); `BackgroundGpsService` anotado `@pragma('vm:entry-point')`.
- **Fotos de prueba**: fotos reales de Wikimedia Commons con licencia libre (`scripts/seed-assets/CREDITS.md`).

## Correcciones (2026-11-18, ronda "corrige todo")

- **Postulación**: solo conductores con cuenta activa y KYC aprobado (`DRIVER_NOT_ELIGIBLE`, 403).
- **Apps — sesión**: `AuthInterceptor` (ambas apps) con renovación única compartida entre peticiones concurrentes, reintento con cliente sin interceptores y cierre de sesión solo si auth-service rechaza el refresh (antes: varias peticiones en paralelo fallaban con "Invalid or expired access token" y un error de red cerraba la sesión).
- **App conductor — GPS**: CONECTAR pide el permiso de ubicación; sin permiso no se conecta ni arranca el servicio; un servicio que quedó activo sin permiso se detiene al abrir la app.
- **Direcciones**: búsqueda con Photon (photon.komoot.io, respaldo Nominatim) y geocodificación inversa con Nominatim/OpenStreetMap (`ruky_app/lib/shared/services/geocoding_service.dart`), sin token de Mapbox.
- **Kong**: `KONG_DNS_VALID_TTL=5`/`KONG_DNS_STALE_TTL=0` para no enviar tráfico a la IP vieja de un contenedor redesplegado (antes: 502 hasta reiniciar Kong).
- **booking-service**: los errores internos (500) ahora se registran en el log.
- admin-web compila sin errores de TypeScript; admin-bff sin stubs; manifiestos k8s con `DATABASE_URL` correcto por servicio; apps Flutter sin advertencias del analizador.

## Reglas vigentes de rutas compartidas (resumen, 2026-11-18)

1. **Unidades por postulación**: el pasajero solo ve los carros de conductores que tomaron el horario; sin carro reserva en la bolsa de espera (sin asiento).
2. **Reservar en un carro con cupo, a cualquier hora**: mientras el carro no haya salido (SCHEDULED/OPEN/LOCKED) o, si ya va en camino (IN_PROGRESS), mientras no haya pasado la parada de subida del pasajero (eventos `trip_stop_events`). El mapa de asientos recibe `pickupStopId` y marca `inProgress`. La bolsa de espera cierra 15 min antes (`TRIP_FINAL_NOTICE_MINUTES`).
3. **Mínimo de pasajeros (3) a las 3 h**: si la unidad lo alcanza → confirmada; si no → se **pregunta al conductor** (`trip.min_decision_requested`) si la realiza: `POST /api/v1/drivers/me/route-applications/:tripId/decision {accept}`. Acepta → confirmada y push `booking.trip_confirmed` a los pasajeros; rechaza → cancelada con reembolso.
4. **Plazo final 15 min antes**: unidad sin respuesta del conductor → cancelada; bolsa sin unidad → cancelada (`NO_UNIT_AVAILABLE`). El pasajero siempre recibe la decisión (push) al menos 15 min antes.
5. **Toma tardía**: el conductor puede tomar un horario hasta 15 min antes; dentro de las 3 h queda confirmada **bajo su responsabilidad** (no se cancela por el mínimo) y recibe a los pasajeros en espera. Aviso a conductores de pasajeros esperando hasta ese plazo.
6. **Suscripción/bloqueo del conductor** (abajo) y **tarifa fija por asiento** de la ruta siguen vigentes.
7. **Viaje no iniciado** (2026-11-19): una unidad SCHEDULED/OPEN/LOCKED que el conductor no inicia `TRIP_START_GRACE_MINUTES` (60) después de la salida se cancela sola (`TRIP_NOT_STARTED`): reservas CANCELLED_SYSTEM con reembolso total, push al pasajero (`trip.cancelled_not_started`) y al conductor (`trip.not_started_driver`). No quedan reservas activas de días pasados. Lo hace el barrido de cada minuto (`CheckMinPassengersUseCase.ExpireNotStarted`); los viajes IN_PROGRESS no se tocan. La ruta solo se puede **iniciar** desde `TRIP_START_WINDOW_MINUTES` (15) antes de la salida.
8. **Pasajeros para el conductor** (2026-11-19): la vista del viaje (`GET /drivers/me/trips/:id`) trae nombre real (nombre + inicial del apellido, de user-service `/users/clients/:id` con token SERVICE), foto (`passengerAvatarUrl`) y `seatNumbers`; la app los muestra en la pantalla de ejecución del viaje (en «Rutas» solo la cantidad).

## Carreras privadas, historial y correcciones (2026-11-19)

Historial completo en [`CHANGELOG.md`](CHANGELOG.md).

### Conductor (dispatch-service + ruky_driver)
- **Ofertas sin push**: `GET /api/v1/dispatch/offers/me` (PENDING no vencidas). `IncomingOfferListener` (en `app.dart`, cualquier pantalla) consulta cada 3 s y abre la oferta; una pendiente reaparece si se cerró su pantalla. Oferta de **30 s** (`OfferTimeoutSeconds`); si vence sin respuesta se vuelve a ofrecer en la siguiente ronda (solo «Rechazar» o retirarse excluyen) y la app **no** envía rechazo al vencer. Kong: ruta `dispatch-driver-poll` (`/dispatch/offers/me`, `/dispatch/trips/active`) con 120/min por token (`limit_by: header`).
- **Programadas**: `GET /dispatch/scheduled/available|me`, `POST|DELETE /dispatch/scheduled/:id/reserve`, tabla `dispatch_scheduled_reservations` (migración 000004). Se toman/liberan hasta `DISPATCH_SCHEDULED_LEAD_MINUTES` (15) antes; sin dos tomadas a ±90 min; cuenta habilitada (user-service `access`, `USER_SERVICE_URL`). Al activarse se **asigna directo** al conductor que la tomó (oferta ACCEPTED + `dispatch.driver_assigned`); ocupado o bloqueado → búsqueda normal. Push al pasajero `dispatch.scheduled_reserved|released`.
- `GET /dispatch/trips/active`: carrera en curso del conductor. App: tarjeta «Carreras privadas» en Inicio → `/private-rides` (solicitudes vigentes, carrera en curso, Disponibles / Tomadas); listas auto-refrescadas (20 s).
- **GPS**: al abrir la app, si el servidor dice «en línea» se reinicia el servicio en segundo plano (`BackgroundGpsService.ensureRunning`); sin posición nueva se envía la última conocida (antes: desconexión silenciosa a los 60 s, `NO_LOCATION_PINGS`).
- **Errores**: el interceptor de Dio conserva la respuesta y adjunta `AppException` con el `detail` RFC 7807 (`apiErrorMessage(e)`); cada pantalla muestra el motivo real. CONECTAR maneja el error sin romper la pantalla.

### Búsqueda de conductor (carrera inmediata)
- La cotización **no** responde 503 sin conductores: devuelve `drivers_nearby` y `search_window_minutes`; la carrera se registra igual. No filtra por categoría (como la búsqueda).
- La búsqueda dura **`DISPATCH_SEARCH_WINDOW_MINUTES`** (parámetro del sistema en catalog, panel → Configuración → Parámetros, SUPER_ADMIN, 1–30, por defecto 5). Dispatch lo lee de `GET /api/v1/internal/system-parameters/:key` (caché 1 min, `CATALOG_SERVICE_URL`, respaldo 5 min).
- Radio creciente: 5 km los primeros 20 s, 10 km hasta el minuto, luego 15 km (`searchRadiusKm`). Sin aceptación → `CANCELLED` `NO_DRIVERS_AVAILABLE`, sin costo, push al pasajero.
- Al arrancar, dispatch retoma o vence las carreras `SEARCHING` que dejó un reinicio (`ResumeSearching`).

### Pasajero (ruky_app)
- Inicio («Tus carreras privadas (N)») y Viajes muestran las carreras no terminadas (`GET /dispatch/requests/me?status=SEARCHING,ASSIGNED,DRIVER_ARRIVED,ON_TRIP,SCHEDULED`, `myActiveRidesProvider`, auto-refresco 20 s y al pedir una).
- **Viajes** tiene pestañas «Rutas compartidas» y «Carreras (taxi)»: en curso/programadas + historial COMPLETED/CANCELLED (`myRideHistoryProvider`, últimas 50); toque → `/private-ride/tracking/:id`, que se reengancha con `DispatchNotifier.resume`.
- Seguimiento de ruta compartida con salida garantizada (atrás → detalle del viaje); detalle con «Ver dónde está el conductor». Horas de carreras programadas en hora de Quito.

### Servicios
- **Cuerpo JSON vacío**: todos los NestJS (auth, user, catalog, payment, rating, notification, admin-bff) usan `bodyParser: false` + parser propio que acepta cuerpo vacío y responde 400 a JSON mal formado; payment guarda `rawBody` (webhooks).
- **Calificar carreras privadas**: rating-service, si el ID no es una reserva, consulta dispatch `GET /dispatch/request/:id` con el token del usuario (`DISPATCH_SERVICE_URL`). La propina se guarda con la calificación pero aún no se cobra.
- **Parámetros del sistema**: catalog acepta `PATCH /admin/system-parameters/:key` (lo usa el panel; antes solo PUT → editar fallaba), valida rangos de los numéricos y el seed ya no pisa valores editados.

### Pruebas locales con dos emuladores
- `S5_Pixel7` (`emulator-5554`) = app conductor; `Ruky_Pasajero` (`emulator-5556`, `hw.keyboard = yes`) = app pasajero. `adb -s <emu> reverse tcp:8000 tcp:8000`.
- Los emuladores solo entregan GPS cuando reciben `adb -s <emu> emu geo fix <lng> <lat>`: enviarlo periódicamente (p. ej. cada 2 s) para que el conductor siga en línea.
- Login con rostro: el AVD necesita *Front camera: Webcam0* (`hw.camera.front = webcam0`). Las cuentas sembradas registran el rostro en su primer inicio de sesión; para cambiar de persona, «Restablecer rostro» en el panel.

### Pruebas con celulares reales: túnel (2026-11-22)
- `deploy/tunnel/docker-compose.tunnel.yml` (contenedor `ruky-tunnel`, cloudflared quick tunnel → `kong:8000`); dirección actual con `bash scripts/tunnel-url.sh`. Cambia si el contenedor se reinicia.
- Apps: `Env.apiBaseUrl` = dirección guardada en el teléfono (`ServerConfig`, secure storage `server_url_override`, pulsación larga sobre el logo del login) o la compilada (`Env.buildBaseUrl`). Dio la aplica en cada petición (interceptor), el GPS en segundo plano la carga en su isolate; `wsBaseUrl` del pasajero se deriva de la API.
- Secretos en `.env` (raíz, fuera de git). APKs release en `apks/`.
- **APKs de producción (api.ruky.kuntur.tech)** — sin estos `--dart-define` desaparecen las carreras privadas (taxi) y el pasajero apunta a `localhost`:
  - Pasajero: `flutter build apk --release --dart-define=FLAVOR=prod --dart-define=PRIVATE_RIDE_ENABLED=true --dart-define=API_BASE_URL=https://api.ruky.kuntur.tech`
  - Conductor: `flutter build apk --release --dart-define=PRIVATE_RIDE_ENABLED=true --dart-define=API_BASE_URL=https://api.ruky.kuntur.tech`
- **Publicar una versión nueva de las apps**: subir `version:` (X.Y.Z+N) en ambos `pubspec.yaml`, compilar las APK, `scripts/publish-apks.sh` (o `--obligatoria`) y copiar `deploy/oracle/ruky-web/descargas/*` a `/opt/ruky/deploy/oracle/ruky-web/descargas/` (Caddy las sirve en `https://ruky.kuntur.tech/descargas/`); las apps avisan solas al abrir.
- **Servidor de producción** (Hostinger, `2.25.239.89`, código en `/opt/ruky`): `scripts/run-migrations.sh` funciona sin Node ni psql en el host (Prisma dentro de cada contenedor como root; SQL dentro de `ruky-postgres`) y carga `database/<svc>/001_initial_schema.sql` de booking/matching/pricing si la base está vacía (sus `000001` solo hacen `ALTER`).

## Inicio de sesión con rostro, sin SMS (2026-11-27)

- **Reemplaza al OTP por SMS** en ambas apps (decisión: no pagar proveedor de SMS). auth-service `modules/face/`: `POST /api/v1/auth/face/challenge {phone}` → `{challenge_id, account_exists, face_enrolled}` (Redis `face_ch:{id}`, 180 s, un solo uso); `POST /api/v1/auth/face/verify {phone, challengeId, frontImage, turnImage, register?}` (JPEG base64) → tokens como `otp/verify` + `face_enrolled`, `is_new_user`. Solo CLIENT/DRIVER (staff: `FACE_LOGIN_NOT_ALLOWED`).
- **Motor**: `@vladmandic/human` 3.3.6 + `@tensorflow/tfjs-core|converter|backend-wasm` 4.22 (WASM puro: sin binarios nativos, funciona en Alpine y Windows; `tfjs-node` no compila en Windows) + `jpeg-js`. `FaceEngineService`: cargador `file://` propio para los modelos del paquete, el `exports` del paquete está mal formado → se carga `dist/human.node-wasm.js` por ruta; aplica la orientación EXIF; detecciones en serie (Human no es reentrante). ~100–300 ms por foto.
- **Validación en el servidor**: un rostro por foto, tamaño ≥ `FACE_MIN_SIZE` (0.15), frontal |yaw| ≤ 15°, giro Δyaw ≥ 18°, misma persona entre fotos ≥ 0.4, liveness ≥ 0.5 (`FACE_MIN_REAL` antispoof desactivado por defecto: puntajes poco fiables), coincidencia ≥ `FACE_MATCH_THRESHOLD` (0.5). 422 de captura no cuentan como intento; `FACE_MISMATCH`/`FACE_LIVENESS_FAILED` sí: 5 → `face_lock:{userId}` 15 min (`FACE_LOCKED`).
- **Registro**: teléfono nuevo + `register: true` (solo app pasajero) → CLIENT ACTIVE con rostro (`user.registered` + `user.verified`). Cuenta sin rostro (anteriores o restablecida) → se registra en ese inicio (primer uso). El número **no se verifica** (riesgo aceptado); en conductores el admin compara la foto con la cédula (KYC).
- **Datos**: tabla `face_templates` (migración `0003_face_templates`: descriptor float32 + foto JPEG de registro); se borra al anonimizar. Fastify `bodyLimit` 10 MB.
- **SMS apagado**: `OTP_SMS_ENABLED=false` por defecto → `otp/request`, `register/*` responden 410 `OTP_DISABLED` sin enviar nada.
- **Panel**: tarjeta «Rostro de acceso» (`components/face-login-card.tsx`) en detalle de conductor y cliente: foto, fechas, bloqueo; «Restablecer rostro» (ADMIN/SUPER_ADMIN, `users.face_reset`). admin-bff `GET|DELETE /api/v1/admin/users/:id/face` → auth-service (publica `user.face_reset`).
- **Apps**: `shared/widgets/face_capture_view.dart` (idéntico en ambas: `camera` + `google_mlkit_face_detection`, foto cada ~0.5 s, guía «de frente» → «gira la cabeza», umbrales más estrictos que el servidor), `features/auth*/presentation/pages/face_verify_page.dart` (ruta `/face`, reintento con challenge nuevo). Conductor: número sin cuenta → aviso sin abrir la cámara. Permiso `CAMERA` en ambos manifiestos. Se eliminaron `otp_verify_page.dart` y los providers de OTP.

## Rol por app, pico y placa, avisos y cobro (2026-12-02)

Detalle en `CHANGELOG.md` (2026-12-02).
- **Pasajero y conductor con la misma cuenta**: `face/verify` con `app: PASSENGER|DRIVER` → sesión CLIENT o DRIVER; `refresh_token_families.role` la conserva. La app del conductor registra conductores con el rostro (`register: true`, número nuevo o cuenta de pasajero → KYC pendiente).
- **Pico y placa (Quito)**: catalog `modules/pico-placa` (parámetros `PICO_PLACA_ENABLED|HOURS|DIGITS`, sin feriados); user-service (conectarse + barrido 1 min), booking (tomar ruta), dispatch (tomar programada) consultan `GET /api/v1/internal/pico-placa/check`; banner en el Inicio del conductor (`GET /vehicles/me/pico-placa`). Falla abierta si catalog no responde.
- **Esperas**: `ROUTE_WAIT_MINUTES` (aviso `trip.departure_wait` a la hora de salida, booking 000007) y `PRIVATE_RIDE_WAIT_MINUTES` (push al llegar + regla de no-show de dispatch).
- **Panel → Avisos** (`/announcements`): admin-bff `/api/v1/admin/announcements` resuelve destinatarios (usuario, pasajeros de ruta vía booking `/bookings/route-passengers`, todos los pasajeros/conductores/todos vía auth) → notification-service `broadcasts` + plantilla `admin.announcement`.
- **Cobro**: `driver_profiles.billing_mode` SUBSCRIPTION|COMMISSION (vacío = `DRIVER_BILLING_MODE_DEFAULT`); comisión → sin mensualidad; suscripción → payment-service no cobra comisión.
- **Pasajero**: placa enmascarada (`maskPlate`), paradas de subida/bajada en listas desplegables (reserva en 3 pasos), permisos de ubicación/notificaciones en el manifiesto.

## Cambio de horario, mapa del pasajero, push en primer plano y propinas (2026-12-06)

Detalle en `CHANGELOG.md` (2026-12-06).
- **Cumpleaños**: user-service `birthday` ("MM-DD", sin año) en perfiles de cliente y conductor; apps `shared/widgets/birthday_picker.dart` (día + mes); panel lo muestra en el detalle.
- **Cambio de horario**: el conductor lo solicita con justificación (booking `schedule_change_requests`, migración 000008; `POST /drivers/me/route-applications/:tripId/schedule-change`, `GET /drivers/me/schedule-changes`); solo el panel lo aplica (`/schedule-changes`, admin-bff `/api/v1/admin/schedule-changes` → booking `/api/v1/schedule-changes`). Aprobar mueve la unidad y sus reservas; eventos `booking.schedule_changed` y `trip.schedule_change_decided`.
- **Seguimiento de ruta (pasajero)**: el WS `/ws/locations/trip/:id` usa el **tripInstanceId** (no la reserva) y emite `{"type":"location_update","payload":{lat,lng,heading…}}`; respaldo `GET /api/v1/locations/trips/{booking|ride}/:id/driver` (dueño verificado con su token) cada 5 s.
- **Push con la app abierta**: `shared/widgets/push_foreground_listener.dart` (ambas apps, en `app.dart`): banner + navegación a `data.route`; también abre `data.route` al tocar la notificación.
- **Plantillas de notificación**: `notification-service/src/modules/templates/default-templates.ts` (fuente única; el seed la usa) y se crean las faltantes al arrancar. Agregar plantillas nuevas ahí.
- **Propinas**: payment-service `modules/earnings/tips.module.ts` consume `rating.created` → fila `TIP` (tip_amount, sin tocar saldo) + `driver.tip_received`; `GET /api/v1/drivers/me/tips` (Kong `payment-driver-routes`) y `GET /api/v1/admin/tips` (panel → Propinas).
- Los servicios Go no versionan `go.sum`: su Dockerfile hace `go mod tidy`. Para compilar fuera de Docker hacerlo en una copia (con `GOFLAGS=-mod=mod` Go reescribe `go.mod`).

## Chat (2026-11-23)

- notification-service `modules/chat/chat.module.ts`: `chat_messages` (conversation `RIDE:<id>` | `BOOKING:<id>`). Participantes verificados reenviando el token del usuario a dispatch `GET /dispatch/request/:id` o booking `GET /bookings/:id` (caché 30 s); escritura solo con viaje activo (carrera ASSIGNED/DRIVER_ARRIVED/ON_TRIP; reserva PAID…ON_BOARD con conductor). Push `chat.message` al otro participante. `DISPATCH_SERVICE_URL`, `BOOKING_SERVICE_URL`.
- Apps: `features/chat/chat_page.dart` (`/chat/:kind/:id`, sondeo cada 4 s, respuestas rápidas) en ambas; `ChatButton` en seguimiento del pasajero; conductor: barra de la carrera privada y `PassengerCardWidget`.
- Conductor ↔ administración: `ruky_driver/lib/features/support_driver/support_driver.dart` (`/support`, `/support/:id`) sobre los tickets de rating-service (`/api/v1/support/tickets`), que el panel atiende en Soporte.

## Publicidad (2026-11-23)

- catalog-service `modules/ads/ads.module.ts`: modelo `Ad` (placement `HOME_BANNER | TRIPS_BANNER | DRIVER_HOME`, prioridad, fechas, `impressions`, `clicks`); públicos (JWT de cualquier rol) `GET /api/v1/ads?placement=`, `POST /ads/:id/impression|click`; admin `/api/v1/admin/ads` (imágenes con `POST /admin/uploads`). Gateway admin-bff (`CATALOG_SAME_PATH`) y proxy Vite.
- Apps: `shared/widgets/ad_banner.dart` (`AdBanner`) en ambas; pasajero dentro del `ListView` de rutas de Inicio, conductor en Inicio. Panel: `features/ads/ads-page.tsx` (`/ads`).
- Datos de prueba: `scripts/seed-demo-ads.sh` + `scripts/seed-assets/ads/`.
- **Videos** (2026-11-27): `ads.video_url` opcional (MP4 ≤ 15 MB por `POST /admin/uploads` → `/uploads/ads/`, ruta Kong `catalog-vehicle-photos`); `imageUrl` es la miniatura. La app muestra la miniatura con play y abre el video en un modal (`shared/widgets/ad_video_dialog.dart`, `video_player`).

## Promociones (2026-11-23)

- payment-service `modules/promotions`: `PromotionsService` cuenta `booking.completed` (pasajero, ref booking) y `trip.completed` (conductor, ref trip) en `promotion_progress` (único por ref) y otorga una vez por ciclo (`promotion_rewards` único `promotion+subject+period+cycle`). Tipos: `PASSENGER_FREE_ROUTE` (crédito al monedero), `PASSENGER_PRIVATE_RIDE_CREDIT` (`ride_vouchers`), `DRIVER_SUBSCRIPTION_DAYS` (user-service `POST /api/v1/internal/drivers/:id/subscription-bonus`, `INTERNAL_API_KEY`), `DRIVER_COMMISSION_DISCOUNT` (`driver_commission_overrides`, usado por `EarningsService.driverPctFor`). Evento `promo.reward_granted`.
- Cupón de carrera: dispatch `Complete` llama `POST /api/v1/payments/ride-vouchers/redeem` (SERVICE, idempotente por request) y guarda `promo_discount`; payment registra la carrera como efectivo con `cashCollected = tarifa − descuento` (Ruky paga la diferencia al conductor).
- Panel: `features/promotions/promotions-page.tsx` (`/promotions`; gateway admin-bff y proxy Vite → payment-service). Apps: `ruky_app/lib/features/wallet/promotions.dart`, `ruky_driver/lib/features/promotions_driver/driver_promotions.dart`.
- user-service `driver_profiles.subscription_bonus_until`: `computeAccess` habilita si el mes está pagado **o** hay días de bonificación (un bloqueo administrativo siempre gana).

## Referir a un amigo y pago previo en rutas (2026-11-24)

- **Rutas compartidas sin efectivo**: booking-service `CreateBooking` rechaza `domain.CashPaymentMethodID` (`CASH_NOT_ALLOWED`); la app filtra el efectivo en `bookingPaymentMethodsProvider`. payment-service marca CASH con `privateRidesOnly: true`.
- **Referidos** (payment-service `modules/promotions/referrals.service.ts`): `referral_codes` (uno por pasajero, 6 caracteres, creado al abrir la pantalla) y `referrals` (único por referido, PENDING → REWARDED). `GET /api/v1/payments/referrals/me`, `POST /api/v1/payments/referrals/redeem {code}` (CLIENT; rechaza propio código, segundo código, referido inverso y pasajeros con viajes completados: lo consulta con el token del pasajero en booking `GET /bookings/me?status=COMPLETED` y dispatch `GET /dispatch/requests/me?status=COMPLETED`, `BOOKING_SERVICE_URL`/`DISPATCH_SERVICE_URL`). Premio al primer `booking.completed` o `dispatch.completed` del referido (vía `PromotionsService`): `WalletService.credit` tipo `REFERRAL_CREDIT` a ambos (idempotente). Montos: parámetros de catalog `REFERRAL_REWARD_REFERRER|REFERRED` (validados 0–50). Admin: `GET /api/v1/admin/referrals` (gateway admin-bff + proxy Vite) en Panel → Promociones.
- App pasajero: `features/referrals/referrals.dart` (`/referrals`, `ReferFriendButton` «Invita» en el encabezado de Inicio, menú de Perfil).

## Saldo a favor / monedero (2026-11-23)

- payment-service `wallet_entries` (créditos con `remaining` + `expiresAt`, débitos negativos; `idempotencyKey` único). `WalletService`: `balance`, `credit` (+ outbox `wallet.credited`), `debit` (FIFO con `SELECT … FOR UPDATE`, `InsufficientBalanceError`), `notifyForfeited`, `expireDue` (cada 10 min → `wallet.expired`). `SystemParamsService` lee de catalog `CANCEL_CREDIT_MIN_HOURS` (3) y `WALLET_CREDIT_VALID_DAYS` (30).
- Pago con saldo: método `WALLET` (`5a1d0000-…`, listado solo con saldo > 0, `balance`), transacción `gateway=WALLET` SUCCEEDED. Solo rutas compartidas (en carreras = efectivo).
- Cancelación (`booking.cancelled` con `cancelledByRole`/`departureAt`): CLIENT ≥ X h → crédito del valor pagado; < X h → `wallet.credit_forfeited`; sistema → crédito completo (tarjeta: reembolso al gateway). Transferencia sin verificar → `metadata.creditDue`, se acredita al aprobarla.
- App: `features/wallet/wallet.dart` (`/wallet`, Perfil → Mi saldo), opción «Saldo a favor» en el paso 4, aviso en el diálogo de cancelación (`cancellationRuleText`).

## Compartir viaje (2026-11-23)

- App pasajero: `features/trip_share/trip_share.dart` (`ShareTripButton`, `shareTripLink`, `shareBookingTrip`) en `live_tracking_page` (rutas) y `private_ride_tracking_page` (carreras ASSIGNED/DRIVER_ARRIVED/ON_TRIP). Comparte `${Env.apiBaseUrl}/api/v1/locations/shares/<token>/view` con `share_plus`.
- location-service: `POST /api/v1/locations/shares {kind: BOOKING|RIDE, id, sharedBy, title, driverName, vehicle, plate, origin, destination}` — valida propiedad leyendo el viaje con el token del pasajero (booking `GET /bookings/:id`, dispatch `GET /dispatch/request/:id`); Redis `trip_share:{token}` (24 h). Públicos (antes del grupo JWT): `GET /shares/:token` (estado refrescado con token SERVICE cada 10 s vía booking `GET /bookings/:id/share-status` / dispatch; posición del conductor desde `driver:status`) y `GET /shares/:token/view` (HTML embebido, Leaflet + OSM). `DISPATCH_SERVICE_URL`.

## Pago por transferencia bancaria (2026-11-23)

- **Solo reservas de rutas compartidas.** Método fijo `TRANSFER_PAYMENT_METHOD_ID = 7a540000-0000-4000-8000-000000000000` en `GET /payments/methods` (con `instructions` = parámetro de catalog `BANK_TRANSFER_ACCOUNT`, caché 1 min, `CATALOG_SERVICE_URL`; `bookingsOnly: true`). En carreras privadas se trata como efectivo.
- App: paso 4 → `TransferPaymentPanel` (cuenta + copiar, número, comprobante con `image_picker`/`file_picker`); `POST /api/v1/payments/transfer-receipts` (multipart `file`, JPG/PNG/WEBP/PDF ≤ 5 MB, tipo por bytes mágicos) → `receiptId`; `POST /bookings` con `transferReference` y/o `transferReceiptId` (booking-service exige uno: `TRANSFER_PROOF_REQUIRED`).
- Saga: transacción `gateway=TRANSFER`, `PENDING_VERIFICATION` + `payment.succeeded` (reserva confirmada al instante). Archivos en volumen `payment_uploads` (`transfer-receipts/<userId>/<uuid>.<ext>`).
- Panel → Pagos: estado `REVIEW` («Por verificar»), `receiptUrl` firmado (HMAC 15 min, `GET /api/v1/payments/transfer-receipts/:txId/file`), `POST /admin/payments/:id/verify` (→ SUCCEEDED) y `/reject {reason}` (→ REJECTED + `payment.transfer_rejected` → booking-service cancela `PAYMENT_REJECTED`, libera asientos, `booking.cancelled` → push `booking.cancelled_payment_rejected`). Cancelación de una transferencia ya aprobada: `metadata.manualRefundDue` (reembolso manual).

## Suscripción mensual del conductor y bloqueo (2026-11-18)

- **user-service**: la app del conductor está habilitada solo si el **mes en curso está pagado** (`driver_profiles.subscription_paid_through >= YYYY-MM`, hora de Quito) y **no hay bloqueo** (`block_reason` PAYMENT_PENDING | ADMINISTRATIVE | OTHER + `block_message` editable). Pagos en `driver_subscription_payments` (uno por mes). Tarifa `DRIVER_MONTHLY_FEE` (25 USD por defecto). Lógica en `drivers/subscription.policy.ts` + `subscription.service.ts`.
- Endpoints staff (`/api/v1/users/drivers/:id/...`, vía admin-bff `/api/v1/admin/drivers/:id/...`): `GET subscription`, `POST subscription/payments {months, amountPerMonth?, method, note?}`, `PUT block {reason, message}`, `DELETE block`. Un pago levanta automáticamente un bloqueo por falta de pago.
- `GET /drivers/me` y el detalle/listado de conductores incluyen `access {enabled, reason, message}`, `subscriptionPaidThrough`, `monthlyFee`. Conectarse (`POST /drivers/me/online`) y tomar rutas (booking) devuelven 403 `DRIVER_ACCESS_BLOCKED` con el mismo mensaje.
- **Panel**: Conductores → detalle → "Suscripción y acceso" (registrar pago, bloquear con motivo y mensaje, desbloquear, historial); columna "Acceso" en el listado.
- **App conductor bloqueada = no puede hacer nada**: todas las pestañas salvo Perfil muestran la pantalla "Tu aplicación está deshabilitada" con el motivo y el mensaje del administrador. Backend: al bloquear se desconecta al conductor (fuera del índice de despacho → no recibe carreras); un barrido cada 5 min desconecta a quien quede sin acceso (suscripción vencida), sin cortar un viaje en curso; conectarse y tomar rutas devuelven 403 `DRIVER_ACCESS_BLOCKED`.
- **Carreras programadas (dispatch-service)**: `scheduled_at` opcional en `POST /dispatch/quote` y `POST /dispatch/request` (30 min – 7 días; `INVALID_SCHEDULE`), estado `SCHEDULED`, job que activa la búsqueda `DISPATCH_SCHEDULED_LEAD_MINUTES` (15) antes, cancelación sin costo, `GET /dispatch/requests/me?status=`.
- **admin-bff**: acepta `Content-Type: application/json` con cuerpo vacío (DELETE) y responde 400 a JSON mal formado.
- **Carrera privada en la app del pasajero**: tarjeta "Carrera privada" en Inicio con **Pedir ahora** y **Programar** (selector de fecha y hora; `scheduled_at` en `POST /api/v1/dispatch/request`; estado SCHEDULED en el seguimiento, cancelable sin costo).
- **Panel en Docker**: `vite.config.ts` usa los nombres de contenedor cuando `ADMIN_WEB_IN_DOCKER=1` (antes el proxy apuntaba a localhost y el login fallaba dentro del contenedor).

## Phase 3: Control de Conductores + RBAC Admin

### Auth-Service — Modulo Admin (`auth-service/src/modules/admin/`)
- `admin.module.ts` — Importa TokensModule, PrismaService, RedisService, RabbitMQService
- `admin.controller.ts` — 5 endpoints bajo `/api/v1/admin/users`:
  - `GET /` — Listar usuarios (filtros: role, status, search, page, limit) — ADMIN, SUPER_ADMIN, SUPPORT
  - `GET /:id` — Detalle usuario — ADMIN, SUPER_ADMIN, SUPPORT
  - `PATCH /:id/status` — Suspender/Activar — solo SUPER_ADMIN
  - `POST /admin` — Crear admin (email+password+role) — solo SUPER_ADMIN
  - `PATCH /:id/role` — Cambiar rol — solo SUPER_ADMIN
- `admin.service.ts` — Logica de negocio:
  - `updateStatus()`: revoca tokens + flag Redis `suspended:{userId}` (24h TTL) + evento RabbitMQ
  - Proteccion: no permite modificar SUPER_ADMIN
- `dto/admin.dto.ts` — ListUsersQueryDto, UpdateStatusDto, CreateAdminDto, UpdateRoleDto
- `jwt-auth.guard.ts` modificado: check `suspended:{userId}` en Redis despues del blacklist check

### Admin-BFF — Modulo Users (`admin-bff/src/modules/users/`)
- `users.module.ts`, `users.controller.ts`, `users.service.ts` — Proxy al auth-service con JWT forwarding
- `dto/users.dto.ts` — Validacion de entrada
- `service-client.ts` extendido con `fetchWithAuth()` y `fetchMutation()` (timeout 5s, auth header)
- `user.client.ts` extendido con 5 metodos: listUsers, getUser, updateUserStatus, createAdmin, updateUserRole

### Admin-Web — RBAC + Gestion Admins
- `lib/permissions.ts` — Configuracion centralizada:
  - `ROUTE_PERMISSIONS` — mapa ruta → roles permitidos (controla sidebar)
  - `ACTION_PERMISSIONS` — mapa accion → roles (drivers.suspend, drivers.kyc_review, pricing.edit, settings.edit)
  - `canAccess(role, route)` y `canPerform(role, action)` helpers
- `components/ui/require-permission.tsx` — Wrapper para ocultar acciones por rol
- `features/admin-users/admin-users-page.tsx` — Pagina SUPER_ADMIN only:
  - Tabla de admins (nombre, email, rol, estado)
  - Dialog crear admin (form: email, nombre, contrasena, rol)
  - Acciones: suspender/activar, cambiar rol via Select
- `sidebar.tsx` — Usa `canAccess()` en vez del filtro hardcoded, item "Gestion Admins" (Shield icon)
- `app.tsx` — Rutas agrupadas por nivel de acceso:
  - ADMIN+SUPER_ADMIN: dashboard, rutas, vehiculos, conductores, pricing, settings, etc.
  - ADMIN+SUPER_ADMIN+SUPPORT: clientes, reservas, soporte
  - SUPER_ADMIN only: /admin-users
- `driver-detail-page.tsx` — Botones Suspender/Activar y KYC review envueltos en `<RequirePermission>`
- `types/index.ts` — Tipo `AdminUserEntry` agregado

### Matriz de Permisos RBAC

| Seccion | SUPER_ADMIN | ADMIN | SUPPORT |
|---------|:-----------:|:-----:|:-------:|
| Dashboard | full | full | - |
| Rutas / Horarios | CRUD | CRUD | - |
| Vehiculos | CRUD | CRUD | - |
| Conductores | suspend/KYC | solo ver | - |
| Clientes | full | full | solo ver |
| Reservas | full | full | solo ver |
| Tarifas / Privadas | editar | solo ver | - |
| Surge Zones | full | full | - |
| Pagos | full | full | - |
| Reportes | full | full | - |
| Soporte | full | full | full |
| Configuracion | editar | solo ver | - |
| Gestion Admins | full | - | - |

### Flujo de Suspension de Conductor
1. SUPER_ADMIN hace PATCH `/admin/users/{id}/status` con `{ status: "SUSPENDED" }`
2. auth-service: update DB → revokeAllForUser (invalida refresh tokens) → Redis `suspended:{userId}` = 1 (TTL 24h)
3. jwt-auth.guard.ts: en cada request autenticado, verifica `suspended:{userId}` en Redis
4. Resultado: conductor pierde acceso inmediatamente en todas las sesiones activas

## Documentacion

| Archivo | Contenido |
|---------|-----------|
| CHANGELOG.md | Historial cronológico de cambios (qué, cuándo, por qué) |
| docs/README.md | Indice maestro de documentacion |
| docs/01-arquitectura/ | Diagrama Mermaid + tabla de microservicios |
| docs/02-flujos/ | 7 diagramas de secuencia (reserva, taxi, conductor, cancel, pago, admin, carrera programada) |
| docs/03-decisiones/adrs.md | 11 Architecture Decision Records |
| docs/04-patrones/ | 8 patrones de diseno aplicados |
| docs/05-seguridad/ | Modelo de seguridad (auth, roles, rate limiting, PII) |
| docs/06-algoritmos/ | Matching, pricing, concurrencia, metricas, test cases |
| docs/MANUAL_SETUP.md | Setup local completo (dev + prod + K8s + CI/CD) |
| docs/MANUAL_DEPLOY_CLOUD.md | Deploy cloud free tier (Railway, Render, Oracle) |
| docs/MANUAL_USUARIO.md | Manual de usuario con mockups ASCII de las 3 apps |

## Comandos Utiles

```bash
# Levantar todo localmente
make up && make migrate && make seed && make health

# Build APKs
cd ruky_app && flutter build apk --debug
cd ruky_driver && flutter build apk --debug

# Admin web dev
cd admin-web && npm run dev

# Health check
make health

# Ver logs
make logs s=booking-service
```

## APIs Externas Requeridas

| Servicio | Proveedor | Usado por |
|----------|-----------|-----------|
| SMS/OTP | Twilio (login ya no lo usa: rostro; `OTP_SMS_ENABLED=false`) | notification-service |
| Email | SendGrid | notification-service |
| Push | Firebase FCM (gratis; proyecto `ruky-33c0e`, cuenta de servicio en el servidor en `deploy/oracle/secrets/`) | notification-service |
| Pagos | Stripe | payment-service |
| Mapas | Mapbox | pricing-service, dispatch-service, Flutter apps |

## Convenciones de Codigo

### Go (Fiber)
- Clean architecture: domain → repository → usecase → transport
- Outbox pattern para eventos (RabbitMQ)
- pgx para PostgreSQL, go-redis para Redis
- Fiber v2 para HTTP
- Migraciones con golang-migrate

### NestJS
- Modular architecture: module → controller → service → repository
- Prisma ORM
- Class-validator para DTOs
- Bull queues para jobs async

### Flutter
- Feature-first structure: features/{name}/data|domain|presentation
- Riverpod para state management
- GoRouter para navegacion
- Clean architecture layers

### React (Admin Web)
- Feature folders: features/{name}/{page}.tsx
- shadcn/ui components en components/ui/
- TanStack Query para server state
- Zod + React Hook Form para validacion
