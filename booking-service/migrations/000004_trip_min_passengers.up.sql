-- ============================================================
-- RUKY — booking-service — Migration 000004_trip_min_passengers
-- Regla de cupo mínimo: TRIP_MIN_PASSENGERS_CHECK_HOURS (3) antes de la
-- salida se revisa si el viaje alcanzó el mínimo de pasajeros de la ruta.
-- min_passengers_checked_at marca los viajes confirmados (alcanzaron el
-- mínimo); los que no lo alcanzan se cancelan con cancel_reason
-- MIN_PASSENGERS_NOT_MET. Idempotente.
-- ============================================================

ALTER TABLE trip_instances ADD COLUMN IF NOT EXISTS min_passengers_checked_at TIMESTAMPTZ;

COMMENT ON COLUMN trip_instances.min_passengers_checked_at IS
  'Momento en que el viaje pasó la revisión de cupo mínimo (NULL = aún no revisado)';

CREATE INDEX IF NOT EXISTS idx_trip_instances_min_check_pending
  ON trip_instances (departure_date)
  WHERE min_passengers_checked_at IS NULL AND status IN ('SCHEDULED', 'OPEN');
