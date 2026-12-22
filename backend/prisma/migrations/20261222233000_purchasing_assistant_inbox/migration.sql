-- CreateTable
CREATE TABLE IF NOT EXISTS "purchasing_assistant_inbox_message" (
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

    CONSTRAINT "purchasing_assistant_inbox_message_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "purchasing_assistant_worker_heartbeat" (
    "id" VARCHAR(32) NOT NULL DEFAULT 'singleton',
    "worker_id" VARCHAR(128),
    "host_name" VARCHAR(128),
    "last_seen_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "active_lock_holder" VARCHAR(128),
    "active_lock_message_id" VARCHAR(64),
    "active_lock_until" TIMESTAMP(3),
    "active_run_reason" VARCHAR(200),
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "purchasing_assistant_worker_heartbeat_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "purchasing_assistant_inbox_message_wecom_msg_id_key" ON "purchasing_assistant_inbox_message"("wecom_msg_id");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "purchasing_assistant_inbox_message_status_received_at_idx" ON "purchasing_assistant_inbox_message"("status", "received_at");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "purchasing_assistant_inbox_message_daily_date_key_status_idx" ON "purchasing_assistant_inbox_message"("daily_date_key", "status");
