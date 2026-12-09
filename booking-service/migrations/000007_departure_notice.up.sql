-- ============================================================
-- RUKY — booking-service — Migration 000007_departure_notice
-- Aviso a los pasajeros a la hora de salida: "el conductor te espera N min"
-- (N = parámetro ROUTE_WAIT_MINUTES de catalog). Una sola vez por viaje.
-- ============================================================

ALTER TABLE trip_instances ADD COLUMN IF NOT EXISTS departure_notice_at TIMESTAMPTZ;

COMMENT ON COLUMN trip_instances.departure_notice_at IS
  'Cuándo se avisó a los pasajeros, a la hora de salida, cuánto los espera el conductor';
