-- CreateTable
CREATE TABLE "device_tokens" (
    "token" VARCHAR(512) NOT NULL,
    "user_id" UUID NOT NULL,
    "platform" VARCHAR(20) NOT NULL DEFAULT 'ANDROID',
    "app" VARCHAR(20) NOT NULL DEFAULT 'PASSENGER',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "device_tokens_pkey" PRIMARY KEY ("token")
);

-- CreateTable
CREATE TABLE "booking_recipients" (
    "booking_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "trip_instance_id" UUID,
    "driver_id" UUID,
    "status" VARCHAR(30) NOT NULL,
    "fare" VARCHAR(20),
    "currency" VARCHAR(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "booking_recipients_pkey" PRIMARY KEY ("booking_id")
);

-- CreateTable
CREATE TABLE "trip_states" (
    "trip_instance_id" UUID NOT NULL,
    "driver_id" UUID,
    "status" VARCHAR(20) NOT NULL,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "trip_states_pkey" PRIMARY KEY ("trip_instance_id")
);

-- CreateTable
CREATE TABLE "dispatch_recipients" (
    "request_id" UUID NOT NULL,
    "passenger_id" UUID NOT NULL,
    "driver_id" UUID,
    "status" VARCHAR(30) NOT NULL,
    "fare" VARCHAR(20),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "dispatch_recipients_pkey" PRIMARY KEY ("request_id")
);

-- CreateIndex
CREATE INDEX "device_tokens_user_id_idx" ON "device_tokens"("user_id");

-- CreateIndex
CREATE INDEX "booking_recipients_trip_instance_id_idx" ON "booking_recipients"("trip_instance_id");

-- CreateIndex
CREATE INDEX "trip_states_driver_id_status_idx" ON "trip_states"("driver_id", "status");

-- CreateIndex
CREATE INDEX "dispatch_recipients_driver_id_status_idx" ON "dispatch_recipients"("driver_id", "status");

