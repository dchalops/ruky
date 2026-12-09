-- ============================================================
-- RUKY — booking-service — Migration 000008_schedule_change_requests
-- El conductor pide cambiar el horario de una ruta que tomó (con
-- justificación); el administrador lo aprueba o rechaza en el panel.
-- Al aprobar, la unidad (con sus pasajeros) pasa al nuevo horario.
-- ============================================================

CREATE TABLE IF NOT EXISTS schedule_change_requests (
    id               UUID PRIMARY KEY,
    trip_instance_id UUID NOT NULL,
    driver_id        UUID NOT NULL,
    route_id         UUID NOT NULL,
    from_schedule_id UUID NOT NULL,
    from_date        DATE NOT NULL,
    from_time        TIME NOT NULL,
    to_schedule_id   UUID NOT NULL,
    to_date          DATE NOT NULL,
    to_time          TIME NOT NULL,
    reason           VARCHAR(500) NOT NULL,
    status           VARCHAR(20) NOT NULL DEFAULT 'PENDING', -- PENDING | APPROVED | REJECTED | CANCELLED
    admin_note       VARCHAR(500),
    decided_by       UUID,
    decided_at       TIMESTAMPTZ,
    created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_scr_status_created ON schedule_change_requests (status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_scr_driver ON schedule_change_requests (driver_id, created_at DESC);
-- One pending request per trip.
CREATE UNIQUE INDEX IF NOT EXISTS uq_scr_trip_pending ON schedule_change_requests (trip_instance_id) WHERE status = 'PENDING';
