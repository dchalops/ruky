-- ============================================================
-- RUKY — booking-service — Migration 000003_booking_seats
-- Asientos numerados por reserva. La PK (trip_instance_id, seat_number)
-- impide vender dos veces el mismo asiento de un viaje. Las filas se borran
-- cuando la reserva libera su cupo (cancelación, pago fallido/expirado,
-- no-show), así el asiento vuelve a estar disponible.
-- Idempotente (también se aplica con psql en scripts/run-migrations.sh).
-- ============================================================

CREATE TABLE IF NOT EXISTS booking_seats (
    trip_instance_id UUID        NOT NULL REFERENCES trip_instances(id) ON DELETE CASCADE,
    seat_number      SMALLINT    NOT NULL CHECK (seat_number >= 1),
    booking_id       UUID        NOT NULL REFERENCES bookings(id) ON DELETE CASCADE,
    created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (trip_instance_id, seat_number)
);

COMMENT ON TABLE  booking_seats             IS 'Asientos ocupados de cada trip_instance (1 = copiloto, luego filas traseras de izquierda a derecha)';
COMMENT ON COLUMN booking_seats.seat_number IS 'Número de asiento 1..capacity';

CREATE INDEX IF NOT EXISTS idx_booking_seats_booking ON booking_seats (booking_id);
