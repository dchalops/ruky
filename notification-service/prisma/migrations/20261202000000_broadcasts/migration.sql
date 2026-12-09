-- Avisos enviados desde el panel (a un usuario, pasajeros de una ruta, todos)
CREATE TABLE IF NOT EXISTS "broadcasts" (
    "id" UUID NOT NULL,
    "title" VARCHAR(120) NOT NULL,
    "message" VARCHAR(1000) NOT NULL,
    "audience" VARCHAR(30) NOT NULL,
    "audience_label" VARCHAR(200),
    "recipients" INTEGER NOT NULL DEFAULT 0,
    "sent" INTEGER NOT NULL DEFAULT 0,
    "created_by" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finished_at" TIMESTAMP(3),
    CONSTRAINT "broadcasts_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "broadcasts_created_at_idx" ON "broadcasts"("created_at");
