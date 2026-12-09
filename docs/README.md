# Ruky — Documentación Técnica de Arquitectura

Plataforma de movilidad urbana para Quito, Ecuador.
Moneda: USD | Idiomas: es (default), en.

> **Historial de cambios:** [`../CHANGELOG.md`](../CHANGELOG.md) (qué cambió, cuándo y por qué). Estado técnico vigente: [`../CLAUDE.md`](../CLAUDE.md).

## Índice de documentos

| # | Sección | Archivo | Descripción |
|---|---------|---------|-------------|
| 1 | Arquitectura General | [01-arquitectura/diagrama-general.md](01-arquitectura/diagrama-general.md) | Diagrama Mermaid de toda la plataforma |
| 2 | Tabla de Microservicios | [01-arquitectura/tabla-microservicios.md](01-arquitectura/tabla-microservicios.md) | Detalle de cada servicio, endpoints, escalado |
| 3A | Reserva Ruta Compartida | [02-flujos/3A-reserva-ruta-compartida.md](02-flujos/3A-reserva-ruta-compartida.md) | Secuencia completa del happy path |
| 3B | Taxi Privado On-demand | [02-flujos/3B-taxi-privado-ondemand.md](02-flujos/3B-taxi-privado-ondemand.md) | Carrera inmediata: ventana de búsqueda configurable, radio creciente, ofertas por consulta |
| 3C | Conductor Acepta y Completa | [02-flujos/3C-conductor-acepta-completa.md](02-flujos/3C-conductor-acepta-completa.md) | Flujo completo del conductor |
| 3D | Cancelación de Booking | [02-flujos/3D-cancelacion-booking.md](02-flujos/3D-cancelacion-booking.md) | Cancelación antes del departure |
| 3E | Pago con Tarjeta | [02-flujos/3E-pago-tarjeta.md](02-flujos/3E-pago-tarjeta.md) | Cargo, fallo, reintento, reembolso |
| 3F | Admin Crea Ruta | [02-flujos/3F-admin-crea-ruta.md](02-flujos/3F-admin-crea-ruta.md) | Creación de ruta con paradas y tarifas |
| 3G | Carrera Programada | [02-flujos/3G-carrera-programada.md](02-flujos/3G-carrera-programada.md) | Programar, el conductor la toma por adelantado, asignación directa |
| 4 | ADRs | [03-decisiones/adrs.md](03-decisiones/adrs.md) | 11 Architecture Decision Records (009–011: ofertas por consulta, ventana de búsqueda, programadas tomadas) |
| 5 | Patrones de Diseño | [04-patrones/patrones-diseno.md](04-patrones/patrones-diseno.md) | 8 patrones aplicados al proyecto |
| 6 | Modelo de Seguridad | [05-seguridad/modelo-seguridad.md](05-seguridad/modelo-seguridad.md) | Autenticación, roles, rate limiting, PII |

## Manuales operativos

| # | Documento | Archivo | Descripcion |
|---|-----------|---------|-------------|
| M1 | Setup Local | [MANUAL_SETUP.md](MANUAL_SETUP.md) | Como levantar todos los proyectos en dev y prod |
| M2 | Deploy Cloud | [MANUAL_DEPLOY_CLOUD.md](MANUAL_DEPLOY_CLOUD.md) | Despliegue en Railway, Render, Oracle Cloud (free tier) |
| M3 | Manual de Usuario | [MANUAL_USUARIO.md](MANUAL_USUARIO.md) | Pantallas y flujos de las 3 apps (pasajero, conductor, admin) |

## Algoritmos y logica de negocio

| # | Documento | Archivo | Descripcion |
|---|-----------|---------|-------------|
| A1 | Glosario y Estados | [06-algoritmos/01-glosario-y-estados.md](06-algoritmos/01-glosario-y-estados.md) | Terminologia y maquinas de estado |
| A2 | Matching Compartido | [06-algoritmos/02-matching-compartido.md](06-algoritmos/02-matching-compartido.md) | Algoritmo de asignacion de asientos |
| A3 | Matching Edge Cases | [06-algoritmos/03-matching-edge-cases.md](06-algoritmos/03-matching-edge-cases.md) | Casos borde del matching |
| A4 | Pricing | [06-algoritmos/04-pricing.md](06-algoritmos/04-pricing.md) | Calculo de tarifas y surge |
| A5 | Concurrencia | [06-algoritmos/05-concurrencia.md](06-algoritmos/05-concurrencia.md) | Locks distribuidos y race conditions |
| A6 | Test Cases | [06-algoritmos/06-test-cases.md](06-algoritmos/06-test-cases.md) | Casos de prueba |
| A7 | Metricas | [06-algoritmos/07-metricas.md](06-algoritmos/07-metricas.md) | Metricas Prometheus por servicio |

## Stack tecnológico resumido

| Capa | Tecnología |
|------|-----------|
| Mobile | Flutter 3.41 / Dart 3.11 (mapas flutter_map + OpenStreetMap) |
| Admin Web | React 18 + TypeScript + Vite + TailwindCSS |
| Backend crítico | Go 1.22+ / Fiber v2 |
| Backend CRUD | NestJS 10+ / TypeScript / Prisma 5+ |
| API Gateway | Kong (:8000) |
| Base de datos | PostgreSQL 16 + PostGIS |
| Time-series | TimescaleDB |
| Cache / Geo | Redis 7 |
| Mensajería | RabbitMQ (Fase 1) → Kafka (>1000 viajes/día) |
| Mapas | Mapbox (Directions, Matrix, Places, Geocoding) |
| CI/CD | GitHub Actions |
| Infra | Docker + K8s (EKS/GKE) |
| Observabilidad | Prometheus + Grafana + Loki + Tempo |
