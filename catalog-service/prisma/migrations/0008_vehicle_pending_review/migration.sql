-- Vehicle registered by the driver from the app: waits for the panel to activate it.
ALTER TYPE "VehicleStatus" ADD VALUE IF NOT EXISTS 'PENDING_REVIEW';
