# Historial de cambios — Ruky

Registro cronológico de lo que se construyó y corrigió en la plataforma (Quito, Ecuador).
El detalle técnico vigente vive en [`CLAUDE.md`](CLAUDE.md) y en [`docs/`](docs/README.md);
este archivo responde **qué cambió, cuándo y por qué**.

Formato: cada fecha agrupa los cambios por área. **Nuevo** = funcionalidad, **Cambio** =
comportamiento distinto al anterior, **Corrección** = error resuelto.

---

## 2026-12-09

### App del pasajero para iPhone (pocos equipos, sin cuenta de Apple)
- **Nuevo:** proyecto iOS de `ruky_app` (`ios/`, bundle `ec.ruky.pasajero`, nombre «Ruky», iOS 15.5+
  por ML Kit, solo vertical, permisos de cámara / fotos / ubicación). `codemagic.yaml` (raíz):
  workflow manual `ios-pasajero-sin-firma` que compila en la Mac gratuita de Codemagic y entrega
  `ruky-pasajero.ipa` sin firmar; se instala con Sideloadly (Windows) firmando con un Apple ID
  gratuito (dura 7 días; sin push: el Apple ID gratuito no permite notificaciones).
- **Cambio:** el aviso de actualización (APK) solo se muestra en Android.
- **Corrección:** `.gitignore` excluye `deploy/oracle/secrets/` (cuenta de servicio de Firebase).

## 2026-12-06

### El conductor no recibía carreras privadas aunque decía «En línea»
- **Corrección:** tras un corte de GPS de más de 60 s (p. ej. al abrir la app o con el teléfono
  dormido) location-service desconecta al conductor; la app seguía mostrando «En línea» y sus
  pings se descartaban (`indexed:false`, `DRIVER_NOT_AVAILABLE`), así que dispatch no lo encontraba
  («no candidates found»). Ahora el servicio de GPS detecta esa respuesta y vuelve a conectarse
  solo (`POST /drivers/me/online`, máximo cada 30 s); si el servidor lo rechaza (bloqueo, pico y
  placa, documentos vencidos) se detiene y la app lo avisa. Inicio refresca el estado cada 30 s.
  App conductor 1.2.1+4.

### Cumpleaños en el perfil (día y mes, sin año)
- **Nuevo:** pasajero (Perfil → Editar perfil) y conductor (Perfil → «Cumpleaños») registran su
  cumpleaños con listas de **Día** y **Mes** (sin año; opcional, «Quitar» lo borra). El día se ajusta
  al mes (máximo 30 en abril, 29 en febrero).
- user-service: columna `birthday` VARCHAR(5) `"MM-DD"` en `client_profiles` y `driver_profiles`
  (migración `20261206000000_birthday`), `birthday` en `PATCH /users/me` y `/drivers/me` (validado:
  fecha real del mes; `''` lo borra) y en las respuestas; se borra al anonimizar la cuenta.
- Panel: «Cumpleaños» en el detalle del cliente y del conductor («25 de marzo»).

### Cambio de horario del conductor, aprobado por la administración
- **Nuevo:** en «Rutas», un horario tomado (SCHEDULED/OPEN/LOCKED) tiene «Solicitar cambio de
  horario»: el conductor elige día y otro horario de la misma ruta y escribe una justificación
  (≥ 10 caracteres). No cambia nada hasta que el panel lo aprueba. «Mis cambios de horario»
  (icono en el encabezado de Rutas, `/schedule-changes`) muestra el estado y la nota.
- **Nuevo — Panel → Cambios de horario** (`/schedule-changes`, ADMIN/SUPER_ADMIN): pendientes con
  origen → destino, pasajeros y justificación; «Aprobar cambio» mueve la unidad y sus reservas al
  nuevo horario (valida 15 min de anticipación y que el conductor no tenga otro viaje a ±2 h) y
  reinicia las revisiones de mínimo/aviso; «Rechazar» con nota.
- booking-service: tabla `schedule_change_requests` (migración 000008, una pendiente por unidad),
  `POST /drivers/me/route-applications/:tripId/schedule-change`, `GET /drivers/me/schedule-changes`,
  `GET /schedule-changes?status=`, `POST /schedule-changes/:id/approve|reject` (admin-bff
  `/api/v1/admin/schedule-changes`). Eventos `booking.schedule_changed` (push CRÍTICO al pasajero
  con la hora nueva y la opción de cancelar sin costo) y `trip.schedule_change_decided` (push al
  conductor: aprobado/rechazado con la nota).

### El pasajero no veía al conductor en el mapa de la ruta
- **Corrección:** la app se suscribía al WebSocket con el ID de la **reserva**, pero location-service
  emite los pings en la sala del **viaje** (`tripInstanceId`) y con el formato
  `{"type":"location_update","payload":{…}}`, que la app no reconocía. Ahora la app lee el viaje de
  la reserva, se conecta a esa sala, entiende ambos formatos y renueva el token en cada reconexión.
- **Nuevo:** `GET /api/v1/locations/trips/{booking|ride}/:id/driver` (JWT del pasajero, verifica que
  el viaje sea suyo): última posición del conductor. La app la consulta cada 5 s mientras el WS no
  entrega, así el auto aparece de inmediato y en redes que cortan WebSockets.
- **Corrección (conductor):** al abrir la ejecución de una ruta que ya está en curso, el GPS vuelve a
  asociar los pings a ese viaje (antes solo al pulsar «Iniciar viaje»).

### Mensajes del chat sin notificación push
- **Corrección:** con la app abierta Android no muestra los push (FCM los entrega a `onMessage`) y
  ninguna app los atendía; el conductor tampoco abría la pantalla al tocar la notificación. Nuevo
  `PushForegroundListener` (ambas apps): aviso arriba con título y texto (toque → abre el chat u otra
  pantalla de `data.route`; no aparece si ese chat ya está abierto) y apertura de `data.route` al
  tocar una notificación con la app en segundo plano o cerrada.
- **Corrección:** las plantillas de notificación solo existían si alguien corría el seed; en
  producción faltaban algunas (p. ej. `chat.message`) y el envío fallaba en silencio.
  notification-service crea al arrancar las plantillas que falten (`default-templates.ts`, la misma
  lista que usa el seed) sin tocar las existentes.

### Propinas visibles para el conductor y el panel
- **Corrección:** la propina elegida al calificar se guardaba en rating-service pero nadie la
  registraba. payment-service consume `rating.created` y, si hay propina para el conductor
  (≤ 100 USD), crea un movimiento `TIP` (100% del conductor, sin comisión y sin tocar su saldo:
  se la entrega el pasajero en efectivo o por transferencia) y avisa por push
  (`driver.tip_received`). La app del conductor ya la muestra en Ganancias → Propinas;
  `GET /api/v1/drivers/me/tips` lista el detalle.
- **Nuevo — Panel → Propinas** (`/tips`): total, por conductor y últimas propinas, con filtro de
  fechas (`GET /api/v1/admin/tips`, payment-service vía admin-bff).
- App pasajero: la pantalla de calificación aclara que la propina es 100% del conductor y cómo se
  entrega. Las propinas anteriores a este cambio no se migraron.
- Versión de las apps: 1.2.0+3.

## 2026-12-02

### Actualización de las apps y dirección del servidor fija (2026-12-06)
- **Corrección:** un teléfono no podía ingresar («no Route matched with those values»): tenía
  guardada una dirección del servidor de pruebas con ruta de más. Las versiones de producción ahora
  ignoran y borran esa dirección oculta (`Env.serverLocked`), y la dirección guardada solo conserva
  esquema, dominio y puerto.
- **Nuevo — actualización dentro de las apps:** al abrir, pasajero y conductor consultan
  `https://ruky.kuntur.tech/descargas/version.json`; versión menor a `min` → pantalla obligatoria
  «Actualiza Ruky para continuar»; menor a `latest` → aviso «Nueva versión disponible». La descarga
  se abre en el navegador (Android no permite instalar en silencio fuera de Google Play).
  Publicar: `scripts/publish-apks.sh [--obligatoria]` (copia las APK y escribe version.json en
  `deploy/oracle/ruky-web/descargas/`; con `SERVER=root@…` las sube). Versión de las apps: 1.1.0+2.
- **Nuevo — Viajes → «Próximos viajes»:** las rutas reservadas que aún no salen aparecen arriba, por
  fecha de salida («Hoy», «Mañana», «lun 8 dic» + hora), con «Ver o cancelar»; debajo el historial.

### Apps que se quedaban «pensando» en algunos teléfonos (2026-12-06)
- **Corrección:** el certificado de la API (Let's Encrypt, cadena YE1 → ISRG Root X2 → X1) no es
  de confianza en Android 7.0 (minSdk 24), que no trae ISRG Root X1: la conexión fallaba antes de
  llegar al servidor (ninguna petición en los registros) y la app quedaba cargando. Ambas apps
  incluyen ahora las raíces públicas ISRG X1/X2 en el cliente HTTP de Dart
  (`core/network/trusted_roots.dart`, también en el GPS en segundo plano del conductor).
- **Corrección:** la app del conductor consultaba `GET /drivers/me` cada 3 s aun sin sesión (en el
  login), recibiendo 401 en bucle; el escuchador de ofertas ahora no consulta nada sin sesión.

### Pasajero — detalle del viaje sin salida
- **Corrección:** al volver del seguimiento de una ruta, el detalle del viaje no tenía botón atrás
  (se abría con `go`) ni menú inferior: solo se podía volver al mapa. Ahora `/trips/:id` está dentro
  del menú principal (pestaña Viajes) y «atrás» lleva a la lista de viajes si no hay pantalla previa.

### Comisiones de carreras en efectivo / transferencia
- **Nuevo — pago de la carrera:** el pasajero elige «Efectivo» o «Transferencia» (al conductor;
  no hay tarjeta). El conductor ve la forma de pago en el resumen de la carrera. En ambos casos el
  conductor recibe el dinero y la comisión de Ruky queda como deuda (solo modalidad COMMISSION).
- **Nuevo — Panel → Comisiones** (`/commissions`): conductores que deben, total por cobrar; en el
  detalle del conductor, tarjeta «Comisiones» con la deuda, «Registrar pago» (efectivo /
  transferencia + referencia) e historial. payment-service `/admin/commissions`,
  `commission_payments` (migración) + movimiento `COMMISSION_PAYMENT` (no es ganancia).
- **Control:** `DRIVER_MAX_COMMISSION_DEBT` (20 USD): un conductor por comisión que lo supera no
  puede conectarse ni tomar viajes (`COMMISSION_DEBT`, con la cuenta bancaria para pagar) hasta que
  se registra el pago. La app muestra «Debes $X a Ruky» en Ganancias.

### Vehículos y documentos del conductor
- **Nuevo:** Panel → Conductores → «Vehículo asignado» (asignar / cambiar / quitar). El conductor
  puede «Registrar mi vehículo» desde la app: queda `PENDING_REVIEW` (catalog `0008`) hasta que el
  panel lo activa. «Desactivar» un vehículo ahora lo pasa a Mantenimiento (antes enviaba un estado
  inexistente y fallaba).
- **Cambio:** documentos obligatorios configurables (`DRIVER_REQUIRED_DOCUMENTS`, por defecto
  licencia, cédula y matrícula; el resto opcionales). La app los marca «Obligatorio/Opcional».
- **Corrección:** «Verificación pendiente» pasa sola a Inicio cuando el KYC se aprueba.

### App del pasajero no hacía nada al pedir permisos
- **Corrección:** el manifiesto no declaraba `ACCESS_FINE_LOCATION`/`ACCESS_COARSE_LOCATION` ni
  `POST_NOTIFICATIONS`: «Permitir ubicación» lanzaba un error sin capturar y Android nunca mostraba
  el diálogo. Ahora están declarados y la pantalla de permisos explica si no se concede. Nombre de
  las apps en el teléfono: «Ruky» y «Ruky Conductor» (antes `ruky_app` / `ruky_driver`).

### Una misma persona: pasajero y conductor
- **Cambio:** el rol de la sesión lo da la app: `POST /auth/face/verify` acepta `app: PASSENGER |
  DRIVER`; la app del pasajero siempre recibe una sesión CLIENT (también un conductor) y la del
  conductor una DRIVER. `refresh_token_families.role` (auth migración `0004_session_role`) conserva
  ese rol al renovar; una sesión DRIVER de alguien que ya no es conductor se cierra.
- **Nuevo — registro de conductor con rostro:** desde la app del conductor, un número nuevo o una
  cuenta de pasajero se registra como conductor (`register: true`): mismo ID, mismo rostro, perfil
  de conductor con KYC pendiente (`user.registered` DRIVER). `face/challenge` devuelve `is_driver`.
  Un conductor nuevo escribe su nombre en «Verificación pendiente» antes de subir documentos.
- Pendiente conocido: el listado «Clientes» del panel (auth-service, rol CLIENT) no muestra a los
  conductores que también viajan como pasajeros.

### Pico y placa (Quito)
- **Nuevo:** catalog `modules/pico-placa` con parámetros editables `PICO_PLACA_ENABLED`,
  `PICO_PLACA_HOURS` (06:00-09:30,16:00-20:00) y `PICO_PLACA_DIGITS`
  (LUN:1,2;MAR:3,4;MIE:5,6;JUE:7,8;VIE:9,0); no aplica en feriados. `GET /vehicles/me/pico-placa`
  (conductor) y `GET /internal/pico-placa/check?driverId|plate&from&to` (servicios).
- **Restricción:** user-service rechaza «Conectarse» (`PICO_Y_PLACA`) y desconecta cada minuto a
  quien entra en su horario (sin cortar un viaje); booking-service rechaza tomar una ruta cuya
  salida (+90 min) cae en el horario; dispatch rechaza tomar una carrera programada en ese horario.
  Si catalog no responde no se bloquea a nadie.
- **Alerta:** banner en el Inicio del conductor (ámbar el día de la restricción, rojo mientras rige).

### Avisos de espera y avisos desde el panel
- **Nuevo — rutas:** a la hora de salida de una unidad, sus pasajeros confirmados reciben
  `trip.departure_wait` («el conductor te espera solo N min»; parámetro `ROUTE_WAIT_MINUTES`,
  defecto 5). booking-service, migración `000007_departure_notice` (una vez por viaje).
- **Nuevo — carreras:** al marcar «llegué», el push dice cuántos minutos espera el conductor
  (`PRIVATE_RIDE_WAIT_MINUTES`); el mismo tiempo rige la cancelación por no presentarse.
- **Nuevo — Panel → Avisos:** push + bandeja para un usuario, los pasajeros de una ruta (fecha y
  horario opcional), todos los pasajeros, todos los conductores o todos; historial con progreso.
  admin-bff `/api/v1/admin/announcements` resuelve destinatarios (auth-service, booking-service
  `GET /bookings/route-passengers`); notification-service `broadcasts` (migración) envía con la
  plantilla `admin.announcement`.

### Cobro al conductor: suscripción o comisión, no las dos
- **Cambio:** `driver_profiles.billing_mode` (user-service): `SUBSCRIPTION` (mensualidad, sin
  comisión) o `COMMISSION` (comisión por viaje, sin mensualidad ni bloqueo por falta de pago);
  vacío = parámetro global `DRIVER_BILLING_MODE_DEFAULT` (SUBSCRIPTION). Panel → Conductores →
  «Suscripción y acceso» → Modalidad de cobro. payment-service no cobra comisión a los de
  suscripción (`GET /internal/drivers/:id/billing-mode`; si user-service no responde, comisión).

### Pasajero — placa enmascarada y paradas en listas desplegables
- **Cambio:** la app del pasajero muestra solo el primer y el último carácter de la placa
  (`P••-•••4`) en todas las pantallas y en el enlace compartido (`core/utils/plate_mask.dart`).
- **Cambio:** reservar una ruta: «¿Dónde subes y dónde bajas?» en una sola pantalla con dos listas
  desplegables de las paradas de la ruta (las del panel); la de bajada solo ofrece paradas
  posteriores. La reserva pasa de 4 a 3 pasos.

### Tipo de sangre y contactos de emergencia (pasajero y conductor)
- **Nuevo — tipo de sangre:** `bloodType` opcional (O+, O-, A+, A-, B+, B-, AB+, AB-) en los
  perfiles de user-service (migración `20261202000000_blood_type`), editable con
  `PATCH /users/me` y `PATCH /drivers/me` (`''` lo borra); se borra al anonimizar la cuenta.
  Pasajero: «Editar perfil»; conductor: Perfil → Emergencia → Tipo de sangre
  (`shared/widgets/blood_type_picker.dart` en ambas apps).
- **Nuevo — editar contactos de emergencia:** `PATCH /api/v1/users/me/emergency-contacts/:id`
  (nombre, teléfono, parentesco, principal; el principal solo se traspasa). Pantalla nueva en ambas
  apps (`emergency_contacts_page.dart`: agregar, editar, marcar como principal, llamar, eliminar;
  hasta 5, muestra el motivo real de los errores). El conductor no tenía esta pantalla: Perfil →
  Emergencia → Contactos de emergencia (`/emergency-contacts`).
- **Panel:** tarjeta «Emergencia» (tipo de sangre + contactos con enlace para llamar) en el detalle
  de cliente y de conductor. user-service agrega `emergencyContacts` al detalle de staff (no a las
  consultas con token SERVICE); admin-bff los suma al detalle del cliente.

## 2026-11-27

### Inicio de sesión con rostro (sin SMS)
- **Cambio — adiós al código por SMS:** pasajeros y conductores inician sesión mirando a la cámara
  frontal: una foto de frente y otra girando la cabeza (prueba de vida). Motivo: no pagar proveedor
  de SMS. auth-service compara el rostro con el registrado (`POST /api/v1/auth/face/challenge|verify`)
  con un modelo libre que corre en el propio servicio (TensorFlow WASM, sin costo por uso).
- **Registro:** un número nuevo en la app del pasajero crea la cuenta con su rostro. Las cuentas que
  ya existían registran el rostro en su primer inicio de sesión. Los conductores siguen sin poder
  darse de alta desde la app.
- **Seguridad:** 5 intentos fallidos bloquean el acceso 15 minutos; el reto es de un solo uso y las
  fotos se validan en el servidor (un rostro, de frente, giro real, misma persona, modelo de vida).
  El número de teléfono ya no se verifica (riesgo aceptado): para conductores, el panel muestra la
  foto del rostro para compararla con la cédula al revisar el KYC.
- **Nuevo — Panel:** tarjeta «Rostro de acceso» en el detalle de conductores y clientes (foto, fechas,
  bloqueo) con **Restablecer rostro** (ADMIN/SUPER_ADMIN) para quien ya no es reconocido o cambió de
  teléfono.
- **Cambio — SMS apagado:** `OTP_SMS_ENABLED=false` por defecto; los endpoints de OTP responden 410
  `OTP_DISABLED` sin enviar nada (nadie puede gastar saldo de SMS llamándolos).
- Requiere instalar las APKs nuevas (las anteriores piden un código que ya no llega) y `make migrate`
  (tabla `face_templates`).

### Publicidad — videos en el banner
- **Nuevo:** un anuncio del banner (Inicio y Viajes del pasajero, Inicio del conductor) puede
  llevar un **video MP4** (≤ 15 MB). El banner muestra la imagen completa sobre un fondo difuminado
  con un botón de play; al tocarlo se abre un modal con el video (sonido, pausa, barra de progreso,
  «Más información» si el anuncio tiene enlace). `ad_video_dialog.dart` + `video_player` en ambas
  apps.
- **Panel → Publicidad:** «Subir video»; si el anuncio no tiene imagen, la miniatura se genera del
  propio video en el navegador. Etiqueta «Video» en el listado.
- **Backend:** catalog `ads.video_url` (migración `0007_ad_video`), `POST /admin/uploads` acepta
  `video/mp4` (verifica la firma `ftyp`) en `/uploads/ads/`, que Kong publica (con `Range`, que el
  reproductor necesita).
- **Producción:** desplegado y cargados los 3 videos de `promos/` (Inicio pasajero: 3 videos + 3
  imágenes; Viajes: 2 videos; Inicio conductor: 1 video + 2 imágenes).

### Pasajero — búsqueda de direcciones
- **Cambio:** la búsqueda de lugares usa **Photon** (photon.komoot.io, gratis, datos de
  OpenStreetMap, pensado para buscar mientras se escribe) en vez de Nominatim, limitada a Quito y
  ordenada por cercanía al punto de recogida; Nominatim queda de respaldo. Antes palabras a medio
  escribir o nombres de negocios no daban resultados («quicen», «hospital metrop», «mitad del mund»:
  0 en Nominatim, 2–8 en Photon). `ruky_app/lib/shared/services/geocoding_service.dart`.

### Notificaciones push (Firebase Cloud Messaging, gratis)
- **Corrección — los push nunca funcionaron:** las apps tenían un `google-services.json` de ejemplo,
  ninguna enviaba su token al servidor (la del pasajero tenía la función vacía; la del conductor ni
  lo pedía) y notification-service no tenía credenciales. Ahora: proyecto Firebase `ruky-33c0e`
  (plan gratuito, sin tarjeta) en ambas apps; `pushSyncProvider`
  (`shared/services/push_registration.dart`) registra el token al entrar con sesión
  (`POST /api/v1/notifications/me/devices`) y `unregisterPushToken` lo borra al cerrar sesión.
- **Servidor:** cuenta de servicio en `/opt/ruky/deploy/oracle/secrets/firebase-service-account.json`
  (fuera de git, montada solo lectura en notification-service), `FIREBASE_PROJECT_ID` y
  `FIREBASE_SERVICE_ACCOUNT_PATH` en `.env.prod`. Credenciales verificadas con un envío de prueba.

### Pasajero — seguía en «Buscando conductor» tras aceptar el conductor
- **Corrección:** la app del pasajero solo se enteraba de los cambios de la carrera por WebSocket; un
  evento emitido mientras el socket se reconectaba (o al cambiar de pantalla, que recrea el estado)
  no se repite, y la pantalla quedaba en «Buscando conductor» aunque la carrera ya estaba asignada,
  iniciada o terminada. Ahora, mientras la carrera está activa, `DispatchNotifier` además consulta
  `GET /dispatch/request/:id` cada 5 s; se conserva la posición en vivo del conductor que llega por
  el socket (si no llegó ninguna, se usa la del servidor).

### Enlace «Compartir viaje» — mapa vacío
- **Corrección:** la página pública enviaba `Referrer-Policy: no-referrer` y los servidores de
  mosaicos de OpenStreetMap bloquean las peticiones sin `Referer` (devuelven «Access blocked»): el
  mapa salía vacío. Ahora `strict-origin` (solo el dominio; nunca la ruta con el token).
  Desplegado en producción (location-service).
- **Corrección:** el enlace de una ruta compartida no llevaba las paradas: ahora envía las
  coordenadas de subida y bajada (`/routes/:id/stops`), que se ven en el mapa aunque el conductor
  aún no tenga posición.

### Conductor — el GPS nunca llegaba al servidor (carreras privadas sin conductor)
- **Corrección:** al pulsar CONECTAR la app arrancaba el servicio de GPS en segundo plano y le
  enviaba el conductor en el mismo instante; en celulares reales ese mensaje llega antes de que el
  servicio escuche, se perdía y el servicio quedaba sin conductor: nunca enviaba
  `POST /locations/ping` (0 pings en producción). El conductor figuraba «en línea» pero no entraba
  al índice de ubicación, y la búsqueda de dispatch respondía «no candidates found» hasta cancelar
  la carrera. Ahora la configuración se guarda en el teléfono antes de arrancar y el servicio la lee
  al iniciar (y en cada ciclo mientras falte); al reabrir la app se reenvía también a un servicio
  que ya estaba corriendo (`ruky_driver/lib/shared/services/background_gps_service.dart`).

### Producción — bases vacías tras el despliegue
- **Corrección — historial de rutas compartidas, «Mis viajes» del conductor, reservas y soporte daban
  error interno (500):** en el servidor nuevo `booking_db` y `rating_db` no tenían tablas, y
  `matching_db`/`pricing_db` estaban incompletas. Causas: el script de migraciones necesitaba `npx` en el
  host (no hay Node en el servidor), las migraciones `000001` de booking/matching/pricing solo alteran el
  esquema base (`database/<svc>/001_initial_schema.sql`) que nunca se cargó, y rating-service no podía
  migrar al arrancar (`node_modules` de root en una imagen que corre como `node`; el `|| true` lo
  ocultaba). Se cargaron los esquemas y migraciones (respaldo previo en `/root/db-backup-*`), y se
  corrigieron `scripts/run-migrations.sh` y `rating-service/deployments/Dockerfile` para los próximos
  despliegues.
- **Corrección — APKs:** la primera compilación con la URL de producción omitió
  `PRIVATE_RIDE_ENABLED=true` (y `FLAVOR=prod` en el pasajero) y ocultaba las carreras privadas; se
  regeneraron con los parámetros documentados en `CLAUDE.md`.

## 2026-11-24

### Rutas compartidas — pagar primero para reservar (pedido de QA)
- **Cambio — sin efectivo en rutas compartidas:** el puesto se paga al reservar con transferencia,
  tarjeta o saldo a favor. El paso 4 ya no ofrece efectivo y explica por qué; booking-service rechaza
  `paymentMethodId` de efectivo con `CASH_NOT_ALLOWED` (400), también desde APKs anteriores. El
  efectivo sigue disponible para carreras privadas (`privateRidesOnly: true` en `GET /payments/methods`).

### Referir a un amigo
- **Nuevo — botón «Invita» en el Inicio del pasajero** (y «Referir a un amigo» en Perfil): código
  propio de 6 caracteres, copiar, compartir invitación (WhatsApp, SMS…) y estadísticas.
- El amigo nuevo ingresa el código antes de su primer viaje; al **completar su primer viaje** (ruta o
  carrera privada) **ambos reciben saldo a favor** (push «Tienes $X de saldo a favor»). Montos en
  Configuración → Parámetros: `REFERRAL_REWARD_REFERRER` y `REFERRAL_REWARD_REFERRED` (1.00 por
  defecto; 0 = sin premio). No se puede usar el propio código, ni dos códigos, ni con viajes ya hechos.
- Panel → Promociones: sección «Referir a un amigo» con totales y el listado de referidos.

## 2026-11-23

### Conductor — ganancias y retiros
- **Corrección — «total ganado» restaba el efectivo cobrado** (podía salir negativo): el efectivo que
  el conductor ya tiene no es una pérdida; se recalcularon los totales guardados.
- **Nuevo — tarjeta «Tu saldo»:** ganado en el período, efectivo que ya cobró, comisión de Ruky, por
  liberar (24 h) y disponible para retirar, o «Le debes a Ruky» con la explicación (viajes en efectivo).
- **Corrección — solicitar retiro no mostraba ningún mensaje** (el proveedor se descartaba al cerrar
  el diálogo): ahora muestra el resultado siempre; si el saldo no alcanza el mínimo, explica por qué
  antes de pedir el monto. Sección renombrada a «Historial de retiros».
- Panel → Soporte: etiqueta **Conductor / Pasajero** junto al nombre.

### Chat
- **Nuevo — chat conductor ↔ pasajero** por viaje (carrera privada o reserva de ruta): botón de chat
  junto a Compartir/SOS en el seguimiento (pasajero), en la carrera y en la tarjeta de cada pasajero
  de la ruta (conductor). Mensajes rápidos («Ya llegué», «¿Dónde estás?»…), «Leído», push al otro.
  Solo el pasajero y el conductor asignado pueden leerlo (se verifica con su propio token contra
  despacho/reservas); se puede escribir mientras el viaje está activo.
- **Nuevo — «Hablar con Ruky»** (Perfil del conductor, también con la app bloqueada): conversaciones
  con la administración sobre los tickets de soporte que el panel atiende en **Soporte**.
- notification-service: tabla `chat_messages`, `GET|POST /api/v1/chat/{ride|booking}/:id/messages`,
  plantilla `chat.message`; Kong enruta `/api/v1/chat`.

### Pasajero — Inicio más compacto
- Encabezado en una sola línea con búsqueda delgada y tarjeta «Carrera privada» de una fila
  (Ahora / Programar): se ven el doble de rutas.

### Publicidad
- **Nuevo — panel → Publicidad:** anuncios con imagen (1200 × 400), anunciante, enlace opcional
  (web, WhatsApp `https://wa.me/…` o `tel:`), ubicación (*Pasajero · Inicio*, *Pasajero · Viajes*,
  *Conductor · Inicio*), prioridad, fechas, activar/pausar y métricas de vistas, clics y % de clics
  para cobrar al anunciante.
- Apps: banner rotativo (cada 6 s) con etiqueta «Publicidad»; en el pasajero va dentro de la lista de
  rutas (se desplaza con ella, no tapa las rutas); en el conductor, en Inicio.
- catalog-service: tabla `ads` (migración 0006), `GET /api/v1/ads?placement=`,
  `POST /api/v1/ads/:id/impression|click`, `/api/v1/admin/ads`; Kong enruta `/api/v1/ads`.
- **Datos de ejemplo:** `scripts/seed-demo-ads.sh` (incluido en `make seed` y en el despliegue): 3
  anuncios de pasajero y 2 de conductor de negocios ficticios.

### Promociones (fidelidad)
- **Nuevo — panel → Promociones:** crear, editar, pausar; meta (N rutas), conteo total o por mes, se
  repite o una vez, premio, vigencia, fecha de fin y cuántos premios se otorgaron.
  - Pasajero: **ruta gratis** (cada N rutas completadas → saldo por el valor de la última ruta o un
    monto fijo) y **carrera privada gratis hasta $X** (cupón que se descuenta solo al terminar la
    carrera: el conductor ve «Cobra al pasajero $Y» y Ruky le paga la diferencia).
  - Conductor: **días de suscripción gratis** (la app queda habilitada aunque el mes no esté pagado)
    y **comisión reducida** (p. ej. 10 % por 7 días).
- Apps: progreso en «Mi saldo» (pasajero) y tarjeta «Promociones» en Inicio (conductor); push
  «¡Ganaste un premio!».
- payment-service: tablas `promotions`, `promotion_progress`, `promotion_rewards`,
  `driver_commission_overrides`, `ride_vouchers`; `GET /payments/promotions/me`,
  `POST /payments/ride-vouchers/redeem` (SERVICE), `/admin/promotions`. user-service:
  `subscription_bonus_until` + `POST /internal/drivers/:id/subscription-bonus` (`x-internal-api-key`).
  dispatch-service: `promo_discount` (migración 000005), `amount_to_collect` en el detalle.

### Saldo a favor (monedero) y cancelación con crédito
- **Nuevo — «Mi saldo»** (Perfil): saldo, vencimientos, movimientos y reglas. Notificaciones push al
  acreditar, al perder el valor por cancelación tardía y al vencer el saldo.
- **Regla de cancelación del pasajero** (parámetros `CANCEL_CREDIT_MIN_HOURS` = 3 y
  `WALLET_CREDIT_VALID_DAYS` = 30, editables en el panel): si cancela una reserva **pagada** (tarjeta,
  transferencia verificada o saldo) con al menos 3 h de anticipación, el valor queda como saldo por
  30 días; con menos tiempo se pierde (sin reembolso a tarjeta). En efectivo no hay cobro. Si Ruky
  cancela el viaje, todo el valor vuelve como saldo (tarjeta: reembolso como antes). Transferencia aún
  sin verificar: el saldo se acredita cuando el admin la aprueba.
- **Nuevo — pagar con saldo:** forma de pago «Saldo a favor» en el paso 4 (debe cubrir el total; si
  no alcanza aparece deshabilitada). El aviso al cancelar dice si el valor quedará como saldo o se pierde.
- payment-service: tabla `wallet_entries` (libro con `remaining` FIFO por vencimiento, barrido cada
  10 min), `GET /payments/wallet/me`, método fijo `5a1d0000-0000-4000-8000-000000000000`, eventos
  `wallet.credited|credit_forfeited|expired`. booking-service: `booking.cancelled` lleva
  `cancelledByRole` y `departureAt`.

### Compartir viaje (seguridad)
- **Nuevo — botón «Compartir viaje»** (icono de ubicación junto a SOS) en el seguimiento de rutas y de
  carreras privadas: crea un enlace público y abre el menú de compartir (WhatsApp, SMS…). La página
  (sin instalar nada) muestra mapa OpenStreetMap con el vehículo en vivo (cada 5 s), recogida, destino,
  conductor, vehículo y placa; deja de mostrar la ubicación al terminar o cancelarse el viaje (24 h máx.).
- location-service: `POST /api/v1/locations/shares` (verifica con el token del pasajero que el viaje
  es suyo), `DELETE …/shares/:token`, públicos `GET …/shares/:token` y `…/shares/:token/view`; enlaces en
  Redis `trip_share:{token}`. booking-service: `GET /bookings/:id/share-status` solo SERVICE.

### Panel — mapas sin token
- **Corrección — los mapas pedían token de Mapbox:** Dashboard, Zonas Surge y editor de rutas usan
  **MapLibre GL + OpenStreetMap**; el trazado de rutas usa OSRM (sin token). Se quitó `mapbox-gl`.

### Pago por transferencia bancaria (reservas de rutas)
- **Nuevo — método «Transferencia bancaria»** en el paso 4 de la reserva: muestra la cuenta (parámetro
  `BANK_TRANSFER_ACCOUNT`, panel → Configuración, con botón copiar), campo «Número de transferencia» y
  subida del comprobante (foto con cámara/galería o PDF, ≤ 5 MB). Se exige al menos uno de los dos.
- **Reserva confirmada al instante**; el pago queda «Por verificar» (`PENDING_VERIFICATION`). En
  **Pagos** del panel: filtro «Transferencias por verificar», detalle con número y comprobante
  (imagen o PDF por enlace firmado de 15 min) y botones **Aprobar** / **Rechazar** (con motivo).
  Rechazar cancela la reserva (`PAYMENT_REJECTED`), libera el asiento y envía push al pasajero
  (`booking.cancelled_payment_rejected`). Una transferencia aprobada de una reserva cancelada queda
  marcada «devolver por transferencia» (reembolso manual).
- payment-service: `POST /payments/transfer-receipts` (multipart), id fijo
  `7a540000-0000-4000-8000-000000000000`, volumen `payment_uploads`, `POST /admin/payments/:id/verify|reject`,
  evento `payment.transfer_rejected`. booking-service: `transferReference`/`transferReceiptId` en
  `POST /bookings` (`TRANSFER_PROOF_REQUIRED`). Solo rutas compartidas: en carreras privadas se trata
  como efectivo.

### Carrera privada — pantalla de origen y destino
- **Cambio — tarjeta «¿A dónde vamos?»** con RECOGIDA / DESTINO etiquetados, línea de recorrido,
  botón para intercambiar y aviso «verás el precio antes de confirmar».
- **Cambio — buscador por tipo de punto:** «¿Dónde te recogemos?» (con *Usar mi ubicación actual*) o
  «¿A dónde vas?», *Elegir en el mapa* con título propio, **lugares recientes** y ayudas de búsqueda.
- **Corrección — «Origen fuera de zona» se veía como error genérico (500):** dispatch ahora devuelve
  400 con el motivo (fuera de la zona de Quito y valles) en la cotización y al cambiar destino.

### Panel
- **Corrección — Pagos se rompía** con pagos sin reserva (carreras privadas): columna «Reserva / carrera».
- Parámetros largos se editan en un cuadro de varias líneas.
- **Proxy** del panel para los comprobantes (`/api/v1/payments/transfer-receipts`).

---

## 2026-11-22

### Pruebas con usuarios reales (sin servidor)
- **Nuevo — túnel de Cloudflare** (`deploy/tunnel/docker-compose.tunnel.yml`): publica Kong con HTTPS
  en `https://<aleatorio>.trycloudflare.com` desde la PC donde corre Docker. Gratis, sin cuenta ni
  tarjeta (Oracle y los demás proveedores con capacidad suficiente piden tarjeta). La PC debe estar
  encendida; la dirección cambia si el contenedor se reinicia (`bash scripts/tunnel-url.sh`).
- **Nuevo — servidor configurable en las apps:** pulsación larga sobre el logo de la pantalla de
  ingreso → «Servidor» (guardar / restablecer). Se guarda en el teléfono y vale para todas las
  peticiones, la renovación del token, los WebSocket y el GPS en segundo plano del conductor.
- **Cambio — secretos propios:** `.env` local (fuera de git) con `JWT_ACCESS_SECRET`,
  `JWT_REFRESH_SECRET` e `INTERNAL_API_KEY` aleatorios; las sesiones anteriores se invalidaron.
- **Corrección — WebSocket del pasajero con `API_BASE_URL`:** `wsBaseUrl` ahora sale de la misma
  dirección de la API (antes apuntaba fijo a `wss://api.ruky.app` en builds `prod`).
- APKs release en `apks/` (`ruky-pasajero.apk`, `ruky-conductor.apk`).

---

## 2026-11-19

### Despliegue (servidor de pruebas)
- **Nuevo — `deploy/oracle/`** para Oracle Cloud Always Free (ARM 2 OCPU / 12 GB): capa
  `docker-compose.prod.yml` (solo Caddy publica 80/443, PostGIS multi-arquitectura, Kong con 1 worker
  y sin API de admin, panel compilado, reinicio automático), `Caddyfile` (HTTPS automático para API y
  panel), `setup-server.sh` (Docker, swap, firewall, secretos aleatorios, dominios sslip.io,
  migraciones y seeds dentro de los contenedores) y `.env.prod.example`.
- **Cambio — secretos JWT parametrizados** en `docker-compose.yml` (`JWT_ACCESS_SECRET`,
  `JWT_REFRESH_SECRET`; en local siguen los valores de desarrollo por defecto).
- **Nuevo — `API_BASE_URL`** en la app del pasajero (la del conductor ya lo tenía) para compilar
  APKs contra el servidor.

### Carreras privadas (taxi) — conductor
- **Nuevo — ofertas sin depender del push.** Las ofertas de carreras inmediatas solo llegaban por
  notificación push (Firebase de prueba → nunca llegaban). Ahora la app del conductor consulta
  `GET /api/v1/dispatch/offers/me` cada 3 s en cualquier pantalla y abre sola la oferta
  (aceptar / rechazar, cuenta regresiva).
- **Nuevo — carreras programadas para tomar.** Pantalla **Carreras privadas** (tarjeta en Inicio):
  pestañas *Disponibles* (botón **Tomar carrera**) y *Tomadas* (botón **Liberar**), la carrera en
  curso y las solicitudes vigentes. Endpoints `GET /dispatch/scheduled/available|me`,
  `POST|DELETE /dispatch/scheduled/:id/reserve`, `GET /dispatch/trips/active`.
  Tabla `dispatch_scheduled_reservations` (migración dispatch 000004).
  Reglas: se toman/liberan hasta 15 min antes; sin dos tomadas a ±90 min; requiere cuenta
  habilitada (suscripción/bloqueo). A la hora, la carrera se **asigna directo** a quien la tomó;
  si está ocupado o bloqueado, búsqueda normal. Push al pasajero al tomarla o liberarla.
- **Cambio — ofertas más visibles.** La oferta dura **30 s** (antes 20). Si el conductor la deja
  vencer sin responder **se le vuelve a ofrecer** (solo *Rechazar* o retirarse lo excluyen); al
  vencer la app ya no envía un rechazo. Una oferta pendiente reaparece si se cerró su pantalla y
  se lista en *Carreras privadas* y en la tarjeta de Inicio («¡Te solicitan una carrera ahora!»).
- **Cambio — listas que se actualizan solas** (programadas, tomadas, carrera en curso: cada 20 s).
- **Corrección — CONECTAR daba error 500.** La app envía `POST /drivers/me/online` sin cuerpo con
  `Content-Type: application/json` y los servicios NestJS lo rechazaban. Todos aceptan ahora cuerpo
  JSON vacío (`bodyParser: false` + parser propio; JSON mal formado → 400).
- **Corrección — desconexión silenciosa al minuto.** Al reabrir la app el GPS en segundo plano no
  se reiniciaba (servidor «en línea», sin pings → `NO_LOCATION_PINGS`). Ahora se reinicia solo y,
  sin posición nueva, envía la última conocida.
- **Corrección — mensajes de error genéricos.** El interceptor de Dio descartaba el `detail`
  RFC 7807; ahora cada pantalla muestra el motivo real (p. ej. «Puedes iniciar el viaje desde las
  17:45 (15 min antes de la salida)»).
- **Cambio — nombres de pasajeros en la pantalla del viaje.** La ejecución de la ruta muestra
  nombre real (nombre + inicial del apellido), foto y asiento de cada pasajero
  (booking-service consulta user-service con token SERVICE). En «Rutas» solo la cantidad.

### Carreras privadas (taxi) — pasajero
- **Cambio — la carrera inmediata siempre se registra.** Sin conductores cerca la cotización ya no
  responde 503: informa `drivers_nearby` y la carrera sigue buscando durante la **ventana de
  búsqueda** con radio creciente (5 km los primeros 20 s, 10 km hasta el minuto, luego 15 km). Si
  nadie acepta se cancela sola, sin costo, con push «ningún conductor la aceptó a tiempo».
- **Nuevo — ventana de búsqueda configurable desde el panel:** parámetro
  `DISPATCH_SEARCH_WINDOW_MINUTES` (Configuración → Parámetros, SUPER_ADMIN, 1–30, por defecto 5).
- **Nuevo — historial de carreras.** Viajes tiene pestañas *Rutas compartidas* y *Carreras (taxi)*:
  en curso/programadas + historial (completadas, canceladas, sin conductor) con fecha, origen →
  destino, distancia y monto; al tocar se abre el detalle (calificar si está completada).
- **Nuevo — carreras privadas visibles en Inicio y Viajes** (antes solo la lista de rutas). En Inicio van en una **fila compacta deslizable** (~90 px, «Ver todas» abre Viajes → Carreras) para no tapar las rutas disponibles.
  La pantalla de seguimiento se reengancha a la carrera al abrirse.
- **Corrección — no se veía la segunda carrera programada:** las listas se recargan al pedir una
  carrera y cada 20 s.
- **Corrección — hora de la carrera programada en UTC** (16:45 en vez de 11:45) y texto sin fondo.
- **Corrección — no se podía salir del seguimiento de la ruta compartida** (se abría con `go` sin
  pantalla anterior). Atrás lleva al detalle del viaje; el detalle tiene «Ver dónde está el conductor».
- **Corrección — calificar una carrera privada daba «Booking not found».** rating-service busca
  también en dispatch (`GET /dispatch/request/:id` con el token del usuario).

### Rutas compartidas
- **Nuevo — viajes no iniciados se cancelan solos.** Una unidad que el conductor no inicia 60 min
  después de la salida (`TRIP_START_GRACE_MINUTES`) se cancela (`TRIP_NOT_STARTED`) con reembolso
  total y push a pasajeros y conductor. Ya no quedan reservas activas de días pasados.

### Backend / infraestructura
- **Cambio — Kong:** ruta `dispatch-driver-poll` (`/dispatch/offers/me`, `/dispatch/trips/active`)
  con límite 120/min **por token** (`limit_by: header`), para no agotar el límite por IP.
- **Cambio — cotización privada sin filtro de categoría** (como la búsqueda): cualquier conductor
  en línea puede hacer una carrera privada.
- **Nuevo — búsquedas que sobreviven reinicios:** al arrancar, dispatch retoma o vence las carreras
  que quedaron en `SEARCHING`.
- **Corrección — editar parámetros del sistema en el panel fallaba** (el panel usa `PATCH`, catalog
  solo aceptaba `PUT`); el seed ya no sobrescribe valores editados.
- **Nuevo — plantillas de notificación:** `trip.cancelled_not_started`, `trip.not_started_driver`,
  `dispatch.scheduled_reserved`, `dispatch.scheduled_released`.
- **Variables nuevas:** dispatch `USER_SERVICE_URL`, `CATALOG_SERVICE_URL`; rating
  `DISPATCH_SERVICE_URL`; booking `TRIP_START_GRACE_MINUTES`.

### Entorno de pruebas
- Segundo emulador **Ruky_Pasajero** (`emulator-5556`) para correr pasajero y conductor a la vez;
  teclado del PC habilitado (`hw.keyboard = yes`). Los emuladores solo reportan GPS cuando reciben
  `adb emu geo fix` (enviarlo periódicamente).

---

## 2026-11-18

### Rutas compartidas
- **Nuevo — selección de asientos y unidad:** tabla `booking_seats`, mapa de asientos con dibujo del
  auto (5 asientos) o van (7 asientos), tarjeta de la unidad (foto, placa, conductor).
- **Nuevo — rutas MM-01 / MM-02** (Naciones Unidas ↔ Mitad del Mundo) y unidades de prueba con fotos.
- **Cambio — tarifa plana por asiento** en rutas (`price_per_seat`); fórmula solo si la ruta no tiene
  precio por asiento.
- **Nuevo — postulación de conductores a horarios** (pestaña *Rutas* del conductor), bolsa de espera
  sin unidad, mínimo de pasajeros (3) revisado 3 h antes con decisión del conductor, toma tardía
  bajo responsabilidad, aviso a conductores cuando hay pasajeros esperando.
- **Cambio — reservar en un carro con cupo a cualquier hora** mientras no haya pasado la parada.

### Conductores
- **Nuevo — suscripción mensual y bloqueo** (falta de pago / administrativo con mensaje editable);
  app bloqueada = no puede hacer nada salvo Perfil.

### Carreras privadas
- **Nuevo — carrera programada** (30 min – 7 días) y carrera inmediata desde Inicio del pasajero.

### Apps y plataforma
- Diseño más colorido, mapas libres (OpenStreetMap), geocodificación Nominatim, sesión con
  renovación única de token, hora de Quito independiente del teléfono, Kong con TTL DNS corto.

---

## 2026-11-17

- **Integración end-to-end** de las 3 apps contra el backend en Docker: user-service nuevo, saga de
  pago de reservas, ciclo del conductor en dispatch, notificaciones con sobre de eventos real,
  admin-bff como puerta única de `/api/v1/admin/*`, tickets de soporte, contratos OpenAPI.
