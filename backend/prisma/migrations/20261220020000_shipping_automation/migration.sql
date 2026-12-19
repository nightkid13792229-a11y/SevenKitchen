-- AlterTable
ALTER TABLE "tasting_recipe_bag_ledger"
ADD COLUMN IF NOT EXISTS "available_delta" INTEGER;

-- CreateTable
CREATE TABLE IF NOT EXISTS "shipping_assistant_inbox_message" (
    "id" TEXT NOT NULL,
    "wecom_msg_id" VARCHAR(128) NOT NULL,
    "from_user_id" VARCHAR(128) NOT NULL,
    "msg_type" VARCHAR(32) NOT NULL DEFAULT 'text',
    "content" TEXT NOT NULL,
    "raw_xml" TEXT,
    "daily_date_key" VARCHAR(10) NOT NULL,
    "status" VARCHAR(24) NOT NULL DEFAULT 'PENDING',
    "conversation_id" VARCHAR(128),
    "reply_summary" TEXT,
    "error_message" TEXT,
    "received_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expires_at" TIMESTAMP(3) NOT NULL,
    "handled_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "shipping_assistant_inbox_message_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "shipping_assistant_batch" (
    "id" TEXT NOT NULL,
    "batch_no" VARCHAR(40) NOT NULL,
    "date_key" VARCHAR(10) NOT NULL,
    "status" VARCHAR(32) NOT NULL DEFAULT 'PENDING_CONFIRM',
    "plan_snapshot" JSONB NOT NULL,
    "excluded_order_ids" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "expires_at" TIMESTAMP(3) NOT NULL,
    "approved_at" TIMESTAMP(3),
    "approved_by" VARCHAR(128),
    "inbox_message_id" VARCHAR(64),
    "note" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "shipping_assistant_batch_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "shipping_assistant_worker_heartbeat" (
    "id" VARCHAR(32) NOT NULL DEFAULT 'singleton',
    "worker_id" VARCHAR(128),
    "host_name" VARCHAR(128),
    "last_seen_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "active_lock_holder" VARCHAR(128),
    "active_lock_message_id" VARCHAR(64),
    "active_lock_until" TIMESTAMP(3),
    "active_run_reason" VARCHAR(200),
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "shipping_assistant_worker_heartbeat_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "shipping_assistant_inbox_message_wecom_msg_id_key" ON "shipping_assistant_inbox_message"("wecom_msg_id");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "shipping_assistant_inbox_message_status_received_at_idx" ON "shipping_assistant_inbox_message"("status", "received_at");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "shipping_assistant_inbox_message_daily_date_key_status_idx" ON "shipping_assistant_inbox_message"("daily_date_key", "status");

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "shipping_assistant_batch_batch_no_key" ON "shipping_assistant_batch"("batch_no");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "shipping_assistant_batch_date_key_status_idx" ON "shipping_assistant_batch"("date_key", "status");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "shipping_assistant_batch_created_at_idx" ON "shipping_assistant_batch"("created_at");
