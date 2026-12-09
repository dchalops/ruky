# Ruky - Manual de Usuario

## Plataforma de Transporte - Quito, Ecuador

---

> Actualizado al **2026-11-19**. Qué cambió y cuándo: [`../CHANGELOG.md`](../CHANGELOG.md).

## Tabla de Contenidos

- [Parte 1: App Pasajero (Ruky)](#parte-1-app-pasajero-ruky)
- [Parte 2: App Conductor (Ruky Conductor)](#parte-2-app-conductor-ruky-conductor)
- [Parte 3: Panel Administrativo (Admin Web)](#parte-3-panel-administrativo-admin-web)

---

# Parte 1: App Pasajero (Ruky)

## 1.1 Pantalla de Inicio (Splash)

```
┌─────────────────────────┐
│                         │
│                         │
│                         │
│        🚌 (80px)        │
│                         │
│        R U K Y          │
│    Tu ruta, tu viaje    │
│                         │
│                         │
│                         │
└─────────────────────────┘
  Fondo: Color primario azul
```

**Que hace**: Se muestra 1.5 segundos mientras verifica si el usuario tiene sesion activa.

- Si tiene sesion → va a **Inicio**
- Si no tiene sesion y ya vio onboarding → va a **Login**
- Si es primera vez → va a **Onboarding**

---

## 1.2 Onboarding (3 pantallas deslizables)

```
┌─────────────────────────┐
│                 Saltar > │
│                         │
│      🛡️ (120px)         │
│                         │
│    Viaja con seguridad  │
│                         │
│  Monitoreo en tiempo    │
│  real de tu viaje con   │
│  conductor verificado   │
│                         │
│       ● ○ ○             │
│              [→]        │
└─────────────────────────┘
```

**3 slides**:
1. **Seguridad** (icono escudo) - "Viaja con seguridad"
2. **Facilidad** (icono touch) - "Reserva en segundos"
3. **GPS** (icono ubicacion) - "Seguimiento en vivo"

**Indicadores**: 3 puntos animados en la parte inferior. El punto activo se expande a 24px.

**Acciones**:
- Boton "Saltar" (esquina superior derecha)
- FAB con flecha (siguiente) o check (ultimo slide)
- Al finalizar → **Permisos**

---

## 1.3 Permisos

```
┌─────────────────────────┐
│                         │
│  ┌───────────────────┐  │
│  │ 📍 Ubicacion      │  │
│  │ Necesitamos tu    │  │
│  │ ubicacion para... │  │
│  │          [Permitir]│  │
│  └───────────────────┘  │
│                         │
│  ┌───────────────────┐  │
│  │ 🔔 Notificaciones │  │
│  │ Te avisaremos     │  │
│  │ sobre tu viaje... │  │
│  │          [Permitir]│  │
│  └───────────────────┘  │
│                         │
│  [    Continuar     ]   │
└─────────────────────────┘
```

**Que muestra**: 2 tarjetas solicitando permisos del sistema.
- Al otorgar permiso, aparece un check verde ✅
- Boton "Continuar" → **Login**

---

## 1.4 Login (Telefono)

```
┌─────────────────────────┐
│                         │
│                         │
│   Iniciar sesion        │
│                         │
│   Ingresa tu numero     │
│   de celular para       │
│   continuar             │
│                         │
│   ┌─────────────────┐   │
│   │ +593 09XXXXXXXX │   │
│   └─────────────────┘   │
│                         │
│                         │
│                         │
│   [   Continuar     ]   │
└─────────────────────────┘
```

**Validacion**: Acepta numeros ecuatorianos (09XXXXXXXX, 10 digitos).
Error en rojo si el formato es invalido.

---

## 1.5 Verificacion facial (reemplaza al codigo por SMS)

```
┌─────────────────────────┐
│  ←                      │
│  Verifica que eres tu   │
│  Mira a la camara para  │
│  iniciar sesion.        │
│                         │
│       ╭─────────╮       │
│      │  camara  │       │
│      │ frontal  │       │
│       ╰─────────╯       │
│  ● De frente  ○ Gira    │
│                         │
│  Ahora gira la cabeza   │
│  lentamente hacia un    │
│  lado                   │
└─────────────────────────┘
```

**Sin codigos por SMS.** La app abre la camara frontal y guia dos capturas automaticas:
1. **De frente**: un solo rostro, mirando a la camara, ojos abiertos y cerca del telefono.
2. **Gira la cabeza** hacia un lado (prueba de vida).

- **Numero nuevo**: el titulo es «Crea tu cuenta con tu rostro»; la captura crea la cuenta → **Completar Perfil**.
- **Cuenta sin rostro registrado** (cuentas anteriores o rostro restablecido): «Registra tu rostro»; se guarda y entra.
- **Cuenta con rostro**: debe coincidir con el registrado → **Inicio** (o **Completar Perfil** si falta el nombre).
- Si no coincide: «El rostro no coincide… Te quedan N intentos». Tras **5 intentos** la cuenta queda bloqueada **15 minutos**;
  soporte puede **restablecer el rostro** desde el panel (Clientes/Conductores → detalle → «Rostro de acceso»).
- Problemas de captura (sin rostro, dos personas, muy lejos, sin giro) muestran el motivo y no cuentan como intento.
- La primera vez Android pide el **permiso de camara**; si se niega, la pantalla ofrece «Abrir ajustes».

---

## 1.6 Completar Perfil

```
┌─────────────────────────┐
│                         │
│  Completa tu perfil     │
│                         │
│  ┌─────────────────┐   │
│  │ Nombre *        │   │
│  └─────────────────┘   │
│  ┌─────────────────┐   │
│  │ Apellido *      │   │
│  └─────────────────┘   │
│  ┌─────────────────┐   │
│  │ Email (opcional)│   │
│  └─────────────────┘   │
│                         │
│  [     Guardar     ]   │
└─────────────────────────┘
```

---

## 1.7 Inicio (Home) - Rutas Cercanas

```
┌─────────────────────────┐
│  Rutas cercanas      🔍 │
│─────────────────────────│
│  ┌───────────────────┐  │
│  │ [EC] Ecovia       │  │
│  │     12 paradas    │  │
│  │           $0.35   │  │
│  └───────────────────┘  │
│  ┌───────────────────┐  │
│  │ [TB] Trolebus     │  │
│  │     18 paradas    │  │
│  │           $0.35   │  │
│  └───────────────────┘  │
│  ┌───────────────────┐  │
│  │ [MQ] MetroQ       │  │
│  │     15 paradas    │  │
│  │           $0.45   │  │
│  └───────────────────┘  │
│─────────────────────────│
│ 🏠   📜   🔔   👤     │
└─────────────────────────┘
  Inicio Viajes Alertas Perfil
```

**Que muestra**: Lista de rutas disponibles con pull-to-refresh.
- Cada tarjeta: insignia de ruta, nombre, numero de paradas, precio
- Barra de navegacion inferior con 4 tabs:
  - **Inicio**: Rutas cercanas
  - **Viajes**: Historial
  - **Alertas**: Notificaciones (con badge de no leidas)
  - **Perfil**: Cuenta del usuario

---

## 1.8 Buscar Rutas

```
┌─────────────────────────┐
│  ← [Buscar rutas...  x]│
│─────────────────────────│
│  ┌───────────────────┐  │
│  │ [EC] Ecovia    >  │  │
│  │      $0.35        │  │
│  └───────────────────┘  │
│  ┌───────────────────┐  │
│  │ [TB] Trolebus  >  │  │
│  │      $0.35        │  │
│  └───────────────────┘  │
│                         │
│                         │
└─────────────────────────┘
```

- Busqueda con autocompletado (minimo 2 caracteres)
- Resultados en tiempo real
- Tap en resultado → **Detalle de Ruta**

---

## 1.9 Detalle de Ruta

```
┌─────────────────────────┐
│  ← Detalle de ruta      │
│┌───────────────────────┐│
││      🗺️ MAPA          ││
││    (250px altura)      ││
│└───────────────────────┘│
│                         │
│  Ecovia                 │
│  Transporte publico     │
│  Horario: 05:30 - 22:00│
│                         │
│  Precio: $0.35          │
│                         │
│  Paradas:               │
│  ◉ Terminal Rio Coca    │
│  │  Ref: Av. Rio Coca   │
│  ○ La Y                 │
│  │  Ref: Av. 10 Agosto  │
│  ○ El Ejido             │
│  │                      │
│  ◉ Terminal Quitumbe    │
│     Ref: Av. Condor Nan │
│                         │
│  [   Reservar asiento  ]│
└─────────────────────────┘
```

**Elementos**:
- Mapa con la ruta trazada (250px)
- Nombre, categoria, horario, precio
- Timeline visual de paradas con iconos y conectores
- Boton "Reservar asiento" → **Paso 1 de Reserva**

---

## 1.10 Flujo de Reserva (4 pasos)

### Paso 1: Seleccionar parada de subida

```
┌─────────────────────────┐
│  ← Reservar asiento 1/4 │
│                         │
│  Selecciona parada      │
│  de subida              │
│                         │
│  ○ Terminal Rio Coca    │
│  ● La Y            ◄── │
│  ○ El Ejido             │
│  ○ La Marin             │
│                         │
│                         │
│  [    Siguiente     ]   │
└─────────────────────────┘
```

### Paso 2: Seleccionar parada de bajada

```
┌─────────────────────────┐
│  ← Reservar asiento 2/4 │
│                         │
│  Selecciona parada      │
│  de bajada              │
│                         │
│  ○ El Ejido             │
│  ○ La Marin             │
│  ● Quitumbe         ◄──│
│                         │
│  [    Siguiente     ]   │
└─────────────────────────┘
```

Solo muestra paradas posteriores a la de subida.

### Paso 3: Seleccionar horario

```
┌─────────────────────────┐
│  ← Reservar asiento 3/4 │
│                         │
│  Selecciona horario     │
│                         │
│  ┌───────────────────┐  │
│  │ ● 06:30           │  │
│  │   3 asientos      │  │
│  │   Placa: ABC-123  │  │
│  └───────────────────┘  │
│  ┌───────────────────┐  │
│  │ ○ 07:00           │  │
│  │   1 asiento       │  │
│  └───────────────────┘  │
│  ┌───────────────────┐  │
│  │ ○ 07:30  (Lleno)  │  │
│  │   0 asientos      │  │
│  └───────────────────┘  │
│                         │
│  [    Siguiente     ]   │
└─────────────────────────┘
```

Horarios sin asientos aparecen deshabilitados en gris.

### Paso 4: Unidad, asientos y confirmación

```
┌─────────────────────────┐
│  ← Reservar asiento 4/4 │
│  ┌───────────────────┐  │
│  │ 🚗 Toyota Corolla  │  │   ← unidad que tomó el horario
│  │ PBA-1234 · Juan P. │  │     (foto, placa, conductor ⭐)
│  └───────────────────┘  │
│   ┌──┬──┐               │
│   │🧑│①│  copiloto      │   ← dibujo del auto (5 asientos)
│   ├──┼──┼──┐            │     o van (7 asientos)
│   │②│③│④│  traseros   │     libre / ocupado / elegido
│   └──┴──┴──┘            │
│  Asientos elegidos: 2   │
│  Precio/asiento: $2.50  │
│  Total:          $5.00  │
│  Método de pago: 💵     │
│  [    Confirmar     ]   │
└─────────────────────────┘
```

- **Unidades por postulación:** solo aparecen los carros cuyos conductores tomaron ese horario;
  se elige la unidad y los asientos libres (la cantidad de pasajeros = asientos elegidos).
- **Sin unidades todavía:** se reserva un puesto en la *bolsa de espera* (sin elegir asiento ni
  ver el carro). Cuando un conductor toma el horario, el sistema asigna asiento y avisa por push.
- **Mínimo de pasajeros (3):** si 3 h antes no se completa, el conductor decide si realiza el
  viaje; si no sale, la reserva se cancela sin costo y el pasajero recibe el aviso al menos 15 min antes.
- **Tarifa:** fija por asiento de la ruta (p. ej. $2.50 × asientos).
- Un carro con cupo se puede reservar a cualquier hora mientras no haya pasado la parada de subida.

---

## 1.11 Confirmacion de Reserva

```
┌─────────────────────────┐
│                         │
│                         │
│         ✅ (96px)       │
│                         │
│   Reserva confirmada    │
│                         │
│   Numero de reserva:    │
│   BK-20240315-001       │
│                         │
│  [  Ir a seguimiento ]  │
│                         │
│     Ir al inicio        │
│                         │
└─────────────────────────┘
```

---

## 1.12 Seguimiento en Vivo

```
┌─────────────────────────┐
│ ⬅️              🆘      │
│┌───────────────────────┐│
││                       ││
││     🗺️ MAPA           ││
││   (pantalla completa) ││
││                       ││
││     🚌 ← conductor    ││
││                       ││
│└───────────────────────┘│
│┌───────────────────────┐│
││ 🚗 Conductor en camino ││
││                       ││
││ Llegada estimada:     ││
││ 5 minutos             ││
│└───────────────────────┘│
└─────────────────────────┘
```

**Estados del viaje** (cambia el panel inferior):
1. **Conductor en camino** - Icono azul de auto
2. **Conductor llego** - Icono amarillo de pin
3. **Viaje iniciado** - Icono verde de play
4. **Viaje completado** - Icono verde de check + boton "Ir al inicio"

- Boton SOS (rojo, esquina superior derecha) siempre visible
- Mapa a pantalla completa con marcador del conductor

---

## 1.13 Historial de Viajes (pestaña Viajes)

```
┌──────────────────────────────┐
│  Historial de viajes  🔽 🗓  │
│ [🚌 Rutas compartidas][🚕 Carreras (taxi)] │
│──────────────────────────────│
│ En curso y programadas       │
│ ┌──────────────────────────┐ │
│ │📅 Carrera privada ·      │ │
│ │   Programada  vie 20 nov 11:45│
│ │ Iñaquito → Mitad del Mundo│ │
│ │ $19.92                 › │ │
│ └──────────────────────────┘ │
│ Historial                    │
│ ┌──────────────────────────┐ │
│ │🚕 19 nov 2026 · 13:46 [Completada]│
│ │ 🟢 Cumbayá  🔴 Tumbaco    │ │
│ │ 8.9 km            $7.46  │ │
│ └──────────────────────────┘ │
│ ┌──────────────────────────┐ │
│ │🚕 19 nov · 13:30 [Sin conductor disponible]│
│ └──────────────────────────┘ │
│──────────────────────────────│
│  🏠   📜   🔔   👤          │
└──────────────────────────────┘
```

**Pestaña Rutas compartidas:** reservas de rutas con filtros (Todos / Completados / Confirmados /
Cancelados) y rango de fechas. Badges: COMPLETADO verde, CONFIRMADO azul, CANCELADO rojo.
Las reservas de viajes que el conductor nunca inició se cancelan solas (reembolso total).

**Pestaña Carreras (taxi):**
- *En curso y programadas*: buscando conductor, asignadas, en viaje y programadas.
- *Historial*: últimas 50 carreras terminadas con fecha (hora de Quito), origen → destino,
  distancia, monto y estado: **Completada**, **Sin conductor disponible**, **Cancelada por ti**,
  **Cancelada por el conductor** (con el cargo si lo hubo).
- Tocar una carrera abre su detalle (seguimiento, o resumen con **Calificar** si está completada).
- Se actualiza sola cada 20 s y deslizando hacia abajo.

---

## 1.14 Detalle del Viaje

```
┌─────────────────────────┐
│  ← Detalle del viaje    │
│┌───────────────────────┐│
││      🗺️ MAPA (200px)  ││
│└───────────────────────┘│
│  Ecovia     [COMPLETADO]│
│                         │
│  🟢 Subida: La Y        │
│  🔴 Bajada: Quitumbe    │
│  👤 Conductor: Juan P.  │
│  🚗 Placa: ABC-123      │
│  🕐 Salida: 06:30       │
│  📅 15/03/2024          │
│                         │
│  ── Recibo ──────────── │
│  Pasajeros:    2        │
│  Tarifa base:  $0.35    │
│  Plataforma:   $0.05    │
│  Total:        $0.75    │
│                         │
│  ⭐ Califica este viaje  │
│                         │
└─────────────────────────┘
```

---

## 1.15 Calificacion

```
┌─────────────────────────┐
│  ← Calificar viaje      │
│                         │
│  Como fue tu viaje?     │
│                         │
│     ★ ★ ★ ★ ☆          │
│       "Bueno"           │
│                         │
│  Comentario (opcional)  │
│  ┌─────────────────┐   │
│  │ El conductor fue │   │
│  │ muy amable...    │   │
│  └─────────────────┘   │
│              235/500    │
│                         │
│  Propina al conductor   │
│  [$1] [$2] [$5] [Otro]  │
│                         │
│  [     Enviar      ]   │
└─────────────────────────┘
```

- 5 estrellas interactivas con animacion de escala
- Labels: Muy malo / Malo / Regular / Bueno / Excelente
- Comentario opcional (max 500 caracteres)
- Propina con montos predefinidos

---

## 1.16 Perfil

```
┌─────────────────────────┐
│  Mi perfil              │
│                         │
│      [👤 Foto]          │
│      ✏️                  │
│   Juan Perez            │
│   +593 991234567        │
│   juan@email.com        │
│                         │
│  ┌───────────────────┐  │
│  │ ✏️ Editar perfil   >│  │
│  │ 🆘 Contactos emerg >│  │
│  │ ⭐ Ubicaciones fav  >│  │
│  │ 💳 Metodos de pago  >│  │
│  │ 📜 Historial viajes >│  │
│  │ 🔔 Notificaciones   >│  │
│  │ 💬 Soporte          >│  │
│  └───────────────────┘  │
│  ┌───────────────────┐  │
│  │ 🚪 Cerrar sesion    │  │
│  │ 🗑️ Eliminar cuenta  │  │
│  └───────────────────┘  │
│─────────────────────────│
│ 🏠   📜   🔔   👤     │
└─────────────────────────┘
```

---

## 1.17 Viaje Privado (carrera de taxi)

En **Inicio**, la tarjeta *Carrera privada* tiene dos botones: **Pedir ahora** y **Programar**.
Encima aparece *Tus carreras privadas (N)* con las carreras en curso o programadas.

### Solicitar

```
┌─────────────────────────┐
│ ⬅️        🗺️ MAPA       │
│┌───────────────────────┐│
││ Viaje privado          ││
││ 📍 Origen (GPS o mapa) ││
││ 📌 ¿A dónde vas?       ││
││ [⚡ Ahora] [📅 Programar]││
││ ⚠ Ahora no hay conductores││
││ cerca. Si confirmas,   ││
││ seguiremos buscando    ││
││ hasta 5 minutos…       ││
││ $7.53 · 9.0 km         ││
││ [   Confirmar   ]      ││
│└───────────────────────┘│
└─────────────────────────┘
```

- Origen y destino por búsqueda de direcciones o **Elegir en el mapa**.
- **Programar:** fecha y hora entre 30 min y 7 días; tarifa calculada para esa hora.
- Si no hay conductores cerca la carrera **se registra igual** y sigue buscando el tiempo que
  configure el administrador (por defecto 5 min), ampliando la zona.

### Buscando conductor

```
┌─────────────────────────┐
││    🚕 (pulsando)       ││
││ Buscando conductor...  ││
││ Tu carrera quedó       ││
││ registrada. Buscamos   ││
││ durante unos minutos   ││
││ ampliando la zona; si  ││
││ ningún conductor acepta,││
││ se cancela sola sin    ││
││ costo y te avisamos.   ││
││ [ Cancelar búsqueda ]  ││
└─────────────────────────┘
```

### Programada

Tarjeta *Carrera programada* con la hora de recogida (hora de Quito), origen, destino y tarifa;
**Cancelar carrera programada** sin costo. Si un conductor la toma por adelantado llega el push
«Tu carrera programada ya tiene conductor»; si la libera, «Buscaremos otro conductor».

### Conductor asignado → En viaje → Completado

- **Asignado**: info del conductor + vehículo; **Conductor llegó**: banner verde.
- **En viaje**: ETA, distancia, llamar, SOS.
- **Completado**: resumen con tarifa + **Calificar** (con propina opcional).
- **Cancelado**: motivo (p. ej. «ningún conductor la aceptó a tiempo. No se te cobró nada»).
- La flecha atrás siempre tiene salida; el seguimiento se puede reabrir desde Inicio o Viajes.

---

## 1.18 Notificaciones

```
┌─────────────────────────┐
│  Notificaciones    ✉️ all│
│─────────────────────────│
│  ┌───────────────────┐  │
│  │ 🔔 Tu viaje sale   │  │
│  │ en 30 minutos      │  │
│  │              hace 5m│  │
│  └───────────────────┘  │
│  ┌───────────────────┐  │
│  │ ✅ Reserva         │  │
│  │ confirmada BK-001  │  │
│  │            hace 2h │  │
│  └───────────────────┘  │
│                         │
│─────────────────────────│
│ 🏠   📜   🔔   👤     │
└─────────────────────────┘
```

- Notificaciones no leidas con fondo resaltado
- Deslizar para marcar como leida
- Iconos por canal: push, SMS, email, in-app

---

## 1.19 Soporte

```
┌─────────────────────────┐
│  ← Soporte              │
│                         │
│  Preguntas frecuentes   │
│  ┌───────────────────┐  │
│  │ ▸ Como reservo?   │  │
│  │ ▸ Politica cancel.│  │
│  │ ▸ Si no llega...  │  │
│  │ ▸ Pago en efectivo│  │
│  └───────────────────┘  │
│                         │
│  Necesitas mas ayuda?   │
│  [💬 Contactar soporte] │
│  [📋 Ver mis tickets  ] │
│                         │
└─────────────────────────┘
```

- FAQs expandibles (tap para ver respuesta)
- Formulario para nuevo ticket con asunto y descripcion

---

## 1.20 Sin Conexion

```
┌─────────────────────────┐
│                         │
│                         │
│      📶 (80px, gris)   │
│                         │
│    Sin conexion         │
│                         │
│  Verifica tu conexion   │
│  a internet e intenta   │
│  de nuevo.              │
│                         │
│  [🔄 Reintentar]       │
│                         │
└─────────────────────────┘
  Overlay semitransparente
  sobre toda la app
```

Se detecta automaticamente y se oculta al recuperar conexion.

---

# Parte 2: App Conductor (Ruky Conductor)

## 2.1 Splash

```
┌─────────────────────────┐
│                         │
│                         │
│        🚌 (80px)        │
│                         │
│   Ruky Conductor        │
│                         │
│      ⏳ (spinner)       │
│                         │
└─────────────────────────┘
  Fondo: Verde primario
```

Verifica sesion → Si aprobado: **Home** / Si pendiente: **KYC Pendiente** / Sin sesion: **Login**

---

## 2.2 Login Conductor

```
┌─────────────────────────┐
│                         │
│        🚌 (64px)        │
│   Ruky Conductor        │
│                         │
│  Ingresa tu numero de   │
│  celular para comenzar  │
│                         │
│  ┌─────────────────┐   │
│  │ +593 09XXXXXXXX │   │
│  └─────────────────┘   │
│                         │
│  [    Continuar     ]  │
└─────────────────────────┘
```

---

## 2.3 Verificacion facial (Conductor)

```
┌─────────────────────────┐
│  ←                      │
│  Registra tu rostro     │
│  Desde ahora iniciaras  │
│  sesion con tu rostro.  │
│  Ruky lo comparara con  │
│  tu cedula.             │
│       ╭─────────╮       │
│      │  camara  │       │
│       ╰─────────╯       │
│  ● De frente  ○ Gira    │
└─────────────────────────┘
```

Igual que el pasajero (1.5): captura de frente + giro de cabeza, 5 intentos y bloqueo de 15 minutos.
Diferencias: el conductor **no puede crear la cuenta** desde la app (numero no registrado → «Este numero
no esta registrado como conductor. Contacta a Ruky para darte de alta.»). El primer inicio de sesion
registra el rostro; el administrador ve esa foto en Conductores → detalle → «Rostro de acceso» y la
compara con la cedula y la selfie KYC antes de aprobarlo.

---

## 2.4 KYC Pendiente

```
┌─────────────────────────┐
│  ← Verificacion pend.  🔄│
│                         │
│      ⏳ (80px, naranja) │
│                         │
│  Verificacion en        │
│  proceso                │
│                         │
│  Estamos verificando    │
│  tus documentos. Este   │
│  proceso puede tomar    │
│  hasta 48 horas.        │
│                         │
│  [📄 Ver documentos  ] │
│                         │
│    Cerrar sesion        │
└─────────────────────────┘
```

**Si rechazado**: Icono rojo ❌, titulo "Documentos rechazados", boton "Subir documentos nuevamente"

---

## 2.5 Subir Documentos

```
┌─────────────────────────┐
│  ← Documentos           │
│─────────────────────────│
│  ┌───────────────────┐  │
│  │ ✅ Licencia de    │  │
│  │    conducir       │  │
│  │    Aprobado       │  │
│  └───────────────────┘  │
│  ┌───────────────────┐  │
│  │ ⏳ Cedula de      │  │
│  │    identidad      │  │
│  │    Pendiente      │  │
│  └───────────────────┘  │
│  ┌───────────────────┐  │
│  │ ❌ Seguro         │📷│
│  │    vehicular      │  │
│  │    Rechazado      │  │
│  │    Imagen borrosa │  │
│  └───────────────────┘  │
│  ┌───────────────────┐  │
│  │ ⬆️ Antecedentes   │📷│
│  │    penales        │  │
│  │    Sin subir      │  │
│  └───────────────────┘  │
└─────────────────────────┘
```

**6 tipos de documentos**:
1. Licencia de conducir
2. Cedula de identidad
3. Matricula vehicular
4. Seguro vehicular
5. Antecedentes penales
6. Foto de perfil

**Estados con colores**:
- ✅ Verde: Aprobado
- ⏳ Naranja: Pendiente
- ❌ Rojo: Rechazado (muestra razon)
- ⬆️ Gris: Sin subir

Boton de camara para documentos no aprobados. Max 5MB por imagen.

---

## 2.6 Home del Conductor

```
┌──────────────────────────────┐
│ [J] ● En línea  [⏻ EN LÍNEA] │
│        🗺️ MAPA (fondo)        │
│ ┌──────────────────────────┐ │
│ │📅 Carreras privadas     › │ │  ← «¡Te solicitan una carrera
│ │ En línea: las inmediatas  │ │     ahora!» si hay una oferta
│ │ te aparecen solas         │ │
│ │ 2 programada(s) disponible(s)│
│ └──────────────────────────┘ │
│ ┌────────────┐┌────────────┐ │
│ │💰 $0.00    ││🚌 0        │ │
│ │Ganado hoy  ││Viajes hoy  │ │
│ └────────────┘└────────────┘ │
│ ┌──────────────────────────┐ │
│ │🚌 Siguiente viaje  18:00 │ │
│ │ Naciones Unidas → Mitad…  │ │
│ │ 1/4 pasajeros             │ │
│ └──────────────────────────┘ │
│ 🏠  🛣️  🕑  💲  👤          │
└──────────────────────────────┘
 Inicio Rutas Mis viajes Ganancias Perfil
```

- **CONECTAR / EN LÍNEA:** pide permiso de ubicación y arranca el GPS en segundo plano. Si algo
  falla se muestra el motivo. Al reabrir la app, si el conductor estaba en línea el GPS se reinicia solo.
- **Cuenta bloqueada** (suscripción impaga o bloqueo administrativo): todas las pestañas salvo
  Perfil muestran «Tu aplicación está deshabilitada» con el motivo y el mensaje del administrador.
- **Carreras privadas:** resumen y acceso a la pantalla de carreras (2.10).

---

## 2.7 Rutas (tomar horarios de rutas compartidas)

```
┌──────────────────────────────┐
│ Rutas disponibles            │
│ [Hoy] [Mañana] [Sáb 21] …    │
│ 👥 Con pasajeros esperando   │
│ ┌──────────────────────────┐ │
│ │ 17:30 → 18:15      MM-01 │ │
│ │ Naciones Unidas → Mitad…  │ │
│ │ 👥 2 esperando ⚑ Mínimo 3 │ │
│ │ [ 🛣️ Tomar ruta ]          │ │
│ │ ⓘ Toma tardía: bajo tu   │ │
│ │   responsabilidad…        │ │
│ └──────────────────────────┘ │
└──────────────────────────────┘
```

- Hoy solo horarios futuros; días siguientes, todos. Se puede tomar hasta la hora de salida.
- Al tomar un horario se asignan los pasajeros en espera. Si 3 h antes no se llega al mínimo
  (3), se pregunta al conductor si igual la realiza (**Sí, la realizo** / **No, cancelar**).
- **Retirarme** solo si no tiene pasajeros. **Mis viajes** lista los viajes asignados.

---

## 2.8 Ejecucion de Viaje

> Cada pasajero aparece con **nombre** (nombre + inicial del apellido), foto o iniciales, **asiento** y paradas de subida/bajada. La ruta se puede **iniciar desde 15 min antes** de la salida (antes muestra «Puedes iniciar el viaje desde las HH:MM»); si no se inicia 60 min después de la salida, se cancela sola con reembolso a los pasajeros.

```
┌─────────────────────────┐
│ ⬅️              🧭      │
│┌───────────────────────┐│
││     🗺️ MAPA           ││
│└───────────────────────┘│
│┌═══════════════════════┐│
││ ─── (drag handle)     ││
││                       ││
││ Ecovia  8 abordados   ││
││           [EN CURSO]  ││
││                       ││
││ 📍 Parada actual:     ││
││ ┌─ La Y ───────────┐ ││
││ └───────────────────┘ ││
││                       ││
││ [🚏 Llegar a La Y   ]││
││ [🏁 Finalizar viaje ]││
││                       ││
││ Pasajeros:            ││
││ ┌───────────────────┐ ││
││ │ Juan P. (2)  ⬆️La Y ││
││ │              ⬇️Quit ││
││ │ [Abordar] [No show]││
││ └───────────────────┘ ││
│└═══════════════════════┘│
└─────────────────────────┘
```

**Panel inferior deslizable** (15% a 85% de pantalla):
- Info de ruta + pasajeros abordados + estado
- Parada actual resaltada en verde
- Botones de accion:
  - "Iniciar viaje" (si no ha comenzado)
  - "Llegar a [parada]" (marca llegada)
  - "Finalizar viaje" (con confirmacion)
- Lista de pasajeros con botones Abordar / No show
- Boton de navegacion (abre Waze/Google Maps)
- WakeLock mantiene la pantalla encendida

---

## 2.9 Ganancias

```
┌─────────────────────────┐
│  Ganancias              │
│  [Semana ▼] [Mes]       │
│─────────────────────────│
│ ┌──────┐┌──────┐┌──────┐│
│ │💰    ││🚌    ││🧡    ││
│ │$245  ││18    ││$32   ││
│ │Total ││Viajes││Propi.││
│ └──────┘└──────┘└──────┘│
│                         │
│  Ganancias diarias      │
│  ┌───────────────────┐  │
│  │ 📊 Grafico barras │  │
│  │ Lun Mar Mie ...   │  │
│  └───────────────────┘  │
│                         │
│  Retiros  [Solicitar ▸] │
│  ┌───────────────────┐  │
│  │ $150  15/03  ✅    │  │
│  │ $95   10/03  ⏳    │  │
│  └───────────────────┘  │
│─────────────────────────│
│ 🏠  📅  💰  👤        │
└─────────────────────────┘
```

- Selector de periodo (Semana/Mes)
- 3 tarjetas resumen: Total ganado, Viajes, Propinas
- Grafico de barras con ganancias diarias
- Historial de retiros con estados
- Boton para solicitar nuevo retiro

---

## 2.10 Carreras privadas y solicitud de carrera

### Pantalla Carreras privadas (Inicio → tarjeta Carreras privadas)

```
┌──────────────────────────────┐
│ ← Carreras privadas       ⟳  │
│ [Disponibles (2)] [Tomadas (0)]│
│ 🔔 Solicitud de carrera ahora │
│    · $7.53 · vence en 17 s [Ver]│
│ ⚡ Inmediatas: mantente EN LÍNEA│
│ ┌──────────────────────────┐ │
│ │📅 Jue 19 nov · 17:30 $22.25│
│ │ 🟢 Mitad del Mundo        │ │
│ │ 📍 Cumbayá                │ │
│ │ 30.9 km · 84 min          │ │
│ │ [ ✔ Tomar carrera ]        │ │
│ └──────────────────────────┘ │
└──────────────────────────────┘
```

- **Disponibles:** carreras programadas sin conductor; **Tomar carrera** (hasta 15 min antes).
  A la hora se asigna directamente a quien la tomó (debe estar conectado).
- **Tomadas:** las propias; **Liberar** (hasta 15 min antes; el pasajero recibe aviso).
- No se pueden tomar dos carreras a menos de 90 min entre sí. Se actualiza sola cada 20 s.

### Solicitud de carrera inmediata

```
┌─────────────────────────┐
│     ⏱️ 30 (pulsando)     │
│  Nueva solicitud de     │
│  viaje privado          │
│  👤 Pasajero            │
│  🟢 Av. Naciones Unidas │
│  🔴 El Batán            │
│  $7.53        9.0 km    │
│  ETA pickup: 13 min     │
│ [Rechazar] [  Aceptar  ]│
└─────────────────────────┘
  📳 Vibración
```

- Aparece **sola en cualquier pantalla** mientras el conductor está EN LÍNEA (la app consulta cada 3 s; no depende de notificaciones).
- **30 s** para responder. Si vence sin respuesta: «La solicitud venció. Si el pasajero sigue
  esperando, te la volveremos a mostrar» (se vuelve a ofrecer). **Rechazar** la descarta definitivamente.
- Si se cierra la pantalla sin responder, la solicitud reaparece y se lista en *Carreras privadas*
  y en la tarjeta de Inicio.

---

## 2.11 Viaje Privado en Curso

El panel inferior cambia segun la fase:

### Fase 1: En camino al pasajero
```
│ Estado: [EN CAMINO] 🧭  │
│ Navegue al punto de     │
│ recogida                │
│ 👤 Maria G. 📞         │
│ 📍 Av. Amazonas 123     │
│ [🚏 Llegue            ] │
│ [❌ Cancelar viaje    ] │
```

### Fase 2: Esperando pasajero
```
│ Estado: [EN EL PUNTO]   │
│ Esperando al pasajero   │
│ Tiempo: 02:35           │
│ 👤 Maria G. 📞         │
│ [▶️ Iniciar viaje     ] │
```

### Fase 3: En viaje
```
│ Estado: [EN VIAJE]  🧭  │
│ Destino:                │
│ 📌 CC El Jardin         │
│ 💰 $8.50               │
│ [🏁 Completar viaje  ] │
```

### Fase 4: Completado
```
│ ✅ Viaje completado      │
│ 👤 Maria Garcia         │
│ 📍 Av. Amazonas → CC..  │
│ 💰 $8.50               │
│ [🏠 Volver al inicio ] │
```

---

## 2.12 Perfil del Conductor

```
┌─────────────────────────┐
│  ← Perfil               │
│                         │
│     [👤 Foto]           │
│   Carlos Lopez          │
│   +593 987654321        │
│   ⭐ 4.8 (156 viajes)  │
│                         │
│  Vehiculo               │
│  ┌───────────────────┐  │
│  │ Placa: ABC-123    │  │
│  │ Modelo: Hyundai   │  │
│  │ Color: Blanco     │  │
│  │ Categoria: Sedan  │  │
│  └───────────────────┘  │
│                         │
│  Documentos ✅ 6/6      │
│                         │
│  💰 Ganancias       >  │
│  📅 Horarios         >  │
│  💬 Soporte          >  │
│                         │
│  🚪 Cerrar sesion       │
│─────────────────────────│
│ 🏠  📅  💰  👤        │
└─────────────────────────┘
```

---

# Parte 3: Panel Administrativo (Admin Web)

## 3.1 Login

```
┌──────────────────────────────────────────┐
│                                          │
│           ┌──────────────┐               │
│           │   🔒 Login   │               │
│           │              │               │
│           │ ┌──────────┐ │               │
│           │ │ Email    │ │               │
│           │ └──────────┘ │               │
│           │ ┌──────────┐ │               │
│           │ │ Password │ │               │
│           │ └──────────┘ │               │
│           │              │               │
│           │ [Ingresar]   │               │
│           └──────────────┘               │
│                                          │
└──────────────────────────────────────────┘
```

- Login con email y contrasena
- Soporte para 2FA (segundo paso con 6 digitos)
- Validacion con Zod

---

## 3.2 Dashboard

```
┌──────┬───────────────────────────────────┐
│      │  Dashboard                        │
│ MENU │  Vista general del sistema    🔄  │
│      │                                   │
│ 📊   │  ⚠️ 3 conductores sin asignar    │
│ 🗺️   │  🔴 2 viajes atrasados           │
│ 🚗   │                                   │
│ 👥   │  ┌──────┐┌──────┐┌──────┐┌──────┐│
│ 👤   │  │ 156  ││$2.4K ││ 42   ││ 8    ││
│ 🎫   │  │Viajes││Ingre.││Conduc││Activo││
│ 💰   │  └──────┘└──────┘└──────┘└──────┘│
│ 💳   │                                   │
│ 📈   │  ┌─────────────────────────────┐  │
│ 💬   │  │     🗺️ Mapa en vivo         │  │
│ ⚙️   │  │   (conductores activos)     │  │
│ 📍   │  └─────────────────────────────┘  │
│      │                                   │
│      │  Reservas recientes               │
│      │  ┌────┬──────┬──────┬──────┐     │
│      │  │ ID │Ruta  │Estado│Monto │     │
│      │  ├────┼──────┼──────┼──────┤     │
│      │  │ BK │Ecovia│ ✅   │$0.70 │     │
│      │  │ BK │Trole │ 🔵   │$0.35 │     │
│      │  └────┴──────┴──────┴──────┘     │
└──────┴───────────────────────────────────┘
```

**Elementos**:
- Alertas criticas/advertencias con iconos y colores
- Tarjetas KPI: Viajes, Ingresos, Conductores, Activos
- Mapa en vivo con conductores
- Tabla de reservas recientes
- Auto-refresh cada 30 segundos con countdown visual

---

## 3.3 Rutas

```
│  Rutas                        [+ Nueva ruta]│
│─────────────────────────────────────────────│
│  ┌──────┬──────────┬───────┬──────┬───────┐│
│  │Nombre│Origen/Dest│Paradas│Estado│Acciones││
│  ├──────┼──────────┼───────┼──────┼───────┤│
│  │Ecovia│Rio Coca→ │  12   │ ✅   │ ✏️ 🗑️ ││
│  │      │Quitumbe  │       │      │       ││
│  │Trole │Norte→    │  18   │ ✅   │ ✏️ 🗑️ ││
│  │      │Quitumbe  │       │      │       ││
│  │Metro │El Labr→  │  15   │ 📝   │ ✏️ 🗑️ ││
│  │      │Quitumbe  │       │      │       ││
│  └──────┴──────────┴───────┴──────┴───────┘│
│                         Pagina 1 de 3  < > │
```

### Crear/Editar Ruta (Wizard 3 pasos)

**Paso 1**: Info basica (nombre, abreviatura, categoria, precio)
**Paso 2**: Mapa interactivo para agregar paradas (click en mapa)
**Paso 3**: Horarios (tabla con dia, hora, vehiculo, conductor)

Indicador de pasos: ① → ② → ③ con lineas conectoras

---

## 3.4 Vehiculos

```
│  Vehiculos                 [+ Nuevo vehiculo]│
│──────────────────────────────────────────────│
│  ┌──────┬──────────┬─────────┬──────┬──────┐│
│  │Placa │Marca/Mod │Categoria│Estado│Docs  ││
│  ├──────┼──────────┼─────────┼──────┼──────┤│
│  │ABC123│Hyundai   │ Sedan   │ ✅   │ 🟢   ││
│  │DEF456│Kia Rio   │ Sedan   │ ✅   │ 🟡   ││
│  │GHI789│Toyota HiA│ Van     │ 🔧   │ 🔴   ││
│  └──────┴──────────┴─────────┴──────┴──────┘│
```

**Detalle del vehiculo**: Info completa, documentos, historial de viajes, acciones (editar, activar/desactivar, eliminar)

---

## 3.5 Conductores

```
│  Conductores                                │
│  Filtros: [Estado ▼] [KYC ▼]               │
│──────────────────────────────────────────────│
│  ┌──────┬──────┬──────┬──────┬──────┬──────┐│
│  │Nombre│Telef.│Rating│KYC   │Estado│Placa ││
│  ├──────┼──────┼──────┼──────┼──────┼──────┤│
│  │Carlos│0991..│⭐4.8 │ ✅   │ ✅   │ABC123││
│  │Maria │0987..│⭐4.5 │ ⏳   │ ✅   │-     ││
│  │Pedro │0998..│⭐3.2 │ ❌   │ ⛔   │DEF456││
│  └──────┴──────┴──────┴──────┴──────┴──────┘│
```

**Detalle del conductor**:
- Info personal + foto + rating con estrellas
- Documentos con preview de imagen, botones Aprobar/Rechazar (KYC)
- **Suscripción y acceso:** mes pagado hasta, tarifa mensual (25 USD), **Registrar pago**,
  **Bloquear** (falta de pago / administrativo / otro, con mensaje editable que ve el conductor),
  **Desbloquear**, historial de pagos. Un pago levanta automáticamente el bloqueo por falta de pago.
- Columna **Acceso** en el listado (habilitado / bloqueado)
- Acciones: Suspender/Activar (SUPER_ADMIN)

---

## 3.6 Clientes

```
│  Clientes                                   │
│──────────────────────────────────────────────│
│  ┌──────┬──────┬──────┬───────┬──────┐      │
│  │Nombre│Telef.│Email │Reservas│Estado│      │
│  ├──────┼──────┼──────┼───────┼──────┤      │
│  │Juan P│0991..│juan@ │  15   │ ✅   │      │
│  │Ana M │0987..│ana@  │   8   │ ✅   │      │
│  │Luis R│0998..│luis@ │   3   │ ⛔   │      │
│  └──────┴──────┴──────┴───────┴──────┘      │
```

**Detalle del cliente**: Info, historial de reservas, reportes, acciones (bloquear/desbloquear)

---

## 3.7 Reservas

```
│  Reservas                                   │
│  Filtros: [Estado ▼] [Desde 📅] [Hasta 📅] │
│──────────────────────────────────────────────│
│  ┌────┬──────┬──────┬────────┬──────┬──────┐│
│  │ ID │Ruta  │Client│Paradas │Monto │Estado││
│  ├────┼──────┼──────┼────────┼──────┼──────┤│
│  │BK01│Ecovia│Juan P│LaY→Quit│$0.70 │ ✅   ││
│  │BK02│Trole │Ana M │Ejido→M.│$0.35 │ 🔵   ││
│  │BK03│Metro │Luis R│Labr→Q. │$0.45 │ ❌   ││
│  └────┴──────┴──────┴────────┴──────┴──────┘│
│                         Pagina 1 de 10 < > │
```

Filtros por estado y rango de fechas.

---

## 3.8 Tarifas (Rutas)

```
│  Tarifas 💰                                 │
│  [Formulario] [Historial]                   │
│──────────────────────────────────────────────│
│  Tarifa base (USD): [0.35]                  │
│  Tarifa/km (USD):   [0.12]                  │
│                                              │
│  Multiplicadores por pasajero:              │
│  1 pas: [1.0]  2 pas: [0.9]                │
│  3 pas: [0.85] 4 pas: [0.80]               │
│                                              │
│  Hora pico:                                 │
│  Desde: [06:00] Hasta: [09:00]              │
│  Multiplicador pico: [1.3]                  │
│  Multiplicador feriado: [1.5]               │
│                                              │
│  Preview (25km):                            │
│  ┌────────┬──────┬──────┬──────┬──────┐     │
│  │Pasaj.  │Multi │Normal│Pico  │Feriado│     │
│  │1       │1.0   │$3.35 │$4.36 │$5.03 │     │
│  │2       │0.9   │$6.03 │$7.84 │$9.05 │     │
│  └────────┴──────┴──────┴──────┴──────┘     │
│                                              │
│  [Guardar nueva version]                    │
```

---

## 3.9 Tarifas Privadas

```
│  Tarifas Privadas          [+ Nueva version]│
│──────────────────────────────────────────────│
│  Sedan                                      │
│  v3 Activa                          [✏️]    │
│  ┌──────┬──────┬──────┬──────┬──────┐       │
│  │Base  │/km   │/min  │Min   │Noche │       │
│  │$1.50 │$0.45 │$0.10 │$3.00 │1.3x  │       │
│  └──────┴──────┴──────┴──────┴──────┘       │
│                                              │
│  Van                                        │
│  v2 Activa                          [✏️]    │
│  ┌──────┬──────┬──────┬──────┬──────┐       │
│  │Base  │/km   │/min  │Min   │Noche │       │
│  │$2.00 │$0.55 │$0.12 │$4.00 │1.3x  │       │
│  └──────┴──────┴──────┴──────┴──────┘       │
```

Con preview en vivo: calcular tarifa con distancia, duracion, noche, aeropuerto.

---

## 3.10 Pagos

```
│  Pagos 💳                                   │
│  Filtros: [Estado ▼] [Desde 📅] [Hasta 📅] │
│──────────────────────────────────────────────│
│  ┌────┬──────┬──────┬──────┬──────┬──────┐  │
│  │ ID │BookID│Monto │Metodo│Estado│Fecha │  │
│  ├────┼──────┼──────┼──────┼──────┼──────┤  │
│  │PAY1│BK01  │$0.70 │Cash  │ ✅   │15/03 │  │
│  │PAY2│BK02  │$0.35 │Card  │ ✅   │14/03 │  │
│  │PAY3│BK03  │$0.45 │Card  │ 🔄   │14/03 │  │
│  └────┴──────┴──────┴──────┴──────┴──────┘  │
```

**Detalle**: Ver info completa + boton de reembolso (solo para pagos completados)

---

## 3.11 Reportes

```
│  Reportes 📈                                │
│  [Ingresos] [Conductores] [Rutas] [Cancel.] │
│──────────────────────────────────────────────│
│  Desde: [01/03] Hasta: [15/03] [Dia ▼] [📥]│
│                                              │
│  ┌─────────────────────────────────────────┐ │
│  │  📈 Grafico de linea - Ingresos        │ │
│  │  $500 ─┐                               │ │
│  │  $400  │    ╱╲                          │ │
│  │  $300  │╱╲╱  ╲╱╲                       │ │
│  │  $200  │        ╲                       │ │
│  │        └──────────────────────          │ │
│  │        Lun  Mar  Mie  Jue  Vie         │ │
│  └─────────────────────────────────────────┘ │
│                                              │
│  ┌──────┬──────┬──────┬──────┬──────┐       │
│  │Period│Ingre.│Viajes│Reserv│Cancel│       │
│  │01/03 │$245  │ 42   │ 45   │  3   │       │
│  │02/03 │$312  │ 55   │ 58   │  3   │       │
│  └──────┴──────┴──────┴──────┴──────┘       │
```

Exportar a archivo con boton de descarga.

---

## 3.12 Soporte

```
│  Soporte 💬                                 │
│  Filtros: [Estado ▼]                        │
│──────────────────────────────────────────────│
│  ┌────┬──────┬──────┬──────┬──────┬──────┐  │
│  │ ID │Usuar.│Asunto│Estado│Prior.│Fecha │  │
│  ├────┼──────┼──────┼──────┼──────┼──────┤  │
│  │TK01│Juan P│No lleg│⚠️   │🔴Alta│15/03 │  │
│  │TK02│Ana M │Cobro..│🔵   │🟡Med │14/03 │  │
│  └────┴──────┴──────┴──────┴──────┴──────┘  │
```

### Detalle del Ticket (Chat)

```
│  ← TK-001: No llego el conductor           │
│─────────────────────────────────────────────│
│  ┌─────────────────────┐   │ Info          │
│  │ 👤 Juan: El conduc- │   │ 👤 Juan P.   │
│  │ tor nunca llego a   │   │ 📅 15/03     │
│  │ la parada.    14:30 │   │ ⚠️ Abierto   │
│  │                     │   │ 🔴 Alta      │
│  │     Admin: Estamos  │   │              │
│  │     revisando. Dis- │   │ Estado:      │
│  │     culpa.    14:45 │   │ [Abierto ▼]  │
│  │                     │   │              │
│  │ 👤 Juan: Gracias,   │   │              │
│  │ espero respuesta.   │   │              │
│  │              15:00  │   │              │
│  └─────────────────────┘   │              │
│  ┌─────────────────┐ [📤] │              │
│  │ Escribe respuesta│      │              │
│  └─────────────────┘       │              │
```

- Mensajes del usuario (izquierda, fondo claro)
- Mensajes del admin (derecha, fondo azul)
- Cambio de estado en sidebar
- Auto-refresh cada 10 segundos

---

## 3.13 Zonas de Surge

```
│  Zonas de tarifa dinamica     [+ Crear zona]│
│──────────────────────────────────────────────│
│ ┌──────────┐┌────────────────────────────┐  │
│ │Zonas (3) ││                            │  │
│ │          ││        🗺️ MAPA             │  │
│ │┌────────┐││    (Mapbox interactivo)    │  │
│ ││Aeropuer│││                            │  │
│ ││x2.5 🟠 │││   ┌───────┐               │  │
│ ││06-22   │││   │ Zona  │ ← poligono    │  │
│ ││L-V     │││   │ color │               │  │
│ ││✏️⚡🗑️  │││   └───────┘               │  │
│ │└────────┘││                            │  │
│ │┌────────┐││                            │  │
│ ││Centro  │││                            │  │
│ ││x1.5 🟢 │││                            │  │
│ ││18-22   │││                            │  │
│ ││L-S     │││                            │  │
│ ││✏️⚡🗑️  │││                            │  │
│ │└────────┘││                            │  │
│ └──────────┘└────────────────────────────┘  │
```

**Crear/Editar zona**:
- Nombre + slider de multiplicador (1.0x - 5.0x con colores)
- Horario activo (desde/hasta)
- Dias activos (botones toggle Dom-Sab)
- Dibujar poligono en mapa (click para agregar vertices)

**Colores segun multiplicador**:
- Verde: ≤1.5x
- Amarillo: ≤2.0x
- Naranja: ≤3.0x
- Rojo: >3.0x

---

## 3.14 Configuracion

```
│  Configuración                              │
│  [Parámetros] [Feriados] [Mi cuenta]        │
│──────────────────────────────────────────────│
│  Tab Parámetros (editar: SUPER_ADMIN):      │
│  ┌──────────────────────────────┬─────┬──────────────┐│
│  │Clave                         │Valor│Descripción   ││
│  │DISPATCH_SEARCH_WINDOW_MINUTES│ 5 ✏ │Minutos que una││
│  │                              │     │carrera inmediata││
│  │                              │     │busca conductor ││
│  │AIRPORT_ZONES                 │[..] │Recargo aeropuerto││
│  │MAX_STOPS_PER_ROUTE           │ 40  │…             ││
│  └──────────────────────────────┴─────┴──────────────┘│
│  Tab Feriados:               [+ Agregar]    │
│  Tab Mi cuenta: nombre, rol, contraseña, 2FA│
```

- **`DISPATCH_SEARCH_WINDOW_MINUTES`** (1–30, por defecto 5): cuánto tiempo una carrera inmediata
  busca conductor (ampliando la zona 5 → 10 → 15 km) antes de cancelarse sola sin costo. El cambio
  se aplica en menos de un minuto, sin reiniciar servicios.
- Los valores numéricos se validan (p. ej. 99 o «abc» se rechazan con un mensaje claro).

---

## Flujos Principales

### Flujo Pasajero — ruta compartida
```
Splash → Onboarding → Permisos → Login → Rostro → Completar Perfil
→ Home → Buscar/Seleccionar Ruta → Detalle Ruta
→ Reservar (Subida → Bajada → Horario → Unidad y asientos / bolsa de espera)
→ Confirmación → Seguimiento en Vivo → Viaje Completado → Calificar
```

### Flujo Conductor — ruta compartida
```
Splash → Login → Rostro → (KYC Pendiente → Subir Documentos)
→ Home (CONECTAR) → Rutas (tomar horario) → Mis viajes
→ Iniciar viaje (desde 15 min antes) → Paradas (Llegué / Abordar / Salir) → Finalizar
```

### Flujo Viaje Privado
```
Pasajero: Home → Pedir ahora | Programar → Origen/Destino → Cotización → Confirmar
         → Buscando (hasta N min, zona creciente) → Conductor asignado → En viaje
         → Completado → Calificar · Historial en Viajes → Carreras (taxi)

Conductor: EN LÍNEA → la solicitud aparece sola (30 s) → Aceptar
          → En camino → Llegué → Iniciar → Completar
          Programadas: Carreras privadas → Tomar carrera → a la hora se asigna
```

### Flujo Admin
```
Login → Dashboard → Gestionar Rutas/Vehículos/Conductores (KYC, suscripción, bloqueo)/Clientes
→ Monitorear Reservas/Pagos → Reportes → Soporte → Configuración (parámetros, feriados)
```
