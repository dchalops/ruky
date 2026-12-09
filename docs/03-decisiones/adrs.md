# Sección 4 — Architecture Decision Records (ADRs)

---

## ADR-001: Microservicios vs monolito modular

**Estado:** Aceptado

**Contexto:**
Ruky necesita soportar dos modos de servicio distintos (rutas compartidas y taxi on-demand) con requisitos de latencia muy diferentes. El servicio de localización requiere procesar cientos de actualizaciones GPS por segundo, mientras que el CRUD de usuarios tiene patrones de tráfico completamente distintos. El equipo de desarrollo se organizará en squads por dominio. Se proyecta escalar independientemente el dispatch y location en hora pico sin afectar servicios de menor carga como ratings o notificaciones.

**Decisión:**
Arquitectura de microservicios con 12 servicios + 1 API Gateway, cada uno con su propia base de datos (database-per-service). Comunicación síncrona vía REST para queries y comandos con respuesta inmediata; comunicación asíncrona vía RabbitMQ para eventos entre servicios.

**Consecuencias positivas:**
- Escala independiente: location-service y dispatch-service pueden escalar a 8 réplicas en hora pico sin mover pricing-service.
- Despliegue independiente: un fix en payment-service no requiere redesplegar booking-service.
- Aislamiento de fallos: si rating-service cae, el flujo crítico de reserva no se afecta.
- Libertad de lenguaje: servicios críticos en Go (baja latencia), CRUD en NestJS (velocidad de desarrollo).
- Cada squad es dueño de su servicio end-to-end.

**Consecuencias negativas / trade-offs:**
- Complejidad operativa: 12 servicios requieren CI/CD robusto, observabilidad distribuida (traces), y orquestación con Kubernetes.
- Consistencia eventual: las transacciones distribuidas requieren patrones como Saga y Outbox.
- Overhead de red: latencia adicional por comunicación HTTP entre servicios (~1-5ms por hop).
- Curva de aprendizaje: el equipo debe dominar Docker, K8s, mensajería asíncrona, y debugging distribuido.

**Alternativas consideradas:**
1. **Monolito modular (NestJS):** Un solo proceso con módulos separados por dominio. Descartado porque no permite escalar location-service independientemente y obliga a usar un solo lenguaje, sacrificando el rendimiento de Go para servicios críticos de latencia.
2. **Monolito primero, migrar después:** Construir un monolito y extraer microservicios cuando sea necesario. Descartado porque la separación de datos geoespaciales (PostGIS) y time-series (TimescaleDB) desde el inicio es crítica, y migrar datos entre esquemas de BD después es costoso y riesgoso.
3. **Serverless (AWS Lambda/Cloud Functions):** Funciones individuales por endpoint. Descartado porque las conexiones WebSocket persistentes del location-service son incompatibles con el modelo efímero de serverless, y el cold start de Lambda (+500ms) es inaceptable para dispatch real-time.

---

## ADR-002: Go para servicios críticos + NestJS para CRUD

**Estado:** Aceptado

**Contexto:**
El sistema tiene dos perfiles de servicio claramente diferenciados: (1) servicios de alta concurrencia y baja latencia (booking, matching, pricing, location, dispatch) que procesan GPS en tiempo real, calculan tarifas bajo presión, y coordinan dispatch con timeouts de 15 segundos; (2) servicios CRUD estándar (auth, user, catalog, payment, rating, notification, admin-bff) donde la velocidad de desarrollo y la riqueza del ecosistema son más valiosas que los nanosegundos de latencia.

**Decisión:**
Servicios de path crítico en Go 1.22+ con Fiber v2, pgx/v5, y go-redis/v9. Servicios CRUD en NestJS 10+ con TypeScript estricto, Prisma 5+, class-validator, y Bull para colas.

**Consecuencias positivas:**
- Go: goroutines manejan miles de conexiones WebSocket concurrentes en location-service con mínimo overhead de memoria (~4KB por goroutine vs ~1MB por thread en Node.js).
- Go: tiempos de respuesta p99 < 5ms para pricing/calculate, crítico para la UX del flujo de reserva.
- NestJS: desarrollo 2-3x más rápido para CRUDs gracias a decoradores, DI, pipes de validación, y generación automática de Swagger.
- NestJS: Prisma genera tipos TypeScript del schema de BD, eliminando errores de runtime en queries.
- Equipo puede especializarse: backend Go para performance, backend NestJS para features de negocio.

**Consecuencias negativas / trade-offs:**
- Dos stacks de backend requieren dos pipelines de CI/CD, dos conjuntos de librerías, y expertise en ambos lenguajes.
- Go carece del ecosistema de decoradores y DI de NestJS; la validación y serialización es más manual.
- Debugging cruzado entre servicios Go y NestJS requiere trazas distribuidas (Tempo) y correlación de logs por trace_id.

**Alternativas consideradas:**
1. **Todo NestJS:** Simplifica el stack a un solo lenguaje. Descartado porque Node.js (single-threaded event loop) no es óptimo para mantener miles de WebSocket concurrentes ni para cómputos CPU-bound como scoring de dispatch. El p99 de Node.js bajo carga para cálculos es 10-50x mayor que Go.
2. **Todo Go:** Máximo rendimiento uniforme. Descartado porque Go requiere significativamente más código boilerplate para CRUDs (validación, serialización, ORM, documentación), triplicando el tiempo de desarrollo de servicios donde la latencia no es el bottleneck.
3. **Rust para servicios críticos:** Rendimiento superior a Go. Descartado por la curva de aprendizaje del borrow checker, ecosistema web menos maduro que Go para backends HTTP/WebSocket, y dificultad de contratación en el mercado de Quito.

---

## ADR-003: Flutter vs React Native para móvil

**Estado:** Aceptado

**Contexto:**
Ruky necesita tres aplicaciones móviles: App Cliente (Android + iOS) y App Conductor (Android + iOS), más un Panel Admin web. Las apps móviles requieren renderizado de mapas fluido (60fps), actualizaciones de ubicación en background, push notifications, y una UX nativa. El panel admin es exclusivamente web. Se busca compartir la máxima cantidad de código entre plataformas sin sacrificar rendimiento.

**Decisión:**
Flutter 3.24+ / Dart 3.5+ para las dos aplicaciones móviles (App Cliente y App Conductor). React 18 + TypeScript + Vite para el panel admin web.

**Consecuencias positivas:**
- Un solo codebase Dart para Android e iOS por cada app, con rendering directo a Skia/Impeller (no bridge como React Native).
- Mapbox Maps Flutter SDK oficial: rendering nativo de mapas vectoriales, capas de rutas, y marcadores con rendimiento de 60fps.
- Hot reload acelera iteración de UI en 80%+ vs compilación nativa.
- Dart sound null safety elimina errores de null reference en compilación.
- Flutter para móvil y React para admin web es una separación natural: cada framework brilla en su plataforma target.

**Consecuencias negativas / trade-offs:**
- Flutter requiere aprender Dart, un lenguaje con menor comunidad que JavaScript/TypeScript.
- El ecosistema de paquetes Flutter es menor que el de React Native (aunque cubre todos los casos de Ruky).
- No se comparte código entre el frontend móvil (Dart) y el admin web (TypeScript), pero la lógica de negocio está en el backend.
- El tamaño del APK de Flutter (~15MB base) es mayor que una app nativa (~5MB), aunque aceptable para el caso de uso.

**Alternativas consideradas:**
1. **React Native:** Comparte lenguaje (TypeScript) con el admin web y el backend NestJS. Descartado porque el bridge JavaScript-Nativo introduce latencia en animaciones de mapas, el rendimiento de listas largas (historial de viajes) es inferior al de Flutter, y la integración con Mapbox en RN requiere wrappers de terceros menos estables que el SDK oficial de Flutter.
2. **Nativo (Kotlin + Swift):** Máximo rendimiento y acceso a APIs de plataforma. Descartado porque duplica el esfuerzo de desarrollo (dos codebases por app = 4 codebases móviles en total), cuadruplica el costo de mantenimiento, y el equipo necesitaría especialistas en ambas plataformas.
3. **Flutter para todo (incluyendo admin web):** Un solo framework para móvil y web. Descartado porque Flutter Web no tiene el ecosistema de componentes UI que shadcn/ui + TailwindCSS ofrecen para dashboards complejos, las tablas de datos, gráficos (Recharts), y formularios complejos (React Hook Form + Zod) son significativamente más maduros en React.

---

## ADR-004: PostgreSQL+PostGIS vs MongoDB para datos geoespaciales

**Estado:** Aceptado

**Contexto:**
El sistema necesita almacenar y consultar datos geoespaciales: rutas como polylines, paradas como puntos, áreas de servicio como polígonos, y posiciones de conductores para queries de proximidad. Las operaciones incluyen: distancia punto-a-línea (parada a ruta), conductores dentro de radio (GEORADIUS), intersección de áreas, y cálculo de ETAs basados en datos históricos. Además, el sistema necesita transacciones ACID para la reserva de asientos y consistencia fuerte para pagos.

**Decisión:**
PostgreSQL 16 con extensión PostGIS para todos los servicios que manejan datos geoespaciales (catalog-service, booking-service). TimescaleDB (extensión de PostgreSQL) para location-service (datos de series de tiempo GPS). Redis 7 con comandos GEO para el geo-índice en tiempo real de conductores activos.

**Consecuencias positivas:**
- PostGIS es el estándar de la industria para GIS con 20+ años de madurez, soporte de índices GIST para queries espaciales en O(log n).
- PostgreSQL proporciona transacciones ACID nativas, críticas para la asignación de asientos y el procesamiento de pagos.
- TimescaleDB se integra naturalmente como extensión de PostgreSQL, reutilizando el mismo driver (pgx) y operaciones, con compresión automática y particionamiento por tiempo.
- Redis GEO (GEOADD/GEORADIUS) ofrece queries de proximidad en O(N+log(M)) con latencia < 1ms, ideal para el hot path de dispatch.
- Un solo ecosistema de base de datos (PostgreSQL) simplifica operaciones, backups, y monitoreo.

**Consecuencias negativas / trade-offs:**
- PostGIS requiere conocimiento de SQL espacial (ST_Distance, ST_Within, ST_Intersects), con curva de aprendizaje para el equipo.
- PostgreSQL no escala horizontalmente de forma nativa como MongoDB (sharding). Para el volumen proyectado de Quito esto no es un problema, pero podría requerir Citus o particionamiento manual a escala continental.
- Redis GEO requiere mantener el geo-índice sincronizado con las actualizaciones de posición, creando un estado duplicado que debe manejarse con TTLs.

**Alternativas consideradas:**
1. **MongoDB con $geoNear:** Esquema flexible y sharding nativo. Descartado porque MongoDB sacrifica transacciones ACID multi-documento (necesarias para asignación de asientos), carece del rigor de PostGIS para cálculos geodésicos precisos (usa geometría plana por defecto), y el operador $geoNear tiene limitaciones con queries complejas que combinan filtros espaciales con temporales.
2. **MongoDB para geo + PostgreSQL para transaccional:** Cada servicio elige su BD óptima. Descartado porque introduce dos tecnologías de base de datos con patrones operacionales distintos (backup, monitoreo, upgrade), y los datos geoespaciales están inherentemente ligados a datos transaccionales (una reserva incluye coordenadas de recogida que participan en la transacción ACID).
3. **Elasticsearch para queries geoespaciales:** Potente para búsquedas full-text + geo combinadas. Descartado porque no es una base de datos primaria (no garantiza durabilidad), requiere sincronización desde una fuente de verdad, y agrega complejidad operativa (cluster, shards, rebalanceo) desproporcionada para el volumen de Quito.

---

## ADR-005: REST vs gRPC para comunicación interna

**Estado:** Aceptado

**Contexto:**
Los 12 microservicios necesitan comunicarse entre sí. Las llamadas síncronas incluyen: booking → pricing (cálculo de tarifa), booking → matching (asignación de asiento), dispatch → location (conductores cercanos), y admin-bff → múltiples servicios (agregación de datos). Se evalúa el protocolo de comunicación interna considerando rendimiento, facilidad de desarrollo, debugging, y compatibilidad con el API Gateway.

**Decisión:**
REST/HTTP con JSON para toda la comunicación, tanto pública (cliente → gateway → servicio) como interna (servicio → servicio). Los servicios internos se comunican directamente vía HTTP dentro del cluster K8s usando DNS de servicio (e.g., `http://pricing-service:3006/api/v1/pricing/calculate`).

**Consecuencias positivas:**
- Uniformidad: un solo protocolo para comunicación externa e interna simplifica debugging, logging, y testing.
- Kong puede enrutar tanto tráfico público como interno sin necesidad de un proxy gRPC adicional.
- JSON es legible para humanos, facilitando debugging con curl, Postman, y logs.
- Todos los frameworks del stack (Fiber en Go, NestJS) tienen soporte nativo excepcional para REST.
- Los errores RFC 7807 funcionan nativamente sobre HTTP.
- OpenAPI/Swagger como contrato de API, generado automáticamente por NestJS y documentado manualmente para Go.

**Consecuencias negativas / trade-offs:**
- JSON serialization es 5-10x más lenta que Protocol Buffers (gRPC). Para el volumen de Quito (~100-1000 viajes/día) el impacto es negligible, pero podría importar a escala masiva.
- Sin contrato tipado compilado: los cambios en el schema de respuesta de un servicio pueden romper consumidores sin detección en compile-time.
- HTTP/1.1 text-based tiene mayor overhead por request que HTTP/2 binary de gRPC (~50-200 bytes extra por request).

**Alternativas consideradas:**
1. **gRPC para comunicación interna, REST para externa:** Máximo rendimiento interno con Protocol Buffers + HTTP/2 streaming. Descartado porque duplica la superficie de API (proto files + OpenAPI), complica el debugging (payloads binarios no legibles), requiere proxy gRPC en Kong (plugin adicional), y el beneficio de rendimiento es irrelevante para el volumen proyectado de Quito (<1000 viajes/día).
2. **GraphQL para el BFF, REST para servicios:** Admin-bff expone GraphQL para queries flexibles del panel admin. Descartado porque agrega complejidad de schema management, el panel admin tiene queries predecibles (no necesita flexibilidad de GraphQL), y NestJS REST con endpoints específicos cubre el caso al 100%.
3. **gRPC para todo:** Rendimiento máximo en toda la comunicación. Descartado por la misma razón que la alternativa 1, más el hecho de que las apps Flutter necesitarían un cliente gRPC-web con gateway de traducción, agregando una capa de infraestructura.

---

## ADR-006: RabbitMQ vs Kafka (y cuándo migrar)

**Estado:** Aceptado

**Contexto:**
El sistema necesita un broker de mensajería para comunicación asíncrona entre servicios: eventos de booking (created, cancelled, completed), notificaciones, actualizaciones de estado, y procesamiento de pagos. El volumen inicial es ~100-500 eventos/día (Quito, Fase 1). Se proyecta migrar a Kafka si se supera la marca de 1000 viajes/día, lo que podría generar ~10,000-50,000 eventos/día considerando GPS, estados, y notificaciones.

**Decisión:**
RabbitMQ para Fase 1 con plan de migración documentado a Kafka cuando se superen 1000 viajes/día sostenidos. Los publishers y consumers usan una capa de abstracción (interfaz `MessageBroker` en Go, módulo `MessagingModule` en NestJS) que permite cambiar el broker sin modificar la lógica de negocio.

**Consecuencias positivas:**
- RabbitMQ es más simple de operar: un solo nodo cubre Fase 1, UI de management integrada, menor consumo de recursos (~256MB RAM vs 1GB+ de un cluster Kafka mínimo).
- Routing avanzado con exchanges: topic exchange para filtrar eventos por tipo, dead-letter exchange para reintentos automáticos.
- Confirmaciones de entrega (publisher confirms + consumer acks) garantizan at-least-once por defecto.
- La capa de abstracción permite migrar a Kafka sin tocar lógica de negocio cuando sea necesario.
- Bull (NestJS) se integra nativamente con Redis para colas de trabajo, complementando RabbitMQ para jobs internos.

**Consecuencias negativas / trade-offs:**
- RabbitMQ no persiste mensajes indefinidamente como Kafka (log inmutable). Si se necesita replay de eventos, hay que implementar event sourcing por separado.
- No soporta consumer groups con rebalanceo automático al nivel de Kafka. Escalar consumers requiere configuración manual de prefetch y queue bindings.
- La migración a Kafka, aunque facilitada por la abstracción, requiere testing extensivo y un periodo de dual-write.

**Alternativas consideradas:**
1. **Kafka desde el inicio:** Event streaming con log inmutable, replay, y consumer groups. Descartado porque un cluster Kafka mínimo (3 brokers + ZooKeeper o KRaft) consume significativamente más recursos y complejidad operativa de lo justificable para ~500 eventos/día. El overhead operativo no se amortiza hasta >10,000 eventos/día.
2. **Redis Streams:** Lightweight event streaming integrado en Redis que ya está en el stack. Descartado porque Redis Streams no tiene las garantías de durabilidad de RabbitMQ (depende de la política de persistencia de Redis), carece de routing avanzado (exchanges, bindings), y mezclar la responsabilidad de cache/geo-index con mensajería en el mismo Redis aumenta el blast radius de una falla.
3. **Amazon SQS/SNS o Google Pub/Sub:** Managed messaging sin overhead operativo. Descartado para evitar vendor lock-in en Fase 1 (el proyecto usa Docker/K8s agnóstico de cloud), y porque la latencia de servicios managed (+20-50ms) es aceptable pero innecesaria cuando RabbitMQ corre en el mismo cluster.

### Plan de migración RabbitMQ → Kafka

| Trigger | Umbral |
|---------|--------|
| Viajes/día sostenidos | > 1,000 durante 2 semanas consecutivas |
| Eventos/día | > 50,000 |
| Latencia p99 de consumers | > 500ms |

Pasos de migración:
1. Desplegar cluster Kafka (3 brokers KRaft) en paralelo a RabbitMQ.
2. Implementar `KafkaMessageBroker` que cumple la interfaz `MessageBroker`.
3. Dual-write: publishers envían a ambos brokers durante 1 semana.
4. Migrar consumers uno por uno, empezando por notification-service (bajo riesgo).
5. Validar métricas de lag, throughput, y latencia.
6. Desactivar RabbitMQ y apuntar todos los publishers a Kafka.

---

## ADR-007: Mapbox vs Google Maps Platform

**Estado:** Aceptado

**Contexto:**
Ruky necesita servicios de mapas para: renderizado de mapas en apps móviles y admin web, cálculo de rutas (Directions), matrices de distancia/tiempo (Matrix), geocodificación directa e inversa (Geocoding), y búsqueda de direcciones (Places/Search). El mapa es un componente central de la UX tanto para clientes como para conductores y admins. Se opera exclusivamente en Quito, Ecuador.

**Decisión:**
Mapbox como proveedor único de mapas: Mapbox Maps SDK para Flutter (móvil), Mapbox GL JS (admin web), Mapbox Directions API, Matrix API, Geocoding API, y Search API.

**Consecuencias positivas:**
- Mapbox Maps Flutter SDK es el SDK oficial de Mapbox para Flutter, con rendering vectorial nativo y soporte completo de estilos, capas, y anotaciones.
- Precios más competitivos que Google Maps para el volumen esperado: Mapbox ofrece 100,000 loads de mapa gratis/mes y tarifas menores en Directions y Matrix.
- Mapbox GL JS para el admin web ofrece personalización visual superior (estilos propios, 3D, data-driven styling) para dashboards de operaciones.
- Mapbox Studio permite personalizar el estilo del mapa con branding de Ruky (colores, iconos de paradas).
- APIs consistentes entre plataformas: el mismo proveedor para móvil, web, y backend.

**Consecuencias negativas / trade-offs:**
- La cobertura de datos de Mapbox en Ecuador puede ser inferior a Google Maps en algunas zonas rurales (irrelevante para Quito urbano).
- Mapbox Geocoding en español para Ecuador puede tener menor precisión que Google en direcciones coloquiales (e.g., "junto a la Y del norte").
- La documentación y comunidad de Mapbox es menor que la de Google Maps, lo que puede ralentizar la resolución de issues edge-case.

**Alternativas consideradas:**
1. **Google Maps Platform:** Mayor cobertura global, geocodificación superior en español, y Places API con datos de negocios. Descartado porque el Flutter SDK de Google Maps usa Platform Views (no rendering nativo, inferior en rendimiento de scroll/zoom a Mapbox), los precios son 2-3x más altos para Directions y Matrix API a escala, y la customización visual del mapa es limitada comparada con Mapbox Studio.
2. **OpenStreetMap + OSRM (self-hosted):** Cero costo de licencias, datos abiertos, routing self-hosted. Descartado porque requiere mantener infraestructura de routing (servidor OSRM con datos actualizados), la calidad de datos de OSM en Quito es irregular (calles faltantes, nombres incorrectos), y no incluye un SDK de rendering nativo para Flutter que compita con Mapbox.
3. **Combinación Google Maps (geocoding) + Mapbox (rendering):** Lo mejor de ambos mundos. Descartado para evitar complejidad de mantener dos proveedores con billing, cuotas, y SDKs distintos. La consistencia de un solo proveedor simplifica debugging y operaciones.

---

## ADR-008: Tarifa cerrada (upfront) vs tarifa dinámica al cierre

**Estado:** Aceptado

**Contexto:**
En el Modo 2 (Taxi Privado On-demand, Fase 2), el sistema debe presentar al cliente un precio ANTES de confirmar el viaje. Las opciones son: (a) calcular un precio fijo basado en ruta estimada que el cliente paga independientemente de la ruta real, o (b) mostrar un estimado y cobrar al final basándose en distancia y tiempo reales (como el taxímetro tradicional). La decisión impacta directamente la UX, la confianza del usuario, y la estructura financiera de la plataforma.

**Decisión:**
Tarifa cerrada (upfront pricing): el cliente ve y acepta un precio fijo antes de confirmar. Paga exactamente ese precio salvo que cambie el destino durante el viaje. La plataforma absorbe la diferencia si el conductor toma una ruta más larga; la plataforma se beneficia si la ruta real es más corta.

**Consecuencias positivas:**
- Transparencia total: el cliente sabe exactamente cuánto pagará antes de subirse, eliminando la ansiedad del "taxímetro corriendo".
- Confianza: sin sorpresas al final del viaje genera mayor retención y NPS.
- Simplicidad de cobro: el payment-service cobra un monto conocido, sin necesidad de esperar la finalización del viaje para calcular.
- Reduce disputas: el 80% de las disputas en plataformas con tarifa dinámica son por "me cobraron más de lo esperado".
- El conductor no tiene incentivo para tomar rutas más largas (no gana más).

**Consecuencias negativas / trade-offs:**
- Riesgo financiero para la plataforma: si la ruta real es consistentemente más larga que la estimada (e.g., por construcción, desvíos), la plataforma pierde dinero en esos viajes.
- Requiere un modelo de pricing bien calibrado con datos de Mapbox Directions + datos históricos de TimescaleDB para minimizar el error de estimación.
- El conductor podría percibir injusticia si recorre más distancia de la estimada pero la ganancia no cambia.
- En eventos extraordinarios (cierre de vías, accidentes), la tarifa cotizada puede ser significativamente menor al costo real.

**Alternativas consideradas:**
1. **Tarifa dinámica al cierre (taxímetro digital):** Cobrar por distancia real + tiempo real al terminar el viaje. Descartado porque genera incertidumbre para el cliente, facilita manipulación por conductores (rutas innecesariamente largas), y es la principal fuente de disputas y mala reputación en apps de transporte.
2. **Tarifa estimada con rango (e.g., $7-$9):** Mostrar un rango y cobrar el real dentro de ese rango. Descartado porque el rango amplio genera desconfianza ("¿será $7 o $9?"), el cliente tiende a anclar al precio menor y sentir que "le cobraron de más" si paga el extremo superior, y no resuelve el problema de disputas.
3. **Tarifa cerrada con ajuste por desvío significativo (>20%):** Precio fijo salvo que la distancia real supere el 20% del estimado, en cuyo caso se recalcula. Descartado por complejidad de implementación (¿quién decide si el desvío fue justificado?), genera disputas sobre si el desvío fue del conductor o por tráfico, y rompe la promesa de "precio cerrado".

---

## ADR-009: Ofertas al conductor por consulta periódica (el push es opcional)

**Estado:** Aceptado (2026-11-19)

**Contexto:**
Las ofertas de carreras inmediatas solo se entregaban por notificación push (FCM). Con credenciales de prueba, o en un teléfono que restringe notificaciones, la oferta nunca llegaba y el pasajero se quedaba sin conductor aunque hubiera uno en línea a pocos metros. Además, una oferta perdida no se podía recuperar.

**Decisión:**
La app del conductor consulta `GET /api/v1/dispatch/offers/me` cada 3 s en cualquier pantalla (`IncomingOfferListener`) y abre la oferta sola. El push sigue enviándose como canal adicional. Una oferta dura 30 s; si vence sin respuesta, el conductor vuelve a ser candidato en la siguiente ronda (solo «Rechazar» o retirarse lo excluyen) y la app no envía rechazo al vencer. Kong limita esta consulta a 120/min **por token** (`dispatch-driver-poll`).

**Consecuencias positivas:**
- Funciona sin FCM y con la app en primer plano en cualquier pantalla.
- Una oferta perdida reaparece; se lista también en *Carreras privadas* e Inicio.
- Implementación simple (HTTP + índice parcial `idx_do_driver_pending`).

**Consecuencias negativas / trade-offs:**
- Hasta 3 s de latencia adicional frente a un push inmediato.
- ~20 peticiones/min por conductor conectado; a gran escala conviene un WebSocket del conductor.
- Con la app en segundo plano depende del push.

**Alternativas consideradas:**
1. **Solo push FCM:** descartado: un fallo del proveedor deja al sistema sin conductores.
2. **WebSocket por conductor:** mejor latencia; pospuesto por complejidad (reconexión, balanceo, autenticación del socket).

---

## ADR-010: Ventana de búsqueda configurable con radio creciente

**Estado:** Aceptado (2026-11-19)

**Contexto:**
La búsqueda hacía 10 intentos en un radio fijo de 5 km (< 1 min) y la cotización respondía 503 si no había nadie dentro de 5 km: la carrera ni siquiera se registraba aunque hubiera conductores un poco más lejos, y el pasajero creía haberla pedido.

**Decisión:**
La cotización siempre se emite (informa `drivers_nearby`) y la carrera se registra. La búsqueda dura `DISPATCH_SEARCH_WINDOW_MINUTES` (parámetro del sistema en catalog, editable por SUPER_ADMIN en el panel, 1–30, por defecto 5) con radio 5 km → 10 km (20 s) → 15 km (1 min). Al vencer sin aceptación se cancela sola (`NO_DRIVERS_AVAILABLE`, sin costo) con push al pasajero. Dispatch lee el parámetro con caché de 1 min y retoma/vence al arrancar las búsquedas que dejó un reinicio.

**Consecuencias positivas:**
- Operación ajusta la espera sin desplegar (hora pico vs. madrugada).
- Más conductores alcanzables sin abrir el radio desde el principio (se prioriza al más cercano).
- Ninguna carrera queda «buscando» para siempre.

**Consecuencias negativas / trade-offs:**
- El pasajero puede esperar hasta la ventana completa antes de saber que no hay conductor.
- Un radio de 15 km implica recogidas largas; el ETA lo refleja.
- Dependencia en caliente de catalog (mitigada con caché y valor por defecto).

**Alternativas consideradas:**
1. **Variable de entorno:** descartado: requiere redespliegue para cambiarla.
2. **Radio fijo grande desde el inicio:** descartado: ofrece primero a conductores lejanos.

---

## ADR-011: Carreras programadas que el conductor toma por adelantado

**Estado:** Aceptado (2026-11-19)

**Contexto:**
Las carreras programadas solo activaban la búsqueda 15 min antes: el pasajero no sabía si tendría conductor y los conductores no podían planificar su día.

**Decisión:**
Tabla `dispatch_scheduled_reservations (request_id PK, driver_id)`. El conductor ve las programadas disponibles y las toma o libera hasta 15 min antes (sin dos tomadas a ±90 min, cuenta habilitada). Al activarse, la carrera se asigna directo a quien la tomó (`SCHEDULED → ASSIGNED`, oferta ACCEPTED registrada); si está ocupado o bloqueado, búsqueda normal. El pasajero recibe push al tomarla o liberarla. Se usa una tabla aparte (no columnas en `dispatch_requests`) para no tocar el escaneo general de las carreras.

**Consecuencias positivas:**
- Certeza temprana para el pasajero; planificación para el conductor.
- La PK impide que dos conductores tomen la misma carrera.
- Degradación segura: si el conductor falla, el flujo normal sigue disponible.

**Consecuencias negativas / trade-offs:**
- Un conductor puede liberar a última hora (hasta 15 min antes); el pasajero queda con menos margen.
- Sin penalización todavía por liberaciones frecuentes.

**Alternativas consideradas:**
1. **Solo búsqueda al momento:** descartado por incertidumbre para el pasajero.
2. **Asignación automática por el sistema días antes:** descartado: el conductor no decide su agenda.
