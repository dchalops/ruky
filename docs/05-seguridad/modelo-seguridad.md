# Sección 6 — Modelo de Seguridad

---

## 6A-0. Inicio de sesión con rostro (vigente desde 2026-11-27)

Pasajeros y conductores inician sesión con el **rostro** en lugar de un código por SMS (sin costo de
proveedor). El staff del panel sigue con correo + contraseña (+2FA). Código:
`auth-service/src/modules/face/` (motor `@vladmandic/human` sobre TensorFlow WASM, sin binarios
nativos, modelos incluidos en el paquete npm).

```mermaid
sequenceDiagram
    actor USR as Usuario (App Flutter)
    participant APP as App (cámara + ML Kit)
    participant GW as Kong
    participant AUTH as auth-service
    participant REDIS as Redis
    participant DB as auth_db

    USR->>APP: Ingresa el número
    APP->>GW: POST /auth/face/challenge {phone}
    GW->>AUTH: (rate limit 10/min)
    AUTH->>REDIS: face_ch:{id} = {phone} (180 s, un solo uso)
    AUTH-->>APP: {challenge_id, account_exists, face_enrolled}
    APP->>APP: Captura 1: un rostro, de frente, ojos abiertos (ML Kit en el teléfono)
    APP->>APP: Captura 2: misma persona con la cabeza girada ≥ 25°
    APP->>GW: POST /auth/face/verify {phone, challengeId, frontImage, turnImage, register?}
    GW->>AUTH: JPEG base64 (≤ 4 MB c/u)
    AUTH->>REDIS: GET+DEL face_ch:{id} (debe coincidir el teléfono)
    AUTH->>AUTH: Por foto: 1 rostro, tamaño ≥ 15 %, frontal |yaw| ≤ 15°, giro Δyaw ≥ 18°
    AUTH->>AUTH: Misma persona entre fotos (≥ 0.4) + modelo liveness (≥ 0.5)
    alt Teléfono nuevo + register (app pasajero)
        AUTH->>DB: users (CLIENT, ACTIVE) + face_templates
    else Cuenta sin rostro (anteriores o restablecida)
        AUTH->>DB: face_templates (primer uso)
    else Cuenta con rostro
        AUTH->>AUTH: similitud(foto frontal, plantilla) ≥ 0.5
    end
    AUTH-->>APP: {access_token, refresh_token, user}
```

| Protección | Implementación | Valor (variable) |
|-----------|---------------|------------------|
| Reto de un solo uso | `face_ch:{id}` en Redis, ligado al teléfono | 180 s (`FACE_CHALLENGE_TTL_SECONDS`) |
| Prueba de vida activa | Foto frontal + cabeza girada, verificada en el servidor | ≤ 15° / Δ ≥ 18° (`FACE_FRONT_MAX_YAW`, `FACE_TURN_MIN_YAW`) |
| Misma persona en ambas fotos | Similitud entre descriptores | ≥ 0.4 (`FACE_SAME_PERSON_THRESHOLD`) |
| Modelo de vida / anti-suplantación | `liveness` (y `antispoof` opcional) de Human | ≥ 0.5 (`FACE_MIN_LIVENESS`; `FACE_MIN_REAL`=0 desactivado) |
| Coincidencia con la cuenta | Descriptor faceres de 1024 valores | ≥ 0.5 (`FACE_MATCH_THRESHOLD`) |
| Intentos | `face_fail:{userId}`; al límite `face_lock:{userId}` | 5 intentos → bloqueo 15 min (`FACE_MAX_ATTEMPTS`, `FACE_LOCK_SECONDS`) |
| Rate limit por IP | `face_rate:{ip}` + Kong 10/min en `/api/v1/auth` | 2 × `LOGIN_RATE_LIMIT_MAX` / ventana |
| Restablecer | Panel → Clientes/Conductores → «Rostro de acceso» (ADMIN, SUPER_ADMIN) | Borra plantilla y bloqueo (`user.face_reset`) |
| Datos biométricos | `face_templates` (descriptor + foto de registro) | Se borran al anonimizar la cuenta (`user.anonymized`) |

**Riesgos aceptados** (decisión de negocio: no pagar SMS):
- **El número de teléfono no se verifica.** Cualquiera puede registrarse con un número ajeno. Para
  conductores, el administrador compara la foto de registro del rostro con la cédula y la selfie KYC
  antes de aprobar.
- **Primer uso (TOFU):** las cuentas creadas antes de este cambio (o con rostro restablecido)
  registran el rostro de quien inicie sesión primero con ese número. Restablecer solo tras confirmar
  la identidad.
- La prueba de vida es básica (giro de cabeza + modelo liveness): frena fotos impresas y reenvíos,
  pero no un video o máscara elaborados. Para más seguridad: activar `FACE_MIN_REAL` tras medirlo con
  usuarios reales, o un proveedor de liveness certificado.
- Los umbrales se calibraron con imágenes de muestra (misma persona girada 0.57–0.64, personas
  distintas ≤ 0.42); conviene revisarlos con `login_attempts` (`FACE_MISMATCH`) en producción.

---

## 6A. Flujo de autenticación OTP (deshabilitado desde 2026-11-27: `OTP_SMS_ENABLED=false` → 410 `OTP_DISABLED`)

```mermaid
sequenceDiagram
    actor USR as Usuario (App Flutter)
    participant GW as API Gateway<br/>Kong :8000
    participant AUTH as auth-service<br/>NestJS :3001
    participant RED as Redis
    participant PG as PostgreSQL<br/>auth_db
    participant TWI as Twilio SMS
    participant USR_SVC as user-service<br/>NestJS :3002

    Note over USR,USR_SVC: Paso 1 — Solicitar OTP

    USR->>GW: POST /api/v1/auth/otp/send<br/>{phone: "+593991234567", country_code: "EC"}
    GW->>AUTH: POST /auth/otp/send

    AUTH->>AUTH: Valida formato E.164<br/>Valida country_code = EC
    AUTH->>RED: GET otp:rate:{phone}
    RED-->>AUTH: count = 2 (de max 5 en 1 hora)

    AUTH->>AUTH: Genera OTP de 6 dígitos<br/>crypto.randomInt(100000, 999999)

    AUTH->>RED: SET otp:{phone} {hash_sha256(otp)}<br/>EX 300 (5 min TTL)
    AUTH->>RED: SET otp:attempts:{phone} 0 EX 300
    AUTH->>RED: INCR otp:rate:{phone}<br/>EXPIRE otp:rate:{phone} 3600

    AUTH->>TWI: POST /Messages<br/>{To: "+593991234567",<br/>Body: "Tu código Ruky es: 483921.<br/>Válido por 5 minutos."}
    TWI-->>AUTH: 201 Created — {sid: SM_xxx}

    AUTH-->>GW: 200 OK — {message: "OTP enviado",<br/>expires_in: 300, phone_masked: "***4567"}
    GW-->>USR: OTP enviado a ***4567

    Note over USR,USR_SVC: Paso 2 — Verificar OTP

    USR->>GW: POST /api/v1/auth/otp/verify<br/>{phone: "+593991234567", otp: "483921",<br/>device_id: "flutter_abc", platform: "android"}
    GW->>AUTH: POST /auth/otp/verify

    AUTH->>RED: GET otp:attempts:{phone}
    RED-->>AUTH: attempts = 0 (de max 5)

    AUTH->>RED: GET otp:{phone}
    RED-->>AUTH: {hash_almacenado}

    AUTH->>AUTH: Compara sha256("483921") con hash_almacenado

    alt OTP correcto
        AUTH->>RED: DEL otp:{phone}
        AUTH->>RED: DEL otp:attempts:{phone}

        AUTH->>PG: SELECT * FROM users WHERE phone = '+593991234567'

        alt Usuario existe
            AUTH->>PG: UPDATE users SET last_login = NOW(),<br/>device_id = 'flutter_abc'
        else Usuario nuevo
            AUTH->>USR_SVC: POST /users<br/>{phone, device_id, platform, role: CLIENT}
            USR_SVC-->>AUTH: 201 Created — {user_id}
        end

        AUTH->>AUTH: Genera tokens:<br/>access_token: JWT RS256, exp 15min<br/>refresh_token: opaque UUID v4, exp 30 días

        AUTH->>PG: INSERT INTO refresh_tokens<br/>(token_hash, user_id, device_id,<br/>expires_at, family_id)

        AUTH-->>GW: 200 OK — {access_token, refresh_token,<br/>expires_in: 900, user: {id, phone, role}}
        GW-->>USR: Login exitoso + tokens

    else OTP incorrecto
        AUTH->>RED: INCR otp:attempts:{phone}
        AUTH-->>GW: 401 Unauthorized — RFC 7807<br/>{type: "otp_invalid", detail: "Código incorrecto.<br/>Te quedan 4 intentos."}
        GW-->>USR: Código incorrecto
    end

    Note over USR,USR_SVC: Paso 3 — Requests autenticados

    USR->>GW: GET /api/v1/bookings/my<br/>Headers: Authorization: Bearer {access_token}
    GW->>GW: Kong JWT plugin valida firma RS256,<br/>verifica exp, extrae user_id y role del payload
    GW->>AUTH: (headers inyectados) X-User-Id, X-User-Role
    Note right of GW: Kong inyecta headers internos<br/>con datos del JWT validado
```

### Estructura del JWT Access Token

```json
{
  "header": {
    "alg": "RS256",
    "typ": "JWT",
    "kid": "key-2024-01"
  },
  "payload": {
    "sub": "usr_abc123",
    "role": "CLIENT",
    "phone": "+593991234567",
    "device_id": "flutter_abc",
    "iat": 1700000000,
    "exp": 1700000900,
    "iss": "ruky-auth",
    "aud": "ruky-api"
  }
}
```

### Protecciones OTP

| Protección | Implementación | Valor |
|-----------|---------------|-------|
| TTL del OTP | Redis key con EXPIRE | 5 minutos |
| Máximo de intentos de verificación | Contador en Redis `otp:attempts:{phone}` | 5 intentos |
| Rate limit de envío | Contador en Redis `otp:rate:{phone}` | 5 OTPs/hora |
| Bloqueo por abuso | Tras 5 OTPs/hora, bloqueo de 1 hora | Key con TTL 3600s |
| Hashing del OTP | SHA-256 del código almacenado en Redis | No se almacena en texto plano |
| Longitud del OTP | 6 dígitos | 1,000,000 combinaciones posibles |

---

## 6B. Flujo de refresh token con rotación y detección de reuse

```mermaid
sequenceDiagram
    actor USR as Usuario (App Flutter)
    participant GW as API Gateway
    participant AUTH as auth-service
    participant PG as PostgreSQL<br/>auth_db

    Note over USR,PG: Refresh normal — access token expirado

    USR->>GW: POST /api/v1/auth/token/refresh<br/>{refresh_token: "rt_abc123"}
    GW->>AUTH: POST /auth/token/refresh

    AUTH->>PG: SELECT * FROM refresh_tokens<br/>WHERE token_hash = sha256('rt_abc123')<br/>AND revoked = false AND expires_at > NOW()
    PG-->>AUTH: {id: 1, user_id, family_id: "fam_xyz",<br/>generation: 3, revoked: false}

    AUTH->>AUTH: Token válido, no revocado

    AUTH->>PG: UPDATE refresh_tokens SET revoked = true,<br/>revoked_at = NOW(), replaced_by = 'new_id'<br/>WHERE id = 1

    AUTH->>AUTH: Genera nuevos tokens:<br/>new_access_token (JWT RS256, 15min)<br/>new_refresh_token (UUID v4, 30 días)

    AUTH->>PG: INSERT INTO refresh_tokens<br/>(token_hash: sha256(new_rt), user_id,<br/>family_id: "fam_xyz", generation: 4)

    AUTH-->>GW: 200 OK — {access_token: new_at,<br/>refresh_token: new_rt, expires_in: 900}
    GW-->>USR: Nuevos tokens

    Note over USR,PG: Detección de reuse — token robado

    USR->>GW: POST /api/v1/auth/token/refresh<br/>{refresh_token: "rt_abc123"}<br/>(token ya rotado en el paso anterior)
    GW->>AUTH: POST /auth/token/refresh

    AUTH->>PG: SELECT * FROM refresh_tokens<br/>WHERE token_hash = sha256('rt_abc123')
    PG-->>AUTH: {id: 1, revoked: true, family_id: "fam_xyz"}

    AUTH->>AUTH: Token REVOCADO detectado<br/>→ Posible robo de token

    AUTH->>PG: UPDATE refresh_tokens<br/>SET revoked = true, revoked_reason = 'family_compromised'<br/>WHERE family_id = 'fam_xyz' AND revoked = false

    Note over AUTH: Revoca TODOS los tokens de la familia.<br/>Fuerza re-login en todos los dispositivos<br/>que usaban esta cadena de tokens.

    AUTH->>PG: INSERT INTO security_events<br/>(user_id, event: 'refresh_token_reuse',<br/>ip, device_id, timestamp)

    AUTH-->>GW: 401 Unauthorized — RFC 7807<br/>{type: "token_reuse_detected",<br/>title: "Sesión comprometida",<br/>detail: "Se detectó uso de un token inválido.<br/>Por seguridad, debes iniciar sesión nuevamente."}
    GW-->>USR: Sesión revocada — re-login requerido
```

### Esquema de la tabla `refresh_tokens`

```sql
CREATE TABLE refresh_tokens (
    id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    token_hash    VARCHAR(64) NOT NULL UNIQUE,  -- SHA-256 del token
    user_id       UUID NOT NULL REFERENCES users(id),
    device_id     VARCHAR(255),
    family_id     UUID NOT NULL,                 -- cadena de rotación
    generation    INTEGER NOT NULL DEFAULT 1,
    revoked       BOOLEAN NOT NULL DEFAULT false,
    revoked_at    TIMESTAMPTZ,
    revoked_reason VARCHAR(50),                  -- 'rotation', 'logout', 'family_compromised'
    replaced_by   UUID REFERENCES refresh_tokens(id),
    expires_at    TIMESTAMPTZ NOT NULL,
    created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    ip_address    INET,
    user_agent    TEXT
);

CREATE INDEX idx_refresh_tokens_hash ON refresh_tokens(token_hash);
CREATE INDEX idx_refresh_tokens_family ON refresh_tokens(family_id) WHERE revoked = false;
CREATE INDEX idx_refresh_tokens_user ON refresh_tokens(user_id) WHERE revoked = false;
```

### Reglas de rotación

| Regla | Comportamiento |
|-------|---------------|
| Token válido, no revocado | Genera nuevo par (access + refresh), revoca el anterior |
| Token revocado por rotación | Revoca TODA la familia → re-login obligatorio |
| Token expirado | 401 estándar, sin revocar familia |
| Logout explícito | Revoca solo el token actual (no la familia) |
| Máximo de generaciones por familia | 1000 (previene acumulación infinita) |
| Limpieza de tokens expirados | Cron job diario: DELETE WHERE expires_at < NOW() - 7 days |

---

## 6C. Matriz de roles vs operaciones

| # | Operación | CLIENT | DRIVER | ADMIN | SUPER_ADMIN | SUPPORT |
|---|----------|--------|--------|-------|-------------|---------|
| 1 | Ver rutas disponibles | SI | SI | SI | SI | SI |
| 2 | Buscar rutas por ubicación | SI | SI | SI | SI | SI |
| 3 | Crear booking (ruta compartida) | SI | NO | NO | NO | NO |
| 4 | Crear booking (on-demand) | SI | NO | NO | NO | NO |
| 5 | Cancelar booking propio | SI | NO | NO | NO | NO |
| 6 | Ver mis bookings | SI | NO | SI | SI | SI |
| 7 | Ver booking de cualquier cliente | NO | NO | SI | SI | SI |
| 8 | Aceptar dispatch | NO | SI | NO | NO | NO |
| 9 | Rechazar dispatch | NO | SI | NO | NO | NO |
| 10 | Marcar pickup (recogida) | NO | SI | NO | NO | NO |
| 11 | Completar viaje | NO | SI | NO | NO | NO |
| 12 | Enviar posición GPS | NO | SI | NO | NO | NO |
| 13 | Cambiar estado online/offline | NO | SI | NO | NO | NO |
| 14 | Calificar al conductor | SI | NO | NO | NO | NO |
| 15 | Calificar al cliente | NO | SI | NO | NO | NO |
| 16 | Ver mi perfil | SI | SI | SI | SI | SI |
| 17 | Editar mi perfil | SI | SI | NO | NO | NO |
| 18 | Gestionar mis métodos de pago | SI | NO | NO | NO | NO |
| 19 | Ver historial de pagos propio | SI | SI | NO | NO | NO |
| 20 | Ver pagos de cualquier usuario | NO | NO | SI | SI | SI |
| 21 | Emitir reembolso | NO | NO | SI | SI | NO |
| 22 | Crear ruta (catalog) | NO | NO | SI | SI | NO |
| 23 | Editar/desactivar ruta | NO | NO | SI | SI | NO |
| 24 | Crear paradas en ruta | NO | NO | SI | SI | NO |
| 25 | Configurar horarios | NO | NO | SI | SI | NO |
| 26 | Configurar reglas de tarifa | NO | NO | SI | SI | NO |
| 27 | Ver dashboard operativo | NO | NO | SI | SI | SI |
| 28 | Ver reportes de ingresos | NO | NO | SI | SI | NO |
| 29 | Aprobar documentos de conductor | NO | NO | SI | SI | SI |
| 30 | Suspender conductor | NO | NO | SI | SI | SI |
| 31 | Suspender cliente | NO | NO | SI | SI | SI |
| 32 | Cancelar booking de cualquier usuario | NO | NO | SI | SI | SI |
| 33 | Gestionar admins (crear/editar) | NO | NO | NO | SI | NO |
| 34 | Gestionar roles de usuario | NO | NO | NO | SI | NO |
| 35 | Ver logs de auditoría | NO | NO | NO | SI | NO |
| 36 | Configurar parámetros del sistema | NO | NO | NO | SI | NO |
| 37 | Ver eventos de seguridad | NO | NO | NO | SI | NO |
| 38 | Exportar datos (reportes CSV) | NO | NO | SI | SI | NO |
| 39 | Responder disputas de rating | NO | NO | NO | NO | SI |
| 40 | Ver reportes de incidentes | NO | NO | SI | SI | SI |

### Implementación de autorización

**API Gateway (Kong):** Valida JWT y extrae `role` del payload. Inyecta `X-User-Id` y `X-User-Role` en headers internos.

**Servicios NestJS:** Guard de roles con decorador:
```typescript
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(Role.ADMIN, Role.SUPER_ADMIN)
@Post('routes')
async createRoute(@Body() dto: CreateRouteDto) { ... }
```

**Servicios Go:** Middleware de roles:
```go
func RequireRoles(roles ...string) fiber.Handler {
    return func(c *fiber.Ctx) error {
        userRole := c.Get("X-User-Role")
        for _, r := range roles {
            if r == userRole {
                return c.Next()
            }
        }
        return c.Status(403).JSON(RFC7807Error{
            Type:   "https://api.ruky.ec/errors/forbidden",
            Title:  "Acceso denegado",
            Status: 403,
        })
    }
}

app.Post("/api/v1/bookings", RequireRoles("CLIENT"), handler.CreateBooking)
```

---

## 6D. Rate limiting por endpoint

| Endpoint | Límite | Ventana | Scope | Respuesta al exceder |
|----------|--------|---------|-------|---------------------|
| `POST /auth/otp/send` | 5 | 1 hora | Por teléfono | 429 + `Retry-After: {seconds}` + `"Has excedido el límite de envío de códigos. Intenta en {minutes} minutos."` |
| `POST /auth/otp/verify` | 5 | 5 minutos | Por teléfono | 429 + `"Demasiados intentos. El código ha sido invalidado."` + Invalida OTP |
| `POST /auth/face/challenge` + `/auth/face/verify` | 2 × `LOGIN_RATE_LIMIT_MAX` (20) | 5 minutos | Por IP (+ Kong 10/min) | 429 `RATE_LIMITED` |
| `POST /auth/face/verify` (rostro no coincide) | 5 | 15 minutos de bloqueo | Por cuenta | 429 `FACE_LOCKED` + «contacta a soporte para restablecer tu rostro» |
| `POST /auth/token/refresh` | 10 | 1 minuto | Por user_id | 429 + `"Demasiadas solicitudes de refresh. Intenta en {seconds} segundos."` |
| `POST /bookings` | 10 | 1 minuto | Por user_id | 429 + `"Demasiadas reservas. Espera un momento."` |
| `POST /dispatch/request` | 5 | 1 minuto | Por user_id | 429 + `"Demasiadas solicitudes de viaje. Espera un momento."` |
| `POST /payments` | 5 | 1 minuto | Por user_id | 429 + `"Demasiadas operaciones de pago."` |
| `POST /ratings` | 10 | 10 minutos | Por user_id | 429 + `"Demasiadas calificaciones enviadas."` |
| `GET /routes` | 60 | 1 minuto | Por IP | 429 + `"Demasiadas consultas. Intenta en unos segundos."` |
| `GET /bookings/my` | 30 | 1 minuto | Por user_id | 429 + `Retry-After: 60` |
| `WS /location/ws` | 1 conexión | Permanente | Por driver_id | 403 + `"Ya existe una conexión activa para este conductor."` |
| `GET /location/drivers/nearby` | 30 | 1 minuto | Por service (interno) | 429 — circuit breaker activa fallback |
| `GET /dispatch/offers/me`, `GET /dispatch/trips/active` (Kong `dispatch-driver-poll`) | 120 | 1 minuto | **Por token** (`limit_by: header Authorization`) | 429 — la app reintenta en el siguiente ciclo (3 s) |
| Resto de `/api/v1/dispatch/*` (Kong `dispatch-routes`) | 30 | 1 minuto | Por IP | 429 |
| `POST /admin/routes` | 20 | 1 minuto | Por admin_id | 429 + `"Límite de operaciones administrativas alcanzado."` |
| `GET /admin/dashboard` | 30 | 1 minuto | Por admin_id | 429 + `Retry-After: 60` |
| `POST /notifications/send` | 100 | 1 minuto | Por service (interno) | 429 — encola para envío posterior |
| `*` (default) | 120 | 1 minuto | Por IP | 429 + `Retry-After: 60` |

### Implementación

Kong plugin `rate-limiting` con política Redis:
```yaml
plugins:
  - name: rate-limiting
    config:
      minute: 120          # default global
      policy: redis
      redis_host: redis
      redis_port: 6379
      redis_database: 1    # DB separada para rate limiting
      fault_tolerant: true  # si Redis falla, permite el request
      hide_client_headers: false
    # Headers de respuesta:
    # X-RateLimit-Limit: 120
    # X-RateLimit-Remaining: 119
    # X-RateLimit-Reset: 1700001000
```

Rate limiting específico por ruta se configura como plugin de ruta en Kong, sobrescribiendo el global.

### Respuesta estándar 429

```json
{
  "type": "https://api.ruky.ec/errors/rate-limited",
  "title": "Too Many Requests",
  "status": 429,
  "detail": "Has excedido el límite de 5 solicitudes por hora para este endpoint.",
  "instance": "/api/v1/auth/otp/send",
  "retry_after": 1823
}
```

Headers:
```
HTTP/1.1 429 Too Many Requests
Retry-After: 1823
X-RateLimit-Limit: 5
X-RateLimit-Remaining: 0
X-RateLimit-Reset: 1700002823
Content-Type: application/problem+json
```

---

## 6E. Estrategia PII (Información Personal Identificable)

### Clasificación de datos PII

| Dato | Clasificación | Servicio que lo almacena | Sensibilidad |
|------|--------------|-------------------------|-------------|
| Número de teléfono | PII directa | auth-service, user-service | Alta |
| Nombre completo | PII directa | user-service | Media |
| Email | PII directa | user-service | Media |
| Foto de perfil | PII directa | user-service (URL S3) | Baja |
| Cédula / documento de identidad | PII sensible | user-service (conductores) | Muy alta |
| Fotos de documentos (licencia, matrícula) | PII sensible | user-service (URLs S3) | Muy alta |
| Coordenadas GPS del cliente | PII indirecta | location-service, booking-service | Alta |
| Historial de viajes | PII indirecta | booking-service | Alta |
| Método de pago (token) | PII financiera | payment-service | Muy alta |
| Dirección IP | PII indirecta | auth-service (logs) | Media |
| Device ID | PII indirecta | auth-service | Baja |

### Qué datos se anonimizan, cuándo y cómo

| Dato | Cuándo se anonimiza | Cómo se anonimiza | Retención original |
|------|---------------------|--------------------|--------------------|
| Coordenadas GPS (tracking) | 90 días después del viaje | Reducción de precisión: truncar a 2 decimales (~1.1km de resolución) | 90 días a precisión completa |
| Historial de viajes detallado | 1 año después del viaje | Eliminar origin/destination exactos, conservar solo ruta y distancia | 1 año completo |
| Logs con IP y device_id | 30 días | Eliminar últimos 2 octetos de IP (`192.168.x.x` → `192.168.0.0`) | 30 días |
| Cédula / docs de conductor | Al desactivar cuenta + 2 años | Eliminar imagen, conservar solo hash del número de documento | 2 años post-desactivación |
| Teléfono (cuenta desactivada) | 30 días post-desactivación | Hash SHA-256 con salt (para prevenir re-registro con deuda pendiente) | 30 días post-desactivación |
| Tokens de pago | Al eliminar método de pago | Eliminación completa del token en payment-service + solicitud de eliminación al gateway | Inmediata |
| Nombre y email (cuenta desactivada) | 30 días post-desactivación | Reemplazo con `"Usuario eliminado #{hash[0:8]}"` | 30 días |

### Implementación técnica

**Proceso de anonimización:** Cron job diario ejecutado por un worker dedicado `pii-cleanup-worker`:

```sql
-- Reducir precisión GPS después de 90 días
UPDATE gps_points
SET position = ST_SnapToGrid(position, 0.01)
WHERE created_at < NOW() - INTERVAL '90 days'
  AND anonymized = false;

UPDATE gps_points
SET anonymized = true
WHERE created_at < NOW() - INTERVAL '90 days'
  AND anonymized = false;
```

**Derecho al olvido (eliminación de cuenta):**

1. Cliente solicita eliminación de cuenta desde la app.
2. user-service marca la cuenta como `deletion_requested_at = NOW()`.
3. Periodo de gracia de 7 días (el usuario puede cancelar la eliminación).
4. Después de 7 días, worker ejecuta:
   - auth-service: revoca todos los refresh tokens, anonimiza teléfono.
   - user-service: anonimiza nombre, email, elimina foto y documentos de S3.
   - booking-service: anonimiza origen/destino de viajes históricos.
   - payment-service: elimina tokens de pago, conserva registros financieros anonimizados (requerido por regulación tributaria ecuatoriana).
   - rating-service: anonimiza calificaciones dadas (conserva las recibidas por conductores activos como "Usuario eliminado").
   - location-service: trunca coordenadas GPS a baja precisión.
   - notification-service: elimina device tokens.

**Cifrado en reposo:**
- PostgreSQL: `pgcrypto` para campos sensibles (cédula, teléfono en user-service).
- Almacenamiento de documentos: S3 con server-side encryption (SSE-S3).
- Redis: no almacena PII persistente (solo cache con TTL y geo-index efímero).

**Cifrado en tránsito:**
- TLS 1.3 obligatorio entre todos los componentes.
- mTLS entre servicios dentro del cluster K8s (via service mesh o Kong mutual TLS plugin).
- Certificados gestionados por cert-manager con Let's Encrypt en producción.

**Auditoría de acceso a PII:**
```sql
CREATE TABLE pii_access_log (
    id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id     UUID NOT NULL,       -- usuario cuyos datos se accedieron
    accessed_by UUID NOT NULL,       -- admin/support que accedió
    resource    VARCHAR(100) NOT NULL, -- 'phone', 'document', 'trip_history'
    action      VARCHAR(20) NOT NULL,  -- 'view', 'export', 'anonymize'
    ip_address  INET,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
```

Todo acceso a PII por roles ADMIN, SUPER_ADMIN, y SUPPORT se registra automáticamente en esta tabla via middleware.

[ASUMIDO: Los periodos de retención están alineados con la Ley Orgánica de Protección de Datos Personales de Ecuador (LOPDP, vigente desde 2023). Los periodos exactos deberán validarse con asesoría legal antes de producción.]
