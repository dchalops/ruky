# RUKY — Algoritmos de Pricing

---

> **Implementación vigente (2026-11-18)** — prevalece sobre las fórmulas de abajo donde difieran:
> - **Compartido**: si la ruta tiene `price_per_seat`, la tarifa es **fija**: precio por asiento × asientos (`mode = ROUTE_FIXED`, sin multiplicadores). La fórmula de esta sección solo aplica a rutas sin precio por asiento; los multiplicadores de ocupación salen de la regla (`occupancy_multipliers`, por defecto 2.0 / 1.5 / 1.2 / 1.0).
> - **Privado (carrera)**: (base + km + minutos, con tarifa mínima) × surge × multiplicador de categoría; **recargo nocturno = % de esa tarifa** (`night_surcharge_pct`) entre 22:00 y 06:00 **hora de Quito**; **tarifa de aeropuerto** fija (`airport_fee`) si el origen o el destino está dentro de un radio del aeropuerto (parámetro de sistema `AIRPORT_ZONES`, UIO por defecto) o de una zona activa cuyo nombre contenga "aeropuerto". Sin asientos.

## SECCIÓN 6 — Algoritmo de Pricing: Modo Compartido

### Fórmula con Orden de Operaciones

```python
# ═══════════════════════════════════════════════════════════════
# pricing-service :: calculate_shared_fare()
# Calcula la tarifa para reserva en ruta compartida
# ═══════════════════════════════════════════════════════════════

FUNCTION calculate_shared_fare(
    route_id: UUID,
    pickup_stop_id: UUID,
    dropoff_stop_id: UUID,
    seats: int,
    schedule_id: UUID,
    date: Date,
    expected_passengers: int   # passengers_count actual + seats que se reservan
) -> FareQuote:

    # ─── PASO 1: Obtener regla de pricing activa ─────────────
    rule = SELECT * FROM pricing_rules
           WHERE route_id = route_id
             AND valid_from <= date
             AND (valid_to IS NULL OR valid_to >= date)
           ORDER BY valid_from DESC
           LIMIT 1

    IF rule IS NULL:
        RAISE NO_PRICING_RULE
        # "No existe regla de tarifa activa para esta ruta en la fecha solicitada"

    # ─── PASO 2: Calcular distancia parcial entre paradas ────
    # Usa la tabla stops con sus coordenadas PostGIS
    stops = SELECT id, name, stop_order, location
            FROM stops
            WHERE route_id = route_id
            ORDER BY stop_order

    pickup_idx = NULL
    dropoff_idx = NULL
    FOR i, stop IN enumerate(stops):
        IF stop.id == pickup_stop_id:
            pickup_idx = i
        IF stop.id == dropoff_stop_id:
            dropoff_idx = i

    IF pickup_idx IS NULL OR dropoff_idx IS NULL:
        RAISE INVALID_STOPS

    # Distancia segmento a segmento (PostGIS)
    segment_distance_km = SELECT
        SUM(ST_Distance(
            s1.location::geography,
            s2.location::geography
        )) / 1000.0
    FROM stops s1
    JOIN stops s2 ON s2.stop_order = s1.stop_order + 1
    WHERE s1.route_id = route_id
      AND s1.stop_order >= stops[pickup_idx].stop_order
      AND s1.stop_order < stops[dropoff_idx].stop_order

    # Fracción de la ruta total
    total_distance_km = SELECT
        SUM(ST_Distance(
            s1.location::geography,
            s2.location::geography
        )) / 1000.0
    FROM stops s1
    JOIN stops s2 ON s2.stop_order = s1.stop_order + 1
    WHERE s1.route_id = route_id
      AND s2.stop_order <= (SELECT MAX(stop_order) FROM stops WHERE route_id = route_id)

    distance_fraction = segment_distance_km / total_distance_km
    stops_count = dropoff_idx - pickup_idx  # paradas recorridas

    # ─── PASO 3: Calcular fare base ──────────────────────────
    #
    # FÓRMULA:
    #   fare = base_fare
    #        + (per_km * distance_km)
    #        + (per_stop * stops_count)
    #        * occupancy_multiplier
    #        * peak_multiplier
    #        * holiday_multiplier
    #
    # Orden estricto: sumas primero, multiplicadores después

    fare = rule.base_fare
    distance_fee = rule.per_km * segment_distance_km
    stop_fee = rule.per_stop * stops_count

    fare = fare + distance_fee + stop_fee

    # ─── PASO 4: Multiplicador de ocupación ──────────────────
    # A menor ocupación, mayor precio por asiento (el costo del
    # vehículo se reparte entre menos personas).
    # expected_passengers incluye los asientos que se reservan ahora.

    IF expected_passengers >= 4:
        occupancy_multiplier = 1.00   # precio base (lleno)
    ELIF expected_passengers == 3:
        occupancy_multiplier = 1.20   # +20%
    ELIF expected_passengers == 2:
        occupancy_multiplier = 1.50   # +50%
    ELSE:  # 1 pasajero
        occupancy_multiplier = 2.00   # +100% (asume todo el costo)

    fare = fare * occupancy_multiplier

    # ─── PASO 5: Multiplicador hora pico ─────────────────────
    schedule = SELECT * FROM schedules WHERE id = schedule_id
    departure_time = schedule.departure_time

    # Horarios pico configurados por ruta (default: 07:00-09:00, 17:00-19:00)
    peak_windows = rule.peak_hours  # JSON: [{"start":"07:00","end":"09:00","mult":1.25}, ...]
    IF peak_windows IS NULL:
        peak_windows = [
            {"start": "07:00", "end": "09:00", "multiplier": 1.25},
            {"start": "17:00", "end": "19:00", "multiplier": 1.25}
        ]

    peak_multiplier = 1.00
    FOR window IN peak_windows:
        IF time(window.start) <= departure_time <= time(window.end):
            peak_multiplier = window.multiplier
            BREAK  # usar el primer match

    fare = fare * peak_multiplier

    # ─── PASO 6: Multiplicador festivo ───────────────────────
    is_holiday = SELECT EXISTS(
        SELECT 1 FROM holidays
        WHERE date = date AND country = 'EC'
    )

    holiday_multiplier = 1.00
    IF is_holiday:
        holiday_multiplier = rule.holiday_multiplier  # default: 1.30 (+30%)
        fare = fare * holiday_multiplier

    # ─── PASO 7: Aplicar mínimo y redondear ──────────────────
    fare = max(fare, rule.min_fare)  # garantizar tarifa mínima
    fare_per_seat = round(fare, 2)
    total = round(fare_per_seat * seats, 2)

    # ─── PASO 8: Calcular desglose plataforma/conductor ──────
    fee_config = SELECT * FROM fee_configs
                 WHERE (category_id = route.category_id OR category_id IS NULL)
                   AND (route_id = route_id OR route_id IS NULL)
                 ORDER BY
                   CASE WHEN route_id IS NOT NULL THEN 0 ELSE 1 END,
                   CASE WHEN category_id IS NOT NULL THEN 0 ELSE 1 END
                 LIMIT 1
    # Más específico primero: route > category > global

    platform_fee = round(total * fee_config.platform_pct, 2)
    driver_earning = total - platform_fee

    # ─── PASO 9: Persistir cotización ─────────────────────────
    quote_id = uuid4()
    quote_ttl = int(system_parameters['quote_expiry_minutes'])  # default: 5
    expires_at = now() + timedelta(minutes=quote_ttl)

    INSERT INTO fare_quotes (
        id = quote_id,
        quote_type = 'SHARED',
        route_id = route_id,
        booking_id = NULL,  # se linkea cuando se crea el booking
        pickup_stop_id = pickup_stop_id,
        dropoff_stop_id = dropoff_stop_id,
        seats = seats,
        fare_per_seat = fare_per_seat,
        total_amount = total,
        currency = 'USD',
        platform_fee = platform_fee,
        driver_earning = driver_earning,
        occupancy_multiplier = occupancy_multiplier,
        peak_multiplier = peak_multiplier,
        holiday_multiplier = holiday_multiplier,
        surge_multiplier = 1.00,  # sin surge en compartido
        distance_km = segment_distance_km,
        stops_count = stops_count,
        expected_passengers = expected_passengers,
        pricing_rule_id = rule.id,
        expires_at = expires_at,
        created_at = now()
    )

    # Cache en Redis para lectura rápida (evitar query al validar)
    redis.setex(
        key = f"quote:{quote_id}",
        ttl = quote_ttl * 60 + 30,  # +30s de gracia
        value = json(quote)
    )

    RETURN FareQuote(
        quote_id = quote_id,
        fare_per_seat = fare_per_seat,
        total = total,
        currency = 'USD',
        seats = seats,
        expires_at = expires_at,
        breakdown = {
            "base_fare": float(rule.base_fare),
            "distance_km": round(segment_distance_km, 2),
            "distance_fee": round(distance_fee, 2),
            "stops_count": stops_count,
            "stop_fee": round(stop_fee, 2),
            "occupancy_multiplier": occupancy_multiplier,
            "peak_multiplier": peak_multiplier,
            "holiday_multiplier": holiday_multiplier,
            "platform_fee": platform_fee,
            "driver_earning": driver_earning
        }
    )
```

### Ejemplos Numéricos (5 Casos)

**Valores de referencia** (pricing_rule para ruta "Quito Norte–Sur"):

| Parámetro | Valor |
|-----------|-------|
| `base_fare` | $1.00 |
| `per_km` | $0.30 |
| `per_stop` | $0.15 |
| `min_fare` | $1.50 |
| `peak_hours` | 07:00–09:00, 17:00–19:00 (mult: 1.25) |
| `holiday_multiplier` | 1.30 |
| `platform_pct` | 0.20 (20%) |

Ruta completa: 15 km, 8 paradas. Media ruta: 7.5 km, 4 paradas.

---

#### Caso A: Ruta Completa, 4 Pasajeros, No Festivo, No Pico

```
Hora de salida: 10:00 (fuera de pico)
Fecha: martes 12 mayo 2026 (no festivo)
Pasajeros esperados: 4 (lleno)
Recorrido: parada 1 → parada 8 (ruta completa)
Asientos: 1

1. fare = base_fare                         = $1.00
2. fare += per_km × distance_km             = $1.00 + ($0.30 × 15) = $1.00 + $4.50 = $5.50
3. fare += per_stop × stops_count           = $5.50 + ($0.15 × 7) = $5.50 + $1.05 = $6.55
4. fare × occupancy_mult (4 pax → 1.00)    = $6.55 × 1.00 = $6.55
5. fare × peak_mult (10:00 → 1.00)         = $6.55 × 1.00 = $6.55
6. fare × holiday_mult (no → 1.00)         = $6.55 × 1.00 = $6.55
7. max(fare, min_fare) = max($6.55, $1.50)  = $6.55

RESULTADO:
  fare_per_seat = $6.55
  total (1 seat) = $6.55
  platform_fee (20%) = $1.31
  driver_earning = $5.24
```

---

#### Caso B: Media Ruta, 2 Pasajeros, Hora Pico

```
Hora de salida: 07:30 (pico mañana)
Fecha: miércoles 13 mayo 2026 (no festivo)
Pasajeros esperados: 2
Recorrido: parada 3 → parada 7 (media ruta)
Asientos: 1

1. fare = base_fare                         = $1.00
2. fare += per_km × distance_km             = $1.00 + ($0.30 × 7.5) = $1.00 + $2.25 = $3.25
3. fare += per_stop × stops_count           = $3.25 + ($0.15 × 4) = $3.25 + $0.60 = $3.85
4. fare × occupancy_mult (2 pax → 1.50)    = $3.85 × 1.50 = $5.78
5. fare × peak_mult (07:30 → 1.25)         = $5.78 × 1.25 = $7.22
6. fare × holiday_mult (no → 1.00)         = $7.22 × 1.00 = $7.22
7. max(fare, min_fare) = max($7.22, $1.50)  = $7.22

RESULTADO:
  fare_per_seat = $7.22
  total (1 seat) = $7.22
  platform_fee (20%) = $1.44
  driver_earning = $5.78
```

---

#### Caso C: Ruta Completa, 1 Pasajero, Festivo

```
Hora de salida: 11:00 (fuera de pico)
Fecha: viernes 01 enero 2027 [ASUMIDO: Año Nuevo] (festivo)
Pasajeros esperados: 1 (solo)
Recorrido: parada 1 → parada 8 (ruta completa)
Asientos: 1

1. fare = base_fare                         = $1.00
2. fare += per_km × distance_km             = $1.00 + ($0.30 × 15) = $1.00 + $4.50 = $5.50
3. fare += per_stop × stops_count           = $5.50 + ($0.15 × 7) = $5.50 + $1.05 = $6.55
4. fare × occupancy_mult (1 pax → 2.00)    = $6.55 × 2.00 = $13.10
5. fare × peak_mult (11:00 → 1.00)         = $13.10 × 1.00 = $13.10
6. fare × holiday_mult (festivo → 1.30)    = $13.10 × 1.30 = $17.03
7. max(fare, min_fare) = max($17.03, $1.50) = $17.03

RESULTADO:
  fare_per_seat = $17.03
  total (1 seat) = $17.03
  platform_fee (20%) = $3.41
  driver_earning = $13.62
```

---

#### Caso D: Media Ruta, 3 Pasajeros, Hora Pico + Festivo

```
Hora de salida: 17:45 (pico tarde)
Fecha: viernes 24 mayo 2026 (Batalla de Pichincha — festivo)
Pasajeros esperados: 3
Recorrido: parada 2 → parada 6 (media ruta)
Asientos: 1

1. fare = base_fare                         = $1.00
2. fare += per_km × distance_km             = $1.00 + ($0.30 × 7.5) = $1.00 + $2.25 = $3.25
3. fare += per_stop × stops_count           = $3.25 + ($0.15 × 4) = $3.25 + $0.60 = $3.85
4. fare × occupancy_mult (3 pax → 1.20)    = $3.85 × 1.20 = $4.62
5. fare × peak_mult (17:45 → 1.25)         = $4.62 × 1.25 = $5.78
6. fare × holiday_mult (festivo → 1.30)    = $5.78 × 1.30 = $7.51
7. max(fare, min_fare) = max($7.51, $1.50)  = $7.51

RESULTADO:
  fare_per_seat = $7.51
  total (1 seat) = $7.51
  platform_fee (20%) = $1.50
  driver_earning = $6.01
```

---

#### Caso E: Cliente Compra 2 Puestos, Unidad con 2 Ya Ocupados → Total 4

```
Hora de salida: 08:15 (pico mañana)
Fecha: lunes 11 mayo 2026 (no festivo)
Pasajeros actuales en trip: 2, cliente reserva 2 más → expected = 4
Recorrido: parada 1 → parada 8 (ruta completa)
Asientos: 2

1. fare = base_fare                         = $1.00
2. fare += per_km × distance_km             = $1.00 + ($0.30 × 15) = $1.00 + $4.50 = $5.50
3. fare += per_stop × stops_count           = $5.50 + ($0.15 × 7) = $5.50 + $1.05 = $6.55
4. fare × occupancy_mult (4 pax → 1.00)    = $6.55 × 1.00 = $6.55
   ↑ Aunque el cliente reserva 2, se calcula sobre el total esperado (4)
5. fare × peak_mult (08:15 → 1.25)         = $6.55 × 1.25 = $8.19
6. fare × holiday_mult (no → 1.00)         = $8.19 × 1.00 = $8.19
7. max(fare, min_fare) = max($8.19, $1.50)  = $8.19

RESULTADO:
  fare_per_seat = $8.19
  total (2 seats) = $8.19 × 2 = $16.38
  platform_fee (20%) = $3.28
  driver_earning = $13.10
```

### Tabla Resumen de Ejemplos

| Caso | Distancia | Paradas | Pax | Pico | Festivo | Fare/Seat | Total | Plataforma | Conductor |
|------|-----------|---------|-----|------|---------|-----------|-------|-----------|-----------|
| A | 15 km (full) | 7 | 4 | No | No | $6.55 | $6.55 | $1.31 | $5.24 |
| B | 7.5 km (half) | 4 | 2 | Sí (1.25) | No | $7.22 | $7.22 | $1.44 | $5.78 |
| C | 15 km (full) | 7 | 1 | No | Sí (1.30) | $17.03 | $17.03 | $3.41 | $13.62 |
| D | 7.5 km (half) | 4 | 3 | Sí (1.25) | Sí (1.30) | $7.51 | $7.51 | $1.50 | $6.01 |
| E | 15 km (full) | 7 | 4 (2+2) | Sí (1.25) | No | $8.19 | $16.38 | $3.28 | $13.10 |

---

## SECCIÓN 7 — Algoritmo de Pricing: Modo Privado (Fase 2)

### Fórmula

```python
# ═══════════════════════════════════════════════════════════════
# pricing-service :: calculate_private_fare()
# Calcula tarifa para viaje on-demand punto a punto
# Precio upfront: el cliente paga lo cotizado sin importar ruta real
# ═══════════════════════════════════════════════════════════════

FUNCTION calculate_private_fare(
    origin_lat: float,
    origin_lng: float,
    dest_lat: float,
    dest_lng: float,
    category_id: UUID,
    datetime_requested: DateTime
) -> FareQuote:

    # ─── PASO 1: Validar coordenadas dentro de zona operativa ─
    origin_zone = SELECT id, name FROM operating_zones
                  WHERE active = TRUE
                    AND ST_Contains(polygon, ST_SetSRID(ST_Point(origin_lng, origin_lat), 4326))
                  LIMIT 1

    IF origin_zone IS NULL:
        RAISE ORIGIN_OUTSIDE_ZONE
        # "El punto de origen no está dentro de una zona operativa de Ruky"

    dest_zone = SELECT id, name FROM operating_zones
                WHERE active = TRUE
                  AND ST_Contains(polygon, ST_SetSRID(ST_Point(dest_lng, dest_lat), 4326))
                LIMIT 1

    IF dest_zone IS NULL:
        RAISE DESTINATION_OUTSIDE_ZONE

    # ─── PASO 2: Consultar Mapbox Directions (con cache) ─────
    # Cache key: geohash7 del origin + geohash7 del destination
    # Esto agrupa coordenadas cercanas (~150m) en el mismo bucket
    origin_gh = geohash_encode(origin_lat, origin_lng, precision=7)
    dest_gh = geohash_encode(dest_lat, dest_lng, precision=7)
    cache_key = f"mapbox:route:{origin_gh}:{dest_gh}"

    cached_route = redis.get(cache_key)
    IF cached_route IS NOT NULL:
        route_data = json_parse(cached_route)
        prometheus.counter('mapbox_call_total', labels={cached: 'true'}).inc()
    ELSE:
        TRY:
            route_data = mapbox_directions_api(
                origin = (origin_lng, origin_lat),       # Mapbox usa lng,lat
                destination = (dest_lng, dest_lat),
                profile = 'driving-traffic',
                depart_at = datetime_requested.isoformat(),
                geometries = 'geojson',
                overview = 'full'
            )
            prometheus.counter('mapbox_call_total', labels={cached: 'false'}).inc()

            # Cache por 30 segundos
            redis.setex(cache_key, 30, json(route_data))

        CATCH MapboxApiError AS e:
            LOG.error(f"Mapbox API error: {e}")
            prometheus.counter('mapbox_errors_total').inc()
            RAISE MAPBOX_ERROR
            # "Error al calcular la ruta. Intente nuevamente."

    distance_km = route_data.routes[0].distance / 1000.0
    duration_min = route_data.routes[0].duration / 60.0
    polyline = route_data.routes[0].geometry  # GeoJSON LineString

    # ─── PASO 3: Obtener regla de pricing privado ────────────
    category = SELECT * FROM service_categories WHERE id = category_id
    IF category IS NULL:
        RAISE CATEGORY_NOT_FOUND

    rule = SELECT * FROM private_pricing_rules
           WHERE category_id = category_id
             AND (zone_id = origin_zone.id OR zone_id IS NULL)
             AND valid_from <= datetime_requested.date()
             AND (valid_to IS NULL OR valid_to >= datetime_requested.date())
           ORDER BY
             CASE WHEN zone_id IS NOT NULL THEN 0 ELSE 1 END,  # zona específica primero
             valid_from DESC
           LIMIT 1

    IF rule IS NULL:
        RAISE NO_PRICING_RULE

    # ─── PASO 4: Fórmula base ────────────────────────────────
    #
    # fare = base_fare + (per_km × distance) + (per_min × duration)
    # fare = max(fare, min_fare)
    # fare × surge_multiplier
    # fare × category_multiplier
    # fare += night_surcharge (si aplica)
    # fare += airport_fee (si aplica)
    # fare = max(fare, min_fare)  # re-check después de surcharges

    fare = rule.base_fare
    distance_charge = rule.per_km * distance_km
    time_charge = rule.per_min * duration_min

    fare = fare + distance_charge + time_charge

    # Aplicar tarifa mínima (pre-multiplicadores)
    fare = max(fare, rule.min_fare)

    # ─── PASO 5: Surge multiplier ────────────────────────────
    surge_zone = SELECT sz.multiplier, sz.expires_at, sz.id, sz.name
                 FROM surge_zones sz
                 WHERE sz.active = TRUE
                   AND sz.expires_at > now()
                   AND ST_Contains(sz.polygon, ST_SetSRID(ST_Point(origin_lng, origin_lat), 4326))
                 ORDER BY sz.multiplier DESC
                 LIMIT 1

    surge_multiplier = 1.00
    IF surge_zone IS NOT NULL:
        surge_multiplier = min(surge_zone.multiplier, rule.surge_multiplier_cap)
        # Cap configurado por categoría (ej: Ejecutivo cap 3.0x, Estándar cap 5.0x)

    fare = fare * surge_multiplier

    # ─── PASO 6: Category multiplier ─────────────────────────
    # Ejecutivo: 1.50, XL: 1.30, Estándar: 1.00
    fare = fare * category.multiplier

    # ─── PASO 7: Recargos adicionales ────────────────────────
    night_surcharge = 0.00
    airport_fee = 0.00

    # Recargo nocturno: 22:00–06:00 (configurable)
    night_start = time(22, 0)
    night_end = time(6, 0)
    departure_time = datetime_requested.time()

    IF departure_time >= night_start OR departure_time < night_end:
        night_surcharge = rule.night_surcharge  # default: $1.50
        fare = fare + night_surcharge

    # Recargo aeropuerto
    airport_zones = SELECT id FROM operating_zones
                    WHERE name LIKE '%Aeropuerto%' AND active = TRUE

    origin_in_airport = SELECT EXISTS(
        SELECT 1 FROM operating_zones
        WHERE id IN (airport_zone_ids)
          AND ST_Contains(polygon, ST_SetSRID(ST_Point(origin_lng, origin_lat), 4326))
    )
    dest_in_airport = SELECT EXISTS(
        SELECT 1 FROM operating_zones
        WHERE id IN (airport_zone_ids)
          AND ST_Contains(polygon, ST_SetSRID(ST_Point(dest_lng, dest_lat), 4326))
    )

    IF origin_in_airport OR dest_in_airport:
        airport_fee = rule.airport_fee  # default: $2.00
        fare = fare + airport_fee

    # ─── PASO 8: Redondear y aplicar mínimo final ────────────
    fare = round(max(fare, rule.min_fare), 2)

    # ─── PASO 9: Desglose plataforma/conductor ───────────────
    fee_config = SELECT * FROM fee_configs
                 WHERE (category_id = category_id OR category_id IS NULL)
                 ORDER BY CASE WHEN category_id IS NOT NULL THEN 0 ELSE 1 END
                 LIMIT 1

    platform_fee = round(fare * fee_config.platform_pct, 2)
    driver_earning = fare - platform_fee

    # ─── PASO 10: Persistir cotización ────────────────────────
    quote_id = uuid4()
    expires_at = now() + timedelta(seconds=90)  # on-demand: 90s de vigencia

    INSERT INTO fare_quotes (
        id = quote_id,
        quote_type = 'ON_DEMAND',
        route_id = NULL,
        origin_point = ST_SetSRID(ST_Point(origin_lng, origin_lat), 4326),
        destination_point = ST_SetSRID(ST_Point(dest_lng, dest_lat), 4326),
        seats = 1,
        fare_per_seat = fare,
        total_amount = fare,
        currency = 'USD',
        platform_fee = platform_fee,
        driver_earning = driver_earning,
        occupancy_multiplier = 1.00,
        peak_multiplier = 1.00,  # on-demand no usa peak (usa surge)
        holiday_multiplier = 1.00,
        surge_multiplier = surge_multiplier,
        distance_km = distance_km,
        duration_min = duration_min,
        pricing_rule_id = rule.id,
        category_id = category_id,
        zone_id = origin_zone.id,
        night_surcharge = night_surcharge,
        airport_fee = airport_fee,
        polyline = polyline,
        expires_at = expires_at,
        created_at = now()
    )

    redis.setex(f"quote:{quote_id}", 120, json(quote))

    RETURN FareQuote(
        quote_id = quote_id,
        fare = fare,
        currency = 'USD',
        distance_km = round(distance_km, 2),
        duration_min = round(duration_min, 1),
        surge_multiplier = surge_multiplier,
        expires_at = expires_at,
        polyline = polyline,
        breakdown = {
            "base_fare": float(rule.base_fare),
            "distance_charge": round(distance_charge, 2),
            "time_charge": round(time_charge, 2),
            "surge_multiplier": surge_multiplier,
            "category_multiplier": category.multiplier,
            "night_surcharge": night_surcharge,
            "airport_fee": airport_fee,
            "platform_fee": platform_fee,
            "driver_earning": driver_earning
        }
    )
```

### Ejemplos Numéricos (Modo Privado)

**Valores de referencia** (private_pricing_rules, categoría Estándar):

| Parámetro | Estándar | Ejecutivo | XL |
|-----------|----------|-----------|-----|
| `base_fare` | $1.50 | $2.50 | $2.00 |
| `per_km` | $0.40 | $0.65 | $0.55 |
| `per_min` | $0.10 | $0.15 | $0.12 |
| `min_fare` | $3.00 | $5.00 | $4.00 |
| `night_surcharge` | $1.50 | $2.00 | $1.75 |
| `airport_fee` | $2.00 | $3.00 | $2.50 |
| `surge_cap` | 5.0x | 3.0x | 4.0x |
| `category.multiplier` | 1.00 | 1.50 | 1.30 |

#### Ejemplo P1: Estándar, 8 km, 20 min, sin surge, día

```
Categoría: Estándar (mult 1.00)
Ruta: La Carolina → Cumbayá (8 km, 20 min con tráfico)
Hora: 10:00 (día, no pico, no festivo)
Surge: ninguno (1.00)

1. fare = base_fare                         = $1.50
2. fare += per_km × 8                      = $1.50 + $3.20 = $4.70
3. fare += per_min × 20                    = $4.70 + $2.00 = $6.70
4. max(fare, min_fare) = max($6.70, $3.00)  = $6.70
5. fare × surge (1.00)                     = $6.70
6. fare × category_mult (1.00)             = $6.70
7. night_surcharge = $0 (10:00)
8. airport_fee = $0

RESULTADO: fare = $6.70
  platform_fee (20%) = $1.34
  driver_earning = $5.36
```

#### Ejemplo P2: Ejecutivo, 15 km, 35 min, surge 1.8x, noche

```
Categoría: Ejecutivo (mult 1.50)
Ruta: Centro Histórico → Aeropuerto Quito (15 km, 35 min)
Hora: 23:30 (noche + aeropuerto)
Surge: 1.8x (zona centro sábado noche)

1. fare = base_fare                         = $2.50
2. fare += per_km × 15                     = $2.50 + $9.75 = $12.25
3. fare += per_min × 35                    = $12.25 + $5.25 = $17.50
4. max(fare, min_fare) = max($17.50, $5.00) = $17.50
5. fare × surge (min(1.8, cap 3.0) = 1.8)  = $17.50 × 1.80 = $31.50
6. fare × category_mult (1.50)             = $31.50 × 1.50 = $47.25
7. night_surcharge (23:30 → sí)            = $47.25 + $2.00 = $49.25
8. airport_fee (destino aeropuerto → sí)   = $49.25 + $3.00 = $52.25
9. max(fare, min_fare) = max($52.25, $5.00) = $52.25

RESULTADO: fare = $52.25
  platform_fee (25% ejecutivo) = $13.06
  driver_earning = $39.19
```

#### Ejemplo P3: XL, 5 km, 12 min, distancia corta aplica mínimo

```
Categoría: XL (mult 1.30)
Ruta: La Floresta → La Mariscal (5 km, 12 min)
Hora: 14:00 (día, sin surge)

1. fare = base_fare                         = $2.00
2. fare += per_km × 5                      = $2.00 + $2.75 = $4.75
3. fare += per_min × 12                    = $4.75 + $1.44 = $6.19
4. max(fare, min_fare) = max($6.19, $4.00)  = $6.19
5. fare × surge (1.00)                     = $6.19
6. fare × category_mult (1.30)             = $6.19 × 1.30 = $8.05
7. night_surcharge = $0
8. airport_fee = $0

RESULTADO: fare = $8.05
  platform_fee (20%) = $1.61
  driver_earning = $6.44
```
