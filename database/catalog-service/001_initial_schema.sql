-- ============================================================
-- RUKY — catalog-service — Migración inicial V001
-- Base de datos: catalog_db  |  PostgreSQL 16 + PostGIS
-- ============================================================

SET client_encoding = 'UTF8';

CREATE EXTENSION IF NOT EXISTS "uuid-ossp";
CREATE EXTENSION IF NOT EXISTS "pgcrypto";
CREATE EXTENSION IF NOT EXISTS "postgis";

-- ============================================================
-- Función reutilizable: actualización automática de updated_at
-- ============================================================
CREATE OR REPLACE FUNCTION set_updated_at()
RETURNS TRIGGER AS $$
BEGIN
    NEW.updated_at = NOW();
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- ============================================================
-- Tipos enumerados
-- ============================================================
CREATE TYPE vehicle_status   AS ENUM ('ACTIVE','INACTIVE','MAINTENANCE');
CREATE TYPE sys_param_type   AS ENUM ('STRING','INTEGER','DECIMAL','BOOLEAN','JSON');

-- ============================================================
-- Tabla: service_categories
-- Categorías de servicio: Estándar, Ejecutivo, XL, etc.
-- ============================================================
CREATE TABLE service_categories (
    id          UUID          PRIMARY KEY DEFAULT gen_random_uuid(),
    name        VARCHAR(50)   NOT NULL,
    description VARCHAR(200),
    multiplier  NUMERIC(5,4)  NOT NULL DEFAULT 1.0000,
    min_fare    NUMERIC(14,4),
    icon_url    VARCHAR(500),
    active      BOOLEAN       NOT NULL DEFAULT TRUE,
    sort_order  SMALLINT      NOT NULL DEFAULT 0,
    created_at  TIMESTAMPTZ   NOT NULL DEFAULT NOW(),
    updated_at  TIMESTAMPTZ   NOT NULL DEFAULT NOW()
);

COMMENT ON TABLE  service_categories IS 'Categorías de servicio disponibles (Estándar, Ejecutivo, XL)';
COMMENT ON COLUMN service_categories.id          IS 'PK UUID v4';
COMMENT ON COLUMN service_categories.name        IS 'Nombre de la categoría';
COMMENT ON COLUMN service_categories.description IS 'Descripción breve de la categoría';
COMMENT ON COLUMN service_categories.multiplier  IS 'Multiplicador sobre la tarifa base (1.0000 = sin recargo)';
COMMENT ON COLUMN service_categories.min_fare    IS 'Tarifa mínima en USD para esta categoría';
COMMENT ON COLUMN service_categories.icon_url    IS 'URL del ícono representativo';
COMMENT ON COLUMN service_categories.active      IS 'true = visible para clientes';
COMMENT ON COLUMN service_categories.sort_order  IS 'Orden de presentación en la UI';
COMMENT ON COLUMN service_categories.created_at  IS 'Fecha de creación';
COMMENT ON COLUMN service_categories.updated_at  IS 'Última modificación (trigger automático)';

CREATE TRIGGER trg_service_categories_updated_at
    BEFORE UPDATE ON service_categories
    FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- ============================================================
-- Tabla: vehicles
-- Vehículos registrados en la plataforma.
-- ============================================================
CREATE TABLE vehicles (
    id                      UUID           PRIMARY KEY DEFAULT gen_random_uuid(),
    plate                   VARCHAR(10)    UNIQUE NOT NULL,
    brand                   VARCHAR(50)    NOT NULL,
    model                   VARCHAR(50)    NOT NULL,
    color                   VARCHAR(30)    NOT NULL,
    year                    SMALLINT       NOT NULL,
    capacity                SMALLINT       NOT NULL DEFAULT 4,
    category_id             UUID           REFERENCES service_categories(id) ON DELETE SET NULL,
    photo_url               VARCHAR(500),
    status                  vehicle_status NOT NULL DEFAULT 'ACTIVE',
    soat_expiry             DATE,
    tech_inspection_expiry  DATE,
    owner_driver_id         UUID,
    created_at              TIMESTAMPTZ    NOT NULL DEFAULT NOW(),
    updated_at              TIMESTAMPTZ    NOT NULL DEFAULT NOW(),
    deleted_at              TIMESTAMPTZ
);

COMMENT ON TABLE  vehicles IS 'Vehículos registrados en la plataforma';
COMMENT ON COLUMN vehicles.id                     IS 'PK UUID v4';
COMMENT ON COLUMN vehicles.plate                  IS 'Placa del vehículo (única)';
COMMENT ON COLUMN vehicles.brand                  IS 'Marca: Toyota, Hyundai, Kia, etc.';
COMMENT ON COLUMN vehicles.model                  IS 'Modelo: Corolla, Accent, Rio, etc.';
COMMENT ON COLUMN vehicles.color                  IS 'Color del vehículo';
COMMENT ON COLUMN vehicles.year                   IS 'Año del vehículo';
COMMENT ON COLUMN vehicles.capacity               IS 'Capacidad de pasajeros (default 4)';
COMMENT ON COLUMN vehicles.category_id            IS 'FK → service_categories.id';
COMMENT ON COLUMN vehicles.photo_url              IS 'Foto del vehículo (S3)';
COMMENT ON COLUMN vehicles.status                 IS 'Estado: ACTIVE, INACTIVE, MAINTENANCE';
COMMENT ON COLUMN vehicles.soat_expiry            IS 'Fecha de vencimiento del SOAT';
COMMENT ON COLUMN vehicles.tech_inspection_expiry IS 'Fecha de vencimiento de la revisión técnica';
COMMENT ON COLUMN vehicles.owner_driver_id        IS 'user_id del conductor propietario (auth-service)';
COMMENT ON COLUMN vehicles.created_at             IS 'Fecha de registro';
COMMENT ON COLUMN vehicles.updated_at             IS 'Última modificación (trigger automático)';
COMMENT ON COLUMN vehicles.deleted_at             IS 'Soft delete';

CREATE TRIGGER trg_vehicles_updated_at
    BEFORE UPDATE ON vehicles
    FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- ============================================================
-- Tabla: routes
-- Rutas fijas compartidas definidas por el admin.
-- ============================================================
CREATE TABLE routes (
    id                UUID                      PRIMARY KEY DEFAULT gen_random_uuid(),
    name              VARCHAR(100)              NOT NULL,
    description       VARCHAR(500),
    origin_name       VARCHAR(150),
    destination_name  VARCHAR(150),
    polyline          GEOMETRY(LineString,4326)  NOT NULL,
    total_distance_km NUMERIC(8,2),
    active            BOOLEAN                   NOT NULL DEFAULT TRUE,
    created_by        UUID,
    created_at        TIMESTAMPTZ               NOT NULL DEFAULT NOW(),
    updated_at        TIMESTAMPTZ               NOT NULL DEFAULT NOW(),
    deleted_at        TIMESTAMPTZ
);

COMMENT ON TABLE  routes IS 'Rutas fijas compartidas (Modo 1) definidas por administrador';
COMMENT ON COLUMN routes.id                IS 'PK UUID v4';
COMMENT ON COLUMN routes.name              IS 'Nombre de la ruta (ej: Centro-Norte Express)';
COMMENT ON COLUMN routes.description       IS 'Descripción de la ruta';
COMMENT ON COLUMN routes.origin_name       IS 'Nombre del punto de origen';
COMMENT ON COLUMN routes.destination_name  IS 'Nombre del punto de destino';
COMMENT ON COLUMN routes.polyline          IS 'Geometría de la ruta (LineString SRID 4326)';
COMMENT ON COLUMN routes.total_distance_km IS 'Distancia total en kilómetros (Mapbox Directions)';
COMMENT ON COLUMN routes.active            IS 'true = visible y reservable por clientes';
COMMENT ON COLUMN routes.created_by        IS 'user_id del admin que creó la ruta (auth-service)';
COMMENT ON COLUMN routes.created_at        IS 'Fecha de creación';
COMMENT ON COLUMN routes.updated_at        IS 'Última modificación (trigger automático)';
COMMENT ON COLUMN routes.deleted_at        IS 'Soft delete';

CREATE TRIGGER trg_routes_updated_at
    BEFORE UPDATE ON routes
    FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- ============================================================
-- Tabla: stops
-- Paradas geolocalizadas dentro de una ruta.
-- ============================================================
CREATE TABLE stops (
    id                    UUID                 PRIMARY KEY DEFAULT gen_random_uuid(),
    route_id              UUID                 NOT NULL REFERENCES routes(id) ON DELETE CASCADE,
    sequence              SMALLINT             NOT NULL,
    name                  VARCHAR(150)         NOT NULL,
    address               VARCHAR(300),
    geo                   GEOMETRY(Point,4326) NOT NULL,
    geofence              GEOMETRY(Polygon,4326),
    avg_minutes_from_start NUMERIC(6,2),
    created_at            TIMESTAMPTZ          NOT NULL DEFAULT NOW(),
    updated_at            TIMESTAMPTZ          NOT NULL DEFAULT NOW(),
    UNIQUE (route_id, sequence)
);

COMMENT ON TABLE  stops IS 'Paradas geolocalizadas dentro de una ruta compartida';
COMMENT ON COLUMN stops.id                     IS 'PK UUID v4';
COMMENT ON COLUMN stops.route_id               IS 'FK → routes.id';
COMMENT ON COLUMN stops.sequence               IS 'Orden secuencial de la parada dentro de la ruta';
COMMENT ON COLUMN stops.name                   IS 'Nombre de la parada (ej: Av. Amazonas)';
COMMENT ON COLUMN stops.address                IS 'Dirección legible de la parada';
COMMENT ON COLUMN stops.geo                    IS 'Coordenada punto (SRID 4326)';
COMMENT ON COLUMN stops.geofence               IS 'Polígono de geovalla para detección de llegada';
COMMENT ON COLUMN stops.avg_minutes_from_start IS 'Minutos promedio desde el inicio de la ruta hasta esta parada';
COMMENT ON COLUMN stops.created_at             IS 'Fecha de creación';
COMMENT ON COLUMN stops.updated_at             IS 'Última modificación (trigger automático)';

CREATE TRIGGER trg_stops_updated_at
    BEFORE UPDATE ON stops
    FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- ============================================================
-- Tabla: schedules
-- Horarios de salida para cada ruta.
-- ============================================================
CREATE TABLE schedules (
    id             UUID       PRIMARY KEY DEFAULT gen_random_uuid(),
    route_id       UUID       NOT NULL REFERENCES routes(id) ON DELETE CASCADE,
    day_of_week    SMALLINT[] NOT NULL,
    departure_time TIME       NOT NULL,
    active         BOOLEAN    NOT NULL DEFAULT TRUE,
    vehicle_id     UUID       REFERENCES vehicles(id) ON DELETE SET NULL,
    driver_id      UUID,
    created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at     TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

COMMENT ON TABLE  schedules IS 'Horarios de salida recurrentes por ruta y días de la semana';
COMMENT ON COLUMN schedules.id             IS 'PK UUID v4';
COMMENT ON COLUMN schedules.route_id       IS 'FK → routes.id';
COMMENT ON COLUMN schedules.day_of_week    IS 'Días: array de SMALLINT (0=Domingo … 6=Sábado)';
COMMENT ON COLUMN schedules.departure_time IS 'Hora de salida (sin zona, se asume America/Guayaquil)';
COMMENT ON COLUMN schedules.active         IS 'true = horario operativo';
COMMENT ON COLUMN schedules.vehicle_id     IS 'FK → vehicles.id (vehículo asignado, nullable)';
COMMENT ON COLUMN schedules.driver_id      IS 'user_id del conductor asignado (auth-service)';
COMMENT ON COLUMN schedules.created_at     IS 'Fecha de creación';
COMMENT ON COLUMN schedules.updated_at     IS 'Última modificación (trigger automático)';

CREATE TRIGGER trg_schedules_updated_at
    BEFORE UPDATE ON schedules
    FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- ============================================================
-- Tabla: schedule_exceptions
-- Excepciones a horarios (cancelaciones por feriados, etc.)
-- ============================================================
CREATE TABLE schedule_exceptions (
    id               UUID    PRIMARY KEY DEFAULT gen_random_uuid(),
    schedule_id      UUID    NOT NULL REFERENCES schedules(id) ON DELETE CASCADE,
    exception_date   DATE    NOT NULL,
    reason           VARCHAR(200),
    cancelled        BOOLEAN NOT NULL DEFAULT TRUE,
    alternative_time TIME,
    created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (schedule_id, exception_date)
);

COMMENT ON TABLE  schedule_exceptions IS 'Excepciones puntuales a un horario (feriado, mantenimiento, etc.)';
COMMENT ON COLUMN schedule_exceptions.id               IS 'PK UUID v4';
COMMENT ON COLUMN schedule_exceptions.schedule_id      IS 'FK → schedules.id';
COMMENT ON COLUMN schedule_exceptions.exception_date   IS 'Fecha específica de la excepción';
COMMENT ON COLUMN schedule_exceptions.reason           IS 'Motivo de la excepción';
COMMENT ON COLUMN schedule_exceptions.cancelled        IS 'true = horario cancelado ese día; false = modificado';
COMMENT ON COLUMN schedule_exceptions.alternative_time IS 'Hora alternativa si cancelled = false';
COMMENT ON COLUMN schedule_exceptions.created_at       IS 'Fecha de creación';

-- ============================================================
-- Tabla: pricing_rules
-- Reglas de tarifa para rutas compartidas (Modo 1).
-- ============================================================
CREATE TABLE pricing_rules (
    id               UUID          PRIMARY KEY DEFAULT gen_random_uuid(),
    route_id         UUID          NOT NULL REFERENCES routes(id) ON DELETE CASCADE,
    base_fare        NUMERIC(14,4) NOT NULL,
    per_km_fee       NUMERIC(14,4) NOT NULL DEFAULT 0,
    multiplier_4pax  NUMERIC(5,4)  NOT NULL DEFAULT 1.0000,
    multiplier_3pax  NUMERIC(5,4)  NOT NULL DEFAULT 1.2000,
    multiplier_2pax  NUMERIC(5,4)  NOT NULL DEFAULT 1.5000,
    multiplier_1pax  NUMERIC(5,4)  NOT NULL DEFAULT 2.0000,
    peak_hours       JSONB,
    holiday_multiplier NUMERIC(5,4) NOT NULL DEFAULT 1.0000,
    valid_from       TIMESTAMPTZ   NOT NULL,
    valid_to         TIMESTAMPTZ,
    created_by       UUID,
    created_at       TIMESTAMPTZ   NOT NULL DEFAULT NOW()
);

COMMENT ON TABLE  pricing_rules IS 'Reglas de tarifa para rutas compartidas — solo una activa por ruta en un instante';
COMMENT ON COLUMN pricing_rules.id                 IS 'PK UUID v4';
COMMENT ON COLUMN pricing_rules.route_id           IS 'FK → routes.id';
COMMENT ON COLUMN pricing_rules.base_fare          IS 'Tarifa base por asiento en USD';
COMMENT ON COLUMN pricing_rules.per_km_fee         IS 'Tarifa adicional por km en USD';
COMMENT ON COLUMN pricing_rules.multiplier_4pax    IS 'Multiplicador cuando van 4 pasajeros (lleno = 1.0)';
COMMENT ON COLUMN pricing_rules.multiplier_3pax    IS 'Multiplicador cuando van 3 pasajeros';
COMMENT ON COLUMN pricing_rules.multiplier_2pax    IS 'Multiplicador cuando van 2 pasajeros';
COMMENT ON COLUMN pricing_rules.multiplier_1pax    IS 'Multiplicador cuando va 1 pasajero (máximo)';
COMMENT ON COLUMN pricing_rules.peak_hours         IS 'Horas pico como JSONB: [{"from":"07:00","to":"09:00","multiplier":1.2}]';
COMMENT ON COLUMN pricing_rules.holiday_multiplier IS 'Multiplicador adicional en días feriados';
COMMENT ON COLUMN pricing_rules.valid_from         IS 'Inicio de vigencia de la regla';
COMMENT ON COLUMN pricing_rules.valid_to           IS 'Fin de vigencia (null = vigente indefinidamente)';
COMMENT ON COLUMN pricing_rules.created_by         IS 'user_id del admin que creó la regla (auth-service)';
COMMENT ON COLUMN pricing_rules.created_at         IS 'Fecha de creación';

-- Índice parcial: solo una regla activa por ruta a la vez
CREATE UNIQUE INDEX idx_pr_active_per_route
    ON pricing_rules (route_id)
    WHERE valid_to IS NULL;
COMMENT ON INDEX idx_pr_active_per_route IS 'Garantiza una sola regla vigente (valid_to IS NULL) por ruta';

-- ============================================================
-- Tabla: private_pricing_rules
-- [ASUMIDO] Reglas de tarifa para taxi privado on-demand (Fase 2).
-- ============================================================
CREATE TABLE private_pricing_rules (
    id                  UUID          PRIMARY KEY DEFAULT gen_random_uuid(),
    category_id         UUID          REFERENCES service_categories(id) ON DELETE SET NULL,
    base_fare           NUMERIC(14,4) NOT NULL,
    per_km_fare         NUMERIC(14,4) NOT NULL,
    per_minute_fare     NUMERIC(14,4) NOT NULL,
    min_fare            NUMERIC(14,4) NOT NULL,
    max_fare            NUMERIC(14,4),
    surge_multiplier_cap NUMERIC(5,4) NOT NULL DEFAULT 3.0000,
    cancellation_fee    NUMERIC(14,4) NOT NULL DEFAULT 0,
    valid_from          TIMESTAMPTZ   NOT NULL,
    valid_to            TIMESTAMPTZ,
    created_by          UUID,
    created_at          TIMESTAMPTZ   NOT NULL DEFAULT NOW()
);

COMMENT ON TABLE  private_pricing_rules IS '[Fase 2] Reglas de tarifa para taxi privado on-demand';
COMMENT ON COLUMN private_pricing_rules.id                   IS 'PK UUID v4';
COMMENT ON COLUMN private_pricing_rules.category_id          IS 'FK → service_categories.id (Estándar, Ejecutivo, XL)';
COMMENT ON COLUMN private_pricing_rules.base_fare            IS 'Tarifa base fija por viaje en USD (banderazo)';
COMMENT ON COLUMN private_pricing_rules.per_km_fare          IS 'Tarifa por kilómetro en USD';
COMMENT ON COLUMN private_pricing_rules.per_minute_fare      IS 'Tarifa por minuto en USD';
COMMENT ON COLUMN private_pricing_rules.min_fare             IS 'Tarifa mínima del viaje en USD';
COMMENT ON COLUMN private_pricing_rules.max_fare             IS 'Tarifa máxima (techo de protección, nullable)';
COMMENT ON COLUMN private_pricing_rules.surge_multiplier_cap IS 'Techo del multiplicador por alta demanda (max 3.0)';
COMMENT ON COLUMN private_pricing_rules.cancellation_fee     IS 'Tarifa fija de cancelación en USD';
COMMENT ON COLUMN private_pricing_rules.valid_from           IS 'Inicio de vigencia';
COMMENT ON COLUMN private_pricing_rules.valid_to             IS 'Fin de vigencia (null = vigente)';
COMMENT ON COLUMN private_pricing_rules.created_by           IS 'user_id del admin que creó la regla (auth-service)';
COMMENT ON COLUMN private_pricing_rules.created_at           IS 'Fecha de creación';

CREATE UNIQUE INDEX idx_ppr_active_per_category
    ON private_pricing_rules (category_id)
    WHERE valid_to IS NULL;
COMMENT ON INDEX idx_ppr_active_per_category IS 'Una sola regla vigente por categoría';

-- ============================================================
-- Tabla: surge_zones
-- Zonas con multiplicador de precio por alta demanda.
-- ============================================================
CREATE TABLE surge_zones (
    id           UUID                     PRIMARY KEY DEFAULT gen_random_uuid(),
    name         VARCHAR(100)             NOT NULL,
    polygon      GEOMETRY(Polygon,4326)   NOT NULL,
    multiplier   NUMERIC(5,4)             NOT NULL,
    active_from  TIME,
    active_to    TIME,
    days_of_week SMALLINT[],
    active       BOOLEAN                  NOT NULL DEFAULT TRUE,
    created_at   TIMESTAMPTZ              NOT NULL DEFAULT NOW(),
    updated_at   TIMESTAMPTZ              NOT NULL DEFAULT NOW()
);

COMMENT ON TABLE  surge_zones IS 'Zonas geográficas con multiplicador de precio por alta demanda';
COMMENT ON COLUMN surge_zones.id           IS 'PK UUID v4';
COMMENT ON COLUMN surge_zones.name         IS 'Nombre de la zona (ej: Centro Histórico)';
COMMENT ON COLUMN surge_zones.polygon      IS 'Polígono de la zona (SRID 4326)';
COMMENT ON COLUMN surge_zones.multiplier   IS 'Multiplicador de tarifa (ej: 1.5000 = +50%)';
COMMENT ON COLUMN surge_zones.active_from  IS 'Hora de inicio de vigencia diaria';
COMMENT ON COLUMN surge_zones.active_to    IS 'Hora de fin de vigencia diaria';
COMMENT ON COLUMN surge_zones.days_of_week IS 'Días activos: array de SMALLINT (0=Dom … 6=Sáb)';
COMMENT ON COLUMN surge_zones.active       IS 'true = zona activa';
COMMENT ON COLUMN surge_zones.created_at   IS 'Fecha de creación';
COMMENT ON COLUMN surge_zones.updated_at   IS 'Última modificación (trigger automático)';

CREATE TRIGGER trg_surge_zones_updated_at
    BEFORE UPDATE ON surge_zones
    FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- ============================================================
-- Tabla: operating_zones
-- Zonas donde la plataforma opera (polígono de cobertura).
-- ============================================================
CREATE TABLE operating_zones (
    id         UUID                    PRIMARY KEY DEFAULT gen_random_uuid(),
    name       VARCHAR(100)            NOT NULL,
    polygon    GEOMETRY(Polygon,4326)  NOT NULL,
    active     BOOLEAN                 NOT NULL DEFAULT TRUE,
    created_at TIMESTAMPTZ             NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ             NOT NULL DEFAULT NOW()
);

COMMENT ON TABLE  operating_zones IS 'Zonas geográficas de operación de la plataforma';
COMMENT ON COLUMN operating_zones.id         IS 'PK UUID v4';
COMMENT ON COLUMN operating_zones.name       IS 'Nombre de la zona (ej: Quito Metropolitano)';
COMMENT ON COLUMN operating_zones.polygon    IS 'Polígono de cobertura (SRID 4326)';
COMMENT ON COLUMN operating_zones.active     IS 'true = zona activa';
COMMENT ON COLUMN operating_zones.created_at IS 'Fecha de creación';
COMMENT ON COLUMN operating_zones.updated_at IS 'Última modificación (trigger automático)';

CREATE TRIGGER trg_operating_zones_updated_at
    BEFORE UPDATE ON operating_zones
    FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- ============================================================
-- Tabla: holidays
-- Calendario de feriados para ajustes de tarifa y horarios.
-- ============================================================
CREATE TABLE holidays (
    id         UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
    date       DATE        UNIQUE NOT NULL,
    name       VARCHAR(100) NOT NULL,
    country    VARCHAR(5)  NOT NULL DEFAULT 'EC',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

COMMENT ON TABLE  holidays IS 'Calendario de feriados nacionales y locales';
COMMENT ON COLUMN holidays.id         IS 'PK UUID v4';
COMMENT ON COLUMN holidays.date       IS 'Fecha del feriado (UNIQUE)';
COMMENT ON COLUMN holidays.name       IS 'Nombre del feriado';
COMMENT ON COLUMN holidays.country    IS 'Código de país ISO 3166-1 alpha-2';
COMMENT ON COLUMN holidays.created_at IS 'Fecha de registro';

-- ============================================================
-- Tabla: system_parameters
-- Parámetros globales configurables del sistema.
-- ============================================================
CREATE TABLE system_parameters (
    key         VARCHAR(100) PRIMARY KEY,
    value       TEXT         NOT NULL,
    description VARCHAR(300),
    data_type   sys_param_type NOT NULL DEFAULT 'STRING',
    updated_by  UUID,
    updated_at  TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);

COMMENT ON TABLE  system_parameters IS 'Parámetros globales del sistema (key-value configurable)';
COMMENT ON COLUMN system_parameters.key         IS 'Clave única del parámetro';
COMMENT ON COLUMN system_parameters.value       IS 'Valor almacenado como texto (parsear según data_type)';
COMMENT ON COLUMN system_parameters.description IS 'Descripción legible del parámetro';
COMMENT ON COLUMN system_parameters.data_type   IS 'Tipo: STRING, INTEGER, DECIMAL, BOOLEAN, JSON';
COMMENT ON COLUMN system_parameters.updated_by  IS 'user_id del admin que modificó (auth-service)';
COMMENT ON COLUMN system_parameters.updated_at  IS 'Última modificación';

-- ============================================================
-- ÍNDICES
-- ============================================================

-- vehicles
CREATE INDEX idx_veh_category_id ON vehicles (category_id);
COMMENT ON INDEX idx_veh_category_id IS 'B-tree FK category_id';

CREATE INDEX idx_veh_owner_driver ON vehicles (owner_driver_id) WHERE deleted_at IS NULL;
COMMENT ON INDEX idx_veh_owner_driver IS 'Vehículos activos por conductor propietario';

CREATE INDEX idx_veh_status ON vehicles (status) WHERE deleted_at IS NULL;
COMMENT ON INDEX idx_veh_status IS 'Filtrar vehículos activos por estado';

-- routes
CREATE INDEX idx_routes_polyline ON routes USING GIST (polyline);
COMMENT ON INDEX idx_routes_polyline IS 'GIST espacial — búsqueda de rutas por proximidad';

CREATE INDEX idx_routes_active ON routes (active) WHERE deleted_at IS NULL AND active = TRUE;
COMMENT ON INDEX idx_routes_active IS 'Rutas activas visibles para clientes';

-- stops
CREATE INDEX idx_stops_route_id ON stops (route_id);
COMMENT ON INDEX idx_stops_route_id IS 'B-tree FK route_id — paradas de una ruta';

CREATE INDEX idx_stops_geo ON stops USING GIST (geo);
COMMENT ON INDEX idx_stops_geo IS 'GIST espacial — paradas cercanas a un punto';

CREATE INDEX idx_stops_geofence ON stops USING GIST (geofence) WHERE geofence IS NOT NULL;
COMMENT ON INDEX idx_stops_geofence IS 'GIST espacial — detección de entrada a geovalla';

-- schedules
CREATE INDEX idx_sched_route_id ON schedules (route_id);
COMMENT ON INDEX idx_sched_route_id IS 'B-tree FK route_id — horarios de una ruta';

CREATE INDEX idx_sched_vehicle_id ON schedules (vehicle_id) WHERE vehicle_id IS NOT NULL;
COMMENT ON INDEX idx_sched_vehicle_id IS 'B-tree FK vehicle_id — horarios asignados a un vehículo';

CREATE INDEX idx_sched_active ON schedules (route_id, active) WHERE active = TRUE;
COMMENT ON INDEX idx_sched_active IS 'Horarios activos por ruta';

-- schedule_exceptions
CREATE INDEX idx_se_schedule_id ON schedule_exceptions (schedule_id);
COMMENT ON INDEX idx_se_schedule_id IS 'B-tree FK schedule_id';

CREATE INDEX idx_se_date ON schedule_exceptions (exception_date);
COMMENT ON INDEX idx_se_date IS 'Búsqueda de excepciones por fecha';

-- pricing_rules
CREATE INDEX idx_pr_route_id ON pricing_rules (route_id);
COMMENT ON INDEX idx_pr_route_id IS 'B-tree FK route_id';

-- private_pricing_rules
CREATE INDEX idx_ppr_category_id ON private_pricing_rules (category_id);
COMMENT ON INDEX idx_ppr_category_id IS 'B-tree FK category_id';

-- surge_zones
CREATE INDEX idx_sz_polygon ON surge_zones USING GIST (polygon);
COMMENT ON INDEX idx_sz_polygon IS 'GIST espacial — punto dentro de zona surge';

-- operating_zones
CREATE INDEX idx_oz_polygon ON operating_zones USING GIST (polygon);
COMMENT ON INDEX idx_oz_polygon IS 'GIST espacial — verificar si un punto está en zona operativa';

-- holidays
CREATE INDEX idx_holidays_country ON holidays (country, date);
COMMENT ON INDEX idx_holidays_country IS 'Buscar feriados por país y fecha';
