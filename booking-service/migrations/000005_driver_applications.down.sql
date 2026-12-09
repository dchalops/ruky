DROP INDEX IF EXISTS uq_trip_instances_driver_schedule;
DROP INDEX IF EXISTS uq_trip_instances_waiting_pool;
ALTER TABLE trip_instances DROP COLUMN IF EXISTS unit_request_notified_passengers;
ALTER TABLE trip_instances DROP COLUMN IF EXISTS unit_request_notified_at;
