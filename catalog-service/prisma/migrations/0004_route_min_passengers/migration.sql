-- Minimum passengers for a shared-route trip to operate. booking-service
-- checks it TRIP_MIN_PASSENGERS_CHECK_HOURS (3) before departure and cancels
-- the trip (full refund + push) when it is not reached. NULL → service default.
ALTER TABLE "routes" ADD COLUMN IF NOT EXISTS "min_passengers" INTEGER;
