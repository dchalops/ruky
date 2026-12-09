-- Promo videos (panel → Publicidad): optional MP4; image_url is its poster.
ALTER TABLE "ads" ADD COLUMN IF NOT EXISTS "video_url" VARCHAR(500);
