DROP TABLE IF EXISTS trip_instances;
DROP TABLE IF EXISTS idempotency_keys;

ALTER TABLE outbox_events
    DROP COLUMN IF EXISTS scheduled_at,
    DROP COLUMN IF EXISTS processed_by;
