-- ============================================================
-- RUKY — booking-service — Migration 000005_driver_applications
-- Rutas compartidas por postulación de conductores:
--   * trip_instances con driver_id NULL = "bolsa de espera" del horario
--     (pasajeros que reservaron sin unidad, sin número de asiento);
--   * cuando un conductor postula se crea un viaje con su unidad y se le
--     pasan los pasajeros en espera (se les asigna asiento).
-- unit_request_notified_* evita repetir el aviso "se necesita unidad" a los
-- conductores. Idempotente.
-- ============================================================

ALTER TABLE trip_instances ADD COLUMN IF NOT EXISTS unit_request_notified_at TIMESTAMPTZ;
ALTER TABLE trip_instances ADD COLUMN IF NOT EXISTS unit_request_notified_passengers INTEGER NOT NULL DEFAULT 0;

COMMENT ON COLUMN trip_instances.unit_request_notified_at IS
  'Último aviso push a conductores pidiendo unidad para la bolsa de espera';
COMMENT ON COLUMN trip_instances.unit_request_notified_passengers IS
  'Pasajeros en espera al momento del último aviso a conductores';

CREATE INDEX IF NOT EXISTS idx_trip_instances_pending_unit
  ON trip_instances (departure_date, schedule_id)
  WHERE driver_id IS NULL AND status IN ('SCHEDULED', 'OPEN');

-- Varias unidades por horario (una por conductor que postula) + una bolsa de
-- espera: se reemplaza la unicidad (schedule_id, departure_date).
ALTER TABLE trip_instances DROP CONSTRAINT IF EXISTS trip_instances_schedule_id_departure_date_key;

-- Una sola bolsa de espera activa por horario y fecha.
CREATE UNIQUE INDEX IF NOT EXISTS uq_trip_instances_waiting_pool
  ON trip_instances (schedule_id, departure_date)
  WHERE driver_id IS NULL AND status IN ('SCHEDULED', 'OPEN');

-- Un conductor no puede tener dos viajes activos en el mismo horario y fecha.
CREATE UNIQUE INDEX IF NOT EXISTS uq_trip_instances_driver_schedule
  ON trip_instances (schedule_id, departure_date, driver_id)
  WHERE driver_id IS NOT NULL AND status IN ('SCHEDULED', 'OPEN', 'LOCKED', 'IN_PROGRESS');
