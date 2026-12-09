-- ============================================================
-- RUKY — auth-service — Datos de arranque (seed)
-- Ejecutar DESPUÉS de 001_initial_schema.sql
-- ============================================================

-- Super administrador inicial
INSERT INTO users (id, phone, email, first_name, last_name, role, status, language)
VALUES (
    'a0000000-0000-4000-8000-000000000001',
    '+593990000001',
    'admin@ruky.com',
    'Admin',
    'Ruky',
    'SUPER_ADMIN',
    'ACTIVE',
    'es'
);

-- Cuenta de soporte técnico
INSERT INTO users (id, phone, email, first_name, last_name, role, status, language)
VALUES (
    'a0000000-0000-4000-8000-000000000002',
    '+593990000002',
    'soporte@ruky.com',
    'Soporte',
    'Ruky',
    'SUPPORT',
    'ACTIVE',
    'es'
);

-- Usuario de prueba CLIENT
INSERT INTO users (id, phone, email, first_name, last_name, role, status, language)
VALUES (
    'c0000000-0000-4000-8000-000000000001',
    '+593991111111',
    'cliente.test@ruky.com',
    'María',
    'García',
    'CLIENT',
    'ACTIVE',
    'es'
);

-- Usuario de prueba DRIVER
INSERT INTO users (id, phone, email, first_name, last_name, role, status, language)
VALUES (
    'd0000000-0000-4000-8000-000000000001',
    '+593992222222',
    'conductor.test@ruky.com',
    'Juan',
    'Pérez',
    'DRIVER',
    'ACTIVE',
    'es'
);
