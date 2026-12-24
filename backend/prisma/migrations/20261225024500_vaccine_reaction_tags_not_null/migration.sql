-- Align reaction_tags nullability with Prisma schema (String[] @default([]))
UPDATE "vaccine_record"
SET "reaction_tags" = ARRAY[]::TEXT[]
WHERE "reaction_tags" IS NULL;

ALTER TABLE "vaccine_record"
  ALTER COLUMN "reaction_tags" SET NOT NULL;
