-- ============================================================
-- RUKY — pricing-service — Datos de arranque (seed)
-- Ejecutar DESPUÉS de 001_initial_schema.sql
-- ============================================================

-- Nota: fee_configs reside en payment-service, pero el seed
-- de pricing se incluye aquí como referencia cruzada.
-- Ejecutar este seed en payment_db.

-- Este archivo se ejecuta en pricing_db:
-- (pricing-service no tiene tablas con datos iniciales propios;
--  las reglas de tarifa se crean por admin al crear rutas)

-- ============================================================
-- Seed para payment-service/fee_configs (ejecutar en payment_db)
-- Se incluye aquí por la referencia lógica desde pricing
-- ============================================================

-- IMPORTANTE: Ejecutar las siguientes sentencias en payment_db

-- Comisión global default: 20% plataforma, 80% conductor
-- INSERT INTO fee_configs (id, category_id, route_id, platform_pct, driver_pct, valid_from) VALUES
--     ('fc000000-0000-4000-8000-000000000001', NULL, NULL, 0.2000, 0.8000, NOW());

-- Para ejecutarlo directamente, usar el seed de payment-service.
