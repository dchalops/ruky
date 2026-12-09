# Ruky - Manual de Despliegue en la Nube (Free Tier)

> ## Opción sin tarjeta (2026-11-22): tu PC + túnel de Cloudflare
>
> Ningún proveedor sin tarjeta da los 6–8 GB que necesita Ruky. Para pruebas con usuarios reales se
> publica el backend local con un túnel rápido de Cloudflare (gratis, sin cuenta):
>
> ```bash
> docker compose up -d                                                    # backend (usa .env)
> docker compose -f docker-compose.yml -f deploy/tunnel/docker-compose.tunnel.yml up -d tunnel
> bash scripts/tunnel-url.sh                                              # https://<aleatorio>.trycloudflare.com
> flutter build apk --release --dart-define=FLAVOR=prod --dart-define=PRIVATE_RIDE_ENABLED=true >   --dart-define=API_BASE_URL=https://<aleatorio>.trycloudflare.com      # en ruky_app (sin FLAVOR en ruky_driver)
> ```
>
> - La PC y Docker deben estar encendidos; sin SLA de Cloudflare (solo pruebas).
> - Si el túnel se reinicia cambia la dirección: en cada app, **pulsación larga sobre el logo** de la
>   pantalla de ingreso → «Servidor» → pegar la nueva (no hace falta recompilar).
> - Antes de exponer: `.env` con `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET`, `INTERNAL_API_KEY` propios.
> - El panel admin queda en la PC (`http://localhost:5173`).

> ## ⭐ Recomendación vigente (2026-11-19): Oracle Cloud Always Free + `deploy/oracle/`
>
> Railway, Render, Fly.io y Koyeb ya no sirven para 12 servicios + bases (plan gratuito eliminado,
> 512 MB por servicio o se duermen). Oracle Always Free da una VM ARM de **2 OCPU / 12 GB** sin
> costo (reducida desde 4/24 en junio de 2026) donde corre todo con Docker Compose.
>
> 1. **Cuenta:** https://signup.cloud.oracle.com/ (titular: correo, teléfono y tarjeta para verificar;
>    la *home region* no se puede cambiar después: elegir la más cercana, p. ej. Bogotá, Santiago o São Paulo).
> 2. **VM:** Compute → Instances → Create: imagen **Ubuntu 22.04**, shape **VM.Standard.A1.Flex**
>    (2 OCPU, 12 GB), IP pública, *Generate a key pair* → descargar la clave privada, disco 100 GB.
> 3. **Red:** VCN → Security List → Ingress TCP **80** y **443** desde `0.0.0.0/0`.
> 4. **Copiar el proyecto** al servidor (sin `node_modules`, `build`, `.dart_tool`) y ejecutar
>    `bash deploy/oracle/setup-server.sh` (instala Docker, swap, firewall, genera `.env.prod` con
>    secretos aleatorios y dominios `*.sslip.io`, construye, migra y siembra).
> 5. **Resultado:** API `https://api.<ip-con-guiones>.sslip.io`, panel `https://admin.<ip>.sslip.io`.
> 6. **APKs:** `flutter build apk --dart-define=FLAVOR=prod --dart-define=API_BASE_URL=https://api.<...>`
>    (pasajero) y `--dart-define=API_BASE_URL=... --dart-define=PRIVATE_RIDE_ENABLED=true` (conductor).
>
> Pendiente para usuarios reales: **SMS OTP real** (hoy simulado: los códigos solo salen en
> `docker logs ruky-auth-service`), Firebase para push y una clave de mosaicos (MapTiler) para mapas.
> Las secciones siguientes (Railway/Render) quedan como referencia histórica.

## Tabla de Contenidos

1. [Resumen de Arquitectura](#1-resumen-de-arquitectura)
2. [Opciones de Proveedores Gratuitos](#2-opciones-de-proveedores-gratuitos)
3. [Opcion A: Railway (Recomendada)](#3-opcion-a-railway-recomendada)
4. [Opcion B: Render + Servicios Externos](#4-opcion-b-render--servicios-externos)
5. [Opcion C: VPS Unico (Oracle Cloud Free)](#5-opcion-c-vps-unico-oracle-cloud-free)
6. [Configuracion de Servicios Externos](#6-configuracion-de-servicios-externos)
7. [Variables de Entorno por Servicio](#7-variables-de-entorno-por-servicio)
8. [Orden de Despliegue](#8-orden-de-despliegue)
9. [Verificacion Post-Despliegue](#9-verificacion-post-despliegue)
10. [Costos Estimados](#10-costos-estimados)

---

## 1. Resumen de Arquitectura

Ruky tiene 11 microservicios backend + 3 frontends:

| Servicio | Framework | Puerto | Base de Datos |
|----------|-----------|--------|---------------|
| auth-service | NestJS | 3001 | PostgreSQL (auth_db) |
| catalog-service | NestJS | 3003 | PostgreSQL (catalog_db) |
| booking-service | Go/Fiber | 3004 | PostgreSQL (booking_db) |
| matching-service | Go/Fiber | 3005 | PostgreSQL (matching_db) |
| pricing-service | Go/Fiber | 3006 | PostgreSQL (pricing_db) |
| location-service | Go/Fiber | 3007 | TimescaleDB (location_db) |
| dispatch-service | Go/Fiber | 3008 | PostgreSQL (dispatch_db) |
| payment-service | NestJS | 3009 | PostgreSQL (payment_db) |
| rating-service | NestJS | 3010 | PostgreSQL (rating_db) |
| notification-service | NestJS | 3011 | PostgreSQL (notification_db) |
| admin-bff | NestJS | 3012 | Solo Redis (proxy) |
| admin-web | React/Vite | 5173 | - |

Infraestructura requerida:
- PostgreSQL 16 (9 bases de datos)
- TimescaleDB (1 base de datos)
- Redis 7
- RabbitMQ 3.13

---

## 2. Opciones de Proveedores Gratuitos

### Comparativa

| Proveedor | Free Tier | PostgreSQL | Redis | Docker | Ideal Para |
|-----------|-----------|------------|-------|--------|------------|
| **Railway** | $5/mes credito | Incluido | Incluido | Si | Todo-en-uno |
| **Render** | Web services gratis | 90 dias gratis | Gratis (25MB) | Si | NestJS services |
| **Fly.io** | 3 VMs gratis | Incluido | No | Si | Go services |
| **Neon** | PostgreSQL gratis | 0.5GB | - | - | Base de datos |
| **Upstash** | Redis + Queue gratis | - | 10K cmd/dia | - | Redis + MQ |
| **CloudAMQP** | RabbitMQ gratis | - | - | - | Message broker |
| **Oracle Cloud** | 4 ARM VMs gratis (24GB RAM) | - | - | Si | VPS completo |
| **Supabase** | PostgreSQL gratis | 500MB | - | - | Base de datos |
| **Vercel** | Frontend gratis | - | - | No | Admin web |

---

## 3. Opcion A: Railway (Recomendada)

Railway es la opcion mas simple. Un solo proveedor para todo.

### 3.1 Crear Cuenta

1. Ir a https://railway.app
2. Registrarse con GitHub
3. Verificar cuenta (requiere tarjeta pero no cobra)

### 3.2 Crear Proyecto

```bash
# Instalar CLI de Railway
npm install -g @railway/cli

# Login
railway login

# Crear proyecto
railway init
```

### 3.3 Desplegar Infraestructura

En el dashboard de Railway, agregar estos plugins:

1. **PostgreSQL** - Click "New" > "Database" > "PostgreSQL"
   - Anotar DATABASE_URL generada
   - Crear las 9 bases de datos:
   ```sql
   CREATE DATABASE auth_db;
   CREATE DATABASE catalog_db;
   CREATE DATABASE booking_db;
   CREATE DATABASE matching_db;
   CREATE DATABASE pricing_db;
   CREATE DATABASE notification_db;
   CREATE DATABASE payment_db;
   CREATE DATABASE rating_db;
   CREATE DATABASE dispatch_db;
   ```

2. **Redis** - Click "New" > "Database" > "Redis"
   - Anotar REDIS_URL generada

3. **RabbitMQ** - No disponible nativo en Railway
   - Usar CloudAMQP (ver seccion 6.1)

### 3.4 Desplegar Servicios

Para cada servicio, desde la raiz del proyecto:

```bash
# Auth Service
cd auth-service
railway link  # Seleccionar el proyecto
railway up

# Catalog Service
cd ../catalog-service
railway link
railway up

# Repetir para cada servicio...
```

Alternativamente, usar el dashboard web:
1. Click "New" > "GitHub Repo"
2. Seleccionar repositorio
3. Configurar "Root Directory" al subdirectorio del servicio
4. Configurar variables de entorno
5. Railway detecta el Dockerfile automaticamente

### 3.5 Configurar Variables

En cada servicio en Railway, ir a "Variables" y agregar:

```env
# Ejemplo para auth-service
NODE_ENV=production
PORT=3001
DATABASE_URL=postgresql://ruky:xxx@containers-us-west-xxx.railway.app:5432/auth_db
REDIS_URL=redis://default:xxx@containers-us-west-xxx.railway.app:6379
RABBITMQ_URL=amqps://xxx:xxx@rattlesnake.rmq.cloudamqp.com/xxx
JWT_SECRET=tu-jwt-secret-seguro-min-32-chars
JWT_REFRESH_SECRET=tu-refresh-secret-seguro-min-32-chars
```

### 3.6 Desplegar Admin Web

```bash
cd admin-web
railway link
railway up
```

Variables:
```env
VITE_API_URL=https://tu-admin-bff.up.railway.app
```

---

## 4. Opcion B: Render + Servicios Externos

### 4.1 Infraestructura

| Componente | Proveedor | Plan |
|------------|-----------|------|
| PostgreSQL | **Neon** | Free (0.5GB, autoscaling) |
| TimescaleDB | **Neon** (sin TimescaleDB) o **Timescale Cloud** (trial 30d) |
| Redis | **Upstash** | Free (10K comandos/dia) |
| RabbitMQ | **CloudAMQP** | Free (LazyMouse, 1M msg/mes) |

### 4.2 Configurar Neon (PostgreSQL)

1. Ir a https://neon.tech
2. Crear cuenta
3. Crear proyecto "ruky"
4. Crear 9 bases de datos:
   ```sql
   CREATE DATABASE auth_db;
   CREATE DATABASE catalog_db;
   -- ... etc
   ```
5. Copiar connection string: `postgresql://user:pass@ep-xxx.us-east-2.aws.neon.tech/auth_db`

### 4.3 Configurar Upstash (Redis)

1. Ir a https://upstash.com
2. Crear cuenta
3. Crear base de datos Redis
4. Copiar REDIS_URL

### 4.4 Desplegar en Render

1. Ir a https://render.com
2. Conectar repositorio GitHub
3. Para cada servicio, crear "New Web Service":
   - Root Directory: `auth-service` (o el que corresponda)
   - Docker runtime
   - Instance Type: Free (0.1 CPU, 512MB RAM)
   - Agregar variables de entorno

### 4.5 Desplegar Admin Web en Vercel

```bash
cd admin-web
npx vercel deploy --prod
```

O conectar el repo en https://vercel.com:
- Framework: Vite
- Root Directory: admin-web
- Build Command: `npm run build`
- Output: `dist`

---

## 5. Opcion C: VPS Unico (Oracle Cloud Free)

La opcion mas potente gratis. Oracle Cloud ofrece **4 VMs ARM con 24GB RAM total** de forma permanente.

### 5.1 Crear Cuenta Oracle Cloud

1. Ir a https://cloud.oracle.com/free
2. Registrar cuenta (requiere tarjeta, no cobra)
3. Crear instancia ARM (Ampere A1):
   - Shape: VM.Standard.A1.Flex
   - CPU: 4 OCPUs
   - RAM: 24GB
   - Disk: 200GB
   - OS: Ubuntu 22.04

### 5.2 Configurar VM

```bash
# Conectar por SSH
ssh -i key.pem ubuntu@<IP_PUBLICA>

# Instalar Docker
curl -fsSL https://get.docker.com | sh
sudo usermod -aG docker $USER

# Instalar Docker Compose
sudo apt install docker-compose-plugin

# Clonar repositorio
git clone https://github.com/tu-usuario/ruky.git
cd ruky
```

### 5.3 Desplegar Todo con Docker Compose

```bash
# Copiar y editar variables de entorno
cp .env.example .env
nano .env  # Editar con valores de produccion

# Levantar infraestructura primero
docker compose up -d postgres timescaledb redis rabbitmq
sleep 30  # Esperar inicializacion

# Crear bases de datos
docker compose exec postgres psql -U ruky -d ruky_main -c "
  CREATE DATABASE auth_db;
  CREATE DATABASE catalog_db;
  CREATE DATABASE booking_db;
  CREATE DATABASE matching_db;
  CREATE DATABASE pricing_db;
  CREATE DATABASE notification_db;
  CREATE DATABASE payment_db;
  CREATE DATABASE rating_db;
  CREATE DATABASE dispatch_db;
"

# Correr migraciones
make migrate-up

# Levantar todos los servicios
docker compose up -d

# Verificar
docker compose ps
make health
```

### 5.4 Configurar HTTPS con Caddy

```bash
# Instalar Caddy como reverse proxy
sudo apt install -y debian-keyring debian-archive-keyring apt-transport-https
curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/gpg.key' | sudo gpg --dearmor -o /usr/share/keyrings/caddy.gpg
curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt' | sudo tee /etc/apt/sources.list.d/caddy.list
sudo apt update && sudo apt install caddy
```

Crear `/etc/caddy/Caddyfile`:
```
api.tudominio.com {
    reverse_proxy localhost:8000
}

admin.tudominio.com {
    reverse_proxy localhost:5173
}
```

```bash
sudo systemctl restart caddy
```

### 5.5 Firewall Oracle Cloud

En la consola de Oracle Cloud:
1. VCN > Security Lists > Default
2. Agregar Ingress Rules:
   - Puerto 80 (HTTP)
   - Puerto 443 (HTTPS)

En la VM:
```bash
sudo iptables -I INPUT 6 -m state --state NEW -p tcp --dport 80 -j ACCEPT
sudo iptables -I INPUT 6 -m state --state NEW -p tcp --dport 443 -j ACCEPT
sudo netfilter-persistent save
```

---

## 6. Configuracion de Servicios Externos

### 6.1 CloudAMQP (RabbitMQ Gratis)

1. Ir a https://www.cloudamqp.com
2. Crear cuenta
3. Crear instancia "LazyMouse" (gratis)
4. Copiar AMQP URL: `amqps://user:pass@rattlesnake.rmq.cloudamqp.com/vhost`

### 6.2 Firebase (Push Notifications)

1. Ir a https://console.firebase.google.com
2. Crear proyecto "ruky"
3. Agregar app Android (ec.ruky.ruky_app)
4. Descargar `google-services.json` → `ruky_app/android/app/`
5. Agregar app Android (ec.ruky.ruky_driver)
6. Descargar `google-services.json` → `ruky_driver/android/app/`
7. Generar Service Account Key para el servidor:
   - Project Settings > Service Accounts > Generate New Private Key
   - Guardar como `firebase-service-account.json`

### 6.3 Twilio (SMS/OTP)

1. Ir a https://www.twilio.com/try-twilio
2. Crear cuenta (trial gratis: $15 credito)
3. Obtener numero de telefono
4. Copiar: Account SID, Auth Token, Phone Number

### 6.4 Stripe (Pagos)

1. Ir a https://dashboard.stripe.com/register
2. Crear cuenta
3. Usar modo Test (no requiere verificacion)
4. Copiar: Secret Key, Webhook Secret
5. Configurar webhook URL: `https://api.tudominio.com/api/v1/webhooks/stripe`

### 6.5 Mapbox (Mapas)

1. Ir a https://www.mapbox.com
2. Crear cuenta (50K cargas de mapa gratis/mes)
3. Copiar Access Token
4. Usar en: pricing-service, dispatch-service, Flutter apps

### 6.6 SendGrid (Email)

1. Ir a https://signup.sendgrid.com
2. Crear cuenta (100 emails/dia gratis)
3. Crear API Key
4. Verificar dominio de envio

---

## 7. Variables de Entorno por Servicio

### Globales (compartidas)

```env
# Base de datos (ajustar URL segun proveedor)
DB_HOST=tu-host-postgres
DB_PORT=5432
DB_USER=ruky
DB_PASSWORD=tu-password-seguro
DB_SSL_MODE=require

# Redis
REDIS_HOST=tu-host-redis
REDIS_PORT=6379
REDIS_PASSWORD=tu-redis-password

# RabbitMQ
RABBITMQ_URL=amqps://user:pass@host/vhost

# JWT (IMPORTANTE: usar mismo secret en todos los servicios)
JWT_SECRET=genera-un-string-aleatorio-de-64-chars
JWT_REFRESH_SECRET=genera-otro-string-aleatorio-de-64-chars
```

### auth-service (3001)

```env
PORT=3001
DB_NAME=auth_db
JWT_EXPIRATION=15m
JWT_REFRESH_EXPIRATION=7d
TWILIO_ACCOUNT_SID=ACxxxx
TWILIO_AUTH_TOKEN=xxxx
TWILIO_PHONE_NUMBER=+1xxxxxxxxxx
OTP_TTL_SECONDS=300
OTP_MAX_ATTEMPTS=5
BCRYPT_ROUNDS=12
```

### catalog-service (3003)

```env
PORT=3003
DB_NAME=catalog_db
CACHE_ROUTES_LIST_TTL=60
CACHE_ROUTE_DETAIL_TTL=300
CACHE_CATEGORIES_TTL=3600
```

### booking-service (3004)

```env
PORT=3004
DB_NAME=booking_db
MATCHING_SERVICE_URL=http://matching-service:3005
PRICING_SERVICE_URL=http://pricing-service:3006
```

### matching-service (3005)

```env
PORT=3005
DB_NAME=matching_db
BOOKING_SERVICE_URL=http://booking-service:3004
LOCATION_SERVICE_URL=http://location-service:3007
```

### pricing-service (3006)

```env
PORT=3006
DB_NAME=pricing_db
MAPBOX_ACCESS_TOKEN=pk.xxxx
PLATFORM_FEE_PCT=0.20
QUOTE_EXPIRY_MINUTES=5
```

### location-service (3007)

```env
PORT=3007
DB_HOST=tu-host-timescaledb  # Diferente al PostgreSQL principal
DB_NAME=location_db
BOOKING_SERVICE_URL=http://booking-service:3004
```

### dispatch-service (3008)

```env
PORT=3008
DB_NAME=dispatch_db
PRICING_SERVICE_URL=http://pricing-service:3006
LOCATION_SERVICE_URL=http://location-service:3007
PAYMENT_SERVICE_URL=http://payment-service:3009
MAPBOX_ACCESS_TOKEN=pk.xxxx
PRIVATE_RIDE_ENABLED=true
```

### payment-service (3009)

```env
PORT=3009
DB_NAME=payment_db
STRIPE_SECRET_KEY=sk_test_xxxx
STRIPE_WEBHOOK_SECRET=whsec_xxxx
DEFAULT_PLATFORM_PCT=0.20
DEFAULT_DRIVER_PCT=0.80
```

### rating-service (3010)

```env
PORT=3010
DB_NAME=rating_db
```

### notification-service (3011)

```env
PORT=3011
DB_NAME=notification_db
TWILIO_ACCOUNT_SID=ACxxxx
TWILIO_AUTH_TOKEN=xxxx
TWILIO_PHONE_NUMBER=+1xxxxxxxxxx
SENDGRID_API_KEY=SG.xxxx
SENDGRID_FROM_EMAIL=noreply@ruky.ec
SENDGRID_FROM_NAME=Ruky
FIREBASE_PROJECT_ID=ruky-xxx
FIREBASE_SERVICE_ACCOUNT_PATH=./firebase-service-account.json
```

### admin-bff (3012)

```env
PORT=3012
AUTH_SERVICE_URL=http://auth-service:3001
CATALOG_SERVICE_URL=http://catalog-service:3003
BOOKING_SERVICE_URL=http://booking-service:3004
MATCHING_SERVICE_URL=http://matching-service:3005
PRICING_SERVICE_URL=http://pricing-service:3006
LOCATION_SERVICE_URL=http://location-service:3007
DISPATCH_SERVICE_URL=http://dispatch-service:3008
PAYMENT_SERVICE_URL=http://payment-service:3009
RATING_SERVICE_URL=http://rating-service:3010
NOTIFICATION_SERVICE_URL=http://notification-service:3011
```

### admin-web

```env
VITE_API_URL=https://api.tudominio.com  # URL del Kong o admin-bff
VITE_MAPBOX_TOKEN=pk.xxxx
```

---

## 8. Orden de Despliegue

```
Paso 1: Infraestructura
  PostgreSQL → crear 9 DBs
  TimescaleDB → crear location_db
  Redis
  RabbitMQ (CloudAMQP)

Paso 2: Migraciones
  Ejecutar migrations en cada base de datos

Paso 3: Servicios sin dependencias internas
  auth-service
  catalog-service
  notification-service

Paso 4: Servicios con dependencias
  pricing-service (necesita Mapbox)
  booking-service (necesita matching + pricing)
  matching-service (necesita booking + location)
  location-service (necesita booking)
  dispatch-service (necesita pricing + location + payment)
  payment-service (necesita Stripe)
  rating-service

Paso 5: Agregador
  admin-bff (necesita URLs de todos los servicios)

Paso 6: Frontends
  admin-web (necesita admin-bff URL)

Paso 7: Verificacion
  make health (o curl cada /api/v1/health)
```

---

## 9. Verificacion Post-Despliegue

### Health Checks

```bash
# Verificar cada servicio
for port in 3001 3003 3004 3005 3006 3007 3008 3009 3010 3011 3012; do
  echo "Service :$port -> $(curl -s -o /dev/null -w '%{http_code}' http://localhost:$port/api/v1/health)"
done
```

### Flujo de Prueba Completo

1. **Auth**: `POST /api/v1/auth/otp/request` con telefono de prueba
2. **Catalog**: `GET /api/v1/routes` debe retornar lista (vacia OK)
3. **Admin**: Acceder a `https://admin.tudominio.com` y hacer login
4. **Crear ruta**: Desde admin, crear una ruta con paradas
5. **Booking**: Desde la app, intentar reservar (requiere ruta creada)

### Logs

```bash
# Railway
railway logs -s auth-service

# Docker Compose (VPS)
docker compose logs -f auth-service

# Render
# Ver en dashboard web
```

---

## 10. Costos Estimados

### Opcion Totalmente Gratis

| Componente | Proveedor | Costo |
|------------|-----------|-------|
| PostgreSQL | Neon | $0 (0.5GB) |
| Redis | Upstash | $0 (10K cmd/dia) |
| RabbitMQ | CloudAMQP | $0 (1M msg/mes) |
| 6 NestJS services | Render Free | $0 |
| 5 Go services | Fly.io Free | $0 |
| Admin Web | Vercel | $0 |
| SMS (OTP) | Twilio Trial | $0 ($15 credito) |
| Maps | Mapbox | $0 (50K/mes) |
| Pagos | Stripe Test | $0 |
| **TOTAL** | | **$0/mes** |

**Limitaciones**: Render Free duerme servicios tras 15min inactividad (cold start ~30s). Neon tiene 0.5GB limite. Upstash tiene 10K comandos/dia.

### Opcion VPS (Mejor rendimiento)

| Componente | Proveedor | Costo |
|------------|-----------|-------|
| VPS 4CPU/24GB | Oracle Cloud Free | $0 |
| Dominio .com | Namecheap | ~$10/ano |
| SMS | Twilio Pay-as-you-go | ~$5/mes |
| **TOTAL** | | **~$0.80/mes** |

### Opcion Produccion Real

| Componente | Proveedor | Costo |
|------------|-----------|-------|
| Railway Pro | Railway | ~$20/mes |
| PostgreSQL managed | Railway/Neon Pro | ~$25/mes |
| Redis managed | Upstash Pro | ~$10/mes |
| RabbitMQ | CloudAMQP Tiger | ~$19/mes |
| SMS | Twilio | ~$20/mes |
| **TOTAL** | | **~$94/mes** |
