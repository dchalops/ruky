-- ============================================================
-- RUKY — catalog-service — Datos de arranque (seed)
-- Ejecutar DESPUÉS de 001_initial_schema.sql
-- ============================================================

-- ============================================================
-- Categorías de servicio
-- ============================================================
INSERT INTO service_categories (id, name, description, multiplier, min_fare, sort_order) VALUES
    ('cat00000-0000-4000-8000-000000000001', 'Estándar',  'Servicio compartido o privado estándar',    1.0000, 1.5000, 1),
    ('cat00000-0000-4000-8000-000000000002', 'Ejecutivo', 'Vehículo de gama alta, servicio premium',   1.5000, 3.0000, 2),
    ('cat00000-0000-4000-8000-000000000003', 'XL',        'Vehículo con capacidad para 6+ pasajeros', 1.3000, 2.5000, 3);

-- ============================================================
-- Zona operativa: Quito Metropolitano
-- Polígono aproximado del Distrito Metropolitano de Quito
-- ============================================================
INSERT INTO operating_zones (id, name, polygon, active) VALUES (
    'oz000000-0000-4000-8000-000000000001',
    'Quito Metropolitano',
    ST_GeomFromText(
        'POLYGON((' ||
            '-78.6000 -0.3500,' ||
            '-78.3500 -0.3500,' ||
            '-78.3500 -0.0500,' ||
            '-78.6000 -0.0500,' ||
            '-78.6000 -0.3500' ||
        '))',
        4326
    ),
    TRUE
);

-- ============================================================
-- Parámetros del sistema
-- ============================================================
INSERT INTO system_parameters (key, value, description, data_type) VALUES
    ('max_seats_per_booking',          '4',    'Máximo de asientos por reserva individual',                'INTEGER'),
    ('otp_ttl_minutes',                '5',    'Tiempo de vida del código OTP en minutos',                 'INTEGER'),
    ('otp_max_attempts',               '5',    'Intentos máximos de verificación de OTP',                  'INTEGER'),
    ('cancellation_window_free_minutes','30',   'Minutos antes de salida para cancelación gratuita',        'INTEGER'),
    ('platform_commission_pct',        '0.20', 'Comisión de la plataforma (20%)',                          'DECIMAL'),
    ('dispatch_timeout_seconds',       '15',   'Timeout de respuesta del conductor en dispatch on-demand',  'INTEGER'),
    ('dispatch_max_attempts',          '3',    'Intentos máximos de dispatch a conductores',                'INTEGER'),
    ('dispatch_search_radius_m',       '3000', 'Radio inicial de búsqueda de conductores (metros)',         'INTEGER'),
    ('gps_ping_interval_active_s',     '3',    'Intervalo GPS durante viaje activo (segundos)',             'INTEGER'),
    ('gps_ping_interval_idle_s',       '10',   'Intervalo GPS en espera (segundos)',                        'INTEGER'),
    ('quote_expiry_minutes',           '5',    'Tiempo de vigencia de una cotización de tarifa',            'INTEGER'),
    ('refresh_token_ttl_days',         '30',   'Tiempo de vida del refresh token en días',                  'INTEGER'),
    ('access_token_ttl_minutes',       '15',   'Tiempo de vida del access token en minutos',                'INTEGER');

-- ============================================================
-- Feriados de Ecuador 2026 (principales)
-- ============================================================
INSERT INTO holidays (date, name, country) VALUES
    ('2026-01-01', 'Año Nuevo',                    'EC'),
    ('2026-02-16', 'Carnaval',                     'EC'),
    ('2026-02-17', 'Carnaval',                     'EC'),
    ('2026-04-03', 'Viernes Santo',                'EC'),
    ('2026-05-01', 'Día del Trabajo',              'EC'),
    ('2026-05-24', 'Batalla de Pichincha',         'EC'),
    ('2026-08-10', 'Primer Grito de Independencia','EC'),
    ('2026-10-09', 'Independencia de Guayaquil',   'EC'),
    ('2026-11-02', 'Día de los Difuntos',          'EC'),
    ('2026-11-03', 'Independencia de Cuenca',      'EC'),
    ('2026-12-06', 'Fundación de Quito',           'EC'),
    ('2026-12-25', 'Navidad',                      'EC');
