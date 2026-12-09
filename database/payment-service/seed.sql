-- ============================================================
-- RUKY — payment-service — Datos de arranque (seed)
-- Ejecutar DESPUÉS de 001_initial_schema.sql
-- ============================================================

-- Comisión global default: 20% plataforma, 80% conductor
-- category_id = NULL y route_id = NULL → aplica como fallback global
INSERT INTO fee_configs (id, category_id, route_id, platform_pct, driver_pct, valid_from) VALUES
    ('fc000000-0000-4000-8000-000000000001', NULL, NULL, 0.2000, 0.8000, NOW());

-- Comisión para categoría Ejecutivo: 25% plataforma, 75% conductor
INSERT INTO fee_configs (id, category_id, route_id, platform_pct, driver_pct, valid_from) VALUES
    ('fc000000-0000-4000-8000-000000000002', 'cat00000-0000-4000-8000-000000000002', NULL, 0.2500, 0.7500, NOW());

-- Saldo inicial del conductor de prueba (driver_id del auth seed)
INSERT INTO driver_balances (driver_id, available, pending, total_earned, currency) VALUES
    ('d0000000-0000-4000-8000-000000000001', 0, 0, 0, 'USD');
