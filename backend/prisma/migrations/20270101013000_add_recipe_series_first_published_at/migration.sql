-- Add first_published_at to recipe_series to record the first official shelf-launch timestamp
ALTER TABLE "recipe_series" ADD COLUMN IF NOT EXISTS "first_published_at" TIMESTAMP(3);

-- Backfill existing PUBLIC series using earliest PUBLIC recipe created_at (fallback to series created_at)
UPDATE "recipe_series" rs
SET "first_published_at" = COALESCE(
  (
    SELECT MIN(r."created_at")
    FROM "recipe" r
    WHERE r."series_id" = rs."id"
      AND r."status" = 'PUBLIC'
  ),
  rs."created_at"
)
WHERE rs."business_status" = 'PUBLIC'
  AND rs."first_published_at" IS NULL;
