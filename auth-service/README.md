# Ruky Auth Service

Servicio de autenticación y autorización para la plataforma Ruky.

## Stack

- **Runtime:** Node.js 20 + NestJS 10 (Fastify)
- **ORM:** Prisma 5 + PostgreSQL 16
- **Cache:** Redis 7 (ioredis)
- **Mensajería:** RabbitMQ 3.13
- **Auth:** JWT (access + refresh con rotación), OTP por SMS, 2FA TOTP

## Inicio rápido

```bash
# 1. Levantar infraestructura
docker compose up -d postgres redis rabbitmq

# 2. Instalar dependencias
npm install

# 3. Copiar variables de entorno
cp .env.example .env
# Editar .env con tus valores

# 4. Generar cliente Prisma y ejecutar migraciones
npx prisma generate
npx prisma migrate deploy

# 5. (Opcional) Datos de prueba
npx ts-node prisma/seed.ts

# 6. Iniciar en desarrollo
npm run start:dev
```

Swagger disponible en: `http://localhost:3000/api/docs`

## Scripts

| Script | Descripción |
|---|---|
| `npm run build` | Compilar TypeScript |
| `npm run start:dev` | Desarrollo con hot reload |
| `npm run start:prod` | Producción |
| `npm test` | Ejecutar todos los tests |
| `npm run test:unit` | Solo tests unitarios |
| `npm run test:e2e` | Solo tests de integración |
| `npm run test:cov` | Tests con cobertura (umbral 80%) |

## Docker

```bash
# Levantar todo (postgres + redis + rabbitmq + auth-service)
docker compose up -d

# Solo build
docker build -t ruky-auth-service .
```

La imagen final pesa < 200 MB gracias al multi-stage build con Alpine.

## Variables de entorno

Ver `.env.example` para la lista completa. Las principales:

| Variable | Descripción | Default |
|---|---|---|
| `DATABASE_URL` | PostgreSQL connection string | — |
| `REDIS_URL` | Redis connection string | — |
| `RABBITMQ_URL` | RabbitMQ AMQP URL | — |
| `JWT_ACCESS_SECRET` | Secret para access tokens | — |
| `JWT_REFRESH_SECRET` | Secret para refresh tokens | — |
| `JWT_ACCESS_TTL_MINUTES` | TTL del access token | `15` |
| `JWT_REFRESH_TTL_DAYS` | TTL del refresh token | `30` |
| `BCRYPT_ROUNDS` | Rondas bcrypt para passwords | `12` |
| `OTP_TTL_MINUTES` | Expiración del OTP | `5` |
| `OTP_MAX_ATTEMPTS` | Intentos máximos por OTP | `5` |

## Arquitectura

```
src/
├── common/             # Decoradores, guards, filtros, interceptores, pipes
├── config/             # Validación de env vars
├── events/             # DTOs de eventos RabbitMQ
├── infrastructure/     # Prisma, Redis, SMS (Twilio/Mock), RabbitMQ
└── modules/
    ├── auth/           # Controller, service, DTOs, JWT strategy
    ├── otp/            # Generación y verificación de OTP
    ├── tokens/         # Emisión JWT, refresh rotation, blacklist
    └── two-factor/     # TOTP 2FA con backup codes
```

## Seguridad

- OTP: códigos SHA-256 hasheados, rate limit Redis, máximo 5 intentos
- Refresh tokens: rotación con detección de reuso por familias
- Access tokens: blacklist en Redis por `jti`
- 2FA: secreto TOTP encriptado AES-256-GCM, backup codes hasheados SHA-256
- Passwords (admin): bcrypt 12 rounds, mínimo 12 caracteres con mayúscula + dígito + especial
- Errores: formato RFC 7807 (application/problem+json)

## Troubleshooting

**Prisma no conecta a PostgreSQL:**
```bash
# Verificar que postgres está corriendo
docker compose ps postgres
# Verificar DATABASE_URL en .env
```

**Redis connection refused:**
```bash
docker compose ps redis
# Asegurar que REDIS_URL apunta al host correcto
```

**RabbitMQ no publica eventos:**
```bash
# Revisar management UI en http://localhost:15672 (ruky/ruky_dev_2025)
# Verificar que el exchange auth.events existe
```

**Tests E2E fallan:**
```bash
# Asegurar que postgres y redis están corriendo
# Los tests E2E requieren base de datos real
docker compose up -d postgres redis
npm run test:e2e
```
