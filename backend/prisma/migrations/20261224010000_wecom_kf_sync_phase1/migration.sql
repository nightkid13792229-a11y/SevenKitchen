-- AlterTable
ALTER TABLE "customer_service_config"
    ADD COLUMN IF NOT EXISTS "default_servicer_user_id" VARCHAR(120),
    ADD COLUMN IF NOT EXISTS "sync_cursor" VARCHAR(255),
    ADD COLUMN IF NOT EXISTS "last_synced_at" TIMESTAMP(3),
    ADD COLUMN IF NOT EXISTS "last_sync_error" VARCHAR(500);

-- AlterTable
ALTER TABLE "customer_service_conversation"
    ADD COLUMN IF NOT EXISTS "customer_unionid" VARCHAR(120);

-- CreateIndex
CREATE INDEX IF NOT EXISTS "customer_service_conversation_customer_unionid_idx"
    ON "customer_service_conversation"("customer_unionid");

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "customer_service_message_provider_provider_message_id_key"
    ON "customer_service_message"("provider", "provider_message_id");
