-- Phase 3 QA optimization: drop redundant index on unique token column and add composite lookup index for idempotent share reuse
DROP INDEX IF EXISTS "weight_achievement_share_token_idx";
DROP INDEX IF EXISTS "weight_achievement_share_dog_id_idx";

CREATE INDEX IF NOT EXISTS "weight_achievement_share_dog_id_moment_type_revoked_at_crea_idx"
  ON "weight_achievement_share"("dog_id", "moment_type", "revoked_at", "created_at");
