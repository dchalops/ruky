-- ============================================================
-- RUKY — booking-service — Migration 000002_trip_stop_events
-- Driver progress along the route during an IN_PROGRESS trip:
-- POST /trips/:id/stops/:stopId/arrive|depart.
-- Idempotent (also applied with plain psql by scripts/run-migrations.sh).
-- ============================================================

CREATE TABLE IF NOT EXISTS trip_stop_events (
    id               UUID         PRIMARY KEY DEFAULT gen_random_uuid(),
    trip_instance_id UUID         NOT NULL REFERENCES trip_instances(id) ON DELETE CASCADE,
    stop_id          UUID         NOT NULL,
    event            VARCHAR(10)  NOT NULL CHECK (event IN ('ARRIVED','DEPARTED')),
    actor_id         UUID,
    created_at       TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);

COMMENT ON TABLE  trip_stop_events          IS 'Llegadas/salidas del conductor en cada parada de un trip_instance';
COMMENT ON COLUMN trip_stop_events.stop_id  IS 'Referencia a parada (catalog-service)';
COMMENT ON COLUMN trip_stop_events.event    IS 'ARRIVED | DEPARTED';
COMMENT ON COLUMN trip_stop_events.actor_id IS 'user_id del conductor (o admin) que registró el evento';

CREATE INDEX IF NOT EXISTS idx_tse_trip_created ON trip_stop_events (trip_instance_id, created_at);
