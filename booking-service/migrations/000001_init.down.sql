ALTER TABLE idempotency_keys
    DROP COLUMN IF EXISTS request_hash,
    DROP COLUMN IF EXISTS status;

ALTER TABLE outbox_events
    DROP COLUMN IF EXISTS scheduled_at,
    DROP COLUMN IF EXISTS processed_by;
