-- Weight Management V3.0 Phase 3: Physically isolated public weight achievement share table (zero medical PII)
CREATE TABLE IF NOT EXISTS "weight_achievement_share" (
    "id" TEXT NOT NULL,
    "dog_id" TEXT NOT NULL,
    "token" VARCHAR(32) NOT NULL,
    "moment_type" VARCHAR(24) NOT NULL,
    "snapshot" JSONB NOT NULL,
    "qr_code_url" VARCHAR(512),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" TEXT NOT NULL,
    "revoked_at" TIMESTAMP(3),

    CONSTRAINT "weight_achievement_share_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "weight_achievement_share_token_key" ON "weight_achievement_share"("token");
CREATE INDEX IF NOT EXISTS "weight_achievement_share_token_idx" ON "weight_achievement_share"("token");
CREATE INDEX IF NOT EXISTS "weight_achievement_share_dog_id_idx" ON "weight_achievement_share"("dog_id");
CREATE INDEX IF NOT EXISTS "weight_achievement_share_revoked_at_idx" ON "weight_achievement_share"("revoked_at");

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'weight_achievement_share_dog_id_fkey'
    ) THEN
        ALTER TABLE "weight_achievement_share"
            ADD CONSTRAINT "weight_achievement_share_dog_id_fkey"
            FOREIGN KEY ("dog_id") REFERENCES "dog"("id") ON DELETE CASCADE ON UPDATE CASCADE;
    END IF;
END $$;
