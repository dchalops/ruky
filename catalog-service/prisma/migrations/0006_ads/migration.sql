-- In-app advertising (panel → Publicidad)
CREATE TABLE "ads" (
    "id" UUID NOT NULL,
    "title" VARCHAR(120) NOT NULL,
    "advertiser" VARCHAR(120) NOT NULL,
    "image_url" VARCHAR(500) NOT NULL,
    "link_url" VARCHAR(500),
    "placement" VARCHAR(30) NOT NULL,
    "priority" INTEGER NOT NULL DEFAULT 0,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "starts_at" TIMESTAMP(3),
    "ends_at" TIMESTAMP(3),
    "impressions" INTEGER NOT NULL DEFAULT 0,
    "clicks" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "ads_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "ads_placement_active_idx" ON "ads"("placement", "active");
