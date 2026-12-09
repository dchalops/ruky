-- ============================================================
-- RUKY — booking-service — Migration 000006_driver_min_decision
-- Unidad bajo el mínimo de pasajeros a las 3 h: ya no se cancela sola, se
-- pregunta al conductor si la realiza. Plazo final: 15 min antes de la salida
-- (el pasajero recibe la decisión al menos 15 min antes). Idempotente.
-- ============================================================

ALTER TABLE trip_instances ADD COLUMN IF NOT EXISTS min_decision_requested_at TIMESTAMPTZ;
ALTER TABLE trip_instances ADD COLUMN IF NOT EXISTS min_decision VARCHAR(10);

COMMENT ON COLUMN trip_instances.min_decision_requested_at IS
  'Cuándo se pidió al conductor confirmar la ruta por no llegar al mínimo';
COMMENT ON COLUMN trip_instances.min_decision IS 'ACCEPTED | DECLINED (decisión del conductor)';
