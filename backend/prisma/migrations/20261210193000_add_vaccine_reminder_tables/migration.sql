-- AlterTable
ALTER TABLE "global_config" ADD COLUMN     "wechat_template_vaccine_reminder" VARCHAR(120);

-- CreateTable
CREATE TABLE "vaccine_reminder_subscription" (
    "id" TEXT NOT NULL,
    "customer_id" TEXT NOT NULL,
    "dog_id" TEXT NOT NULL,
    "template_id" VARCHAR(120),
    "remaining_quota" INTEGER NOT NULL DEFAULT 0,
    "total_accepted" INTEGER NOT NULL DEFAULT 0,
    "last_subscribed_at" TIMESTAMP(3),
    "last_sent_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "vaccine_reminder_subscription_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "vaccine_reminder_log" (
    "id" TEXT NOT NULL,
    "customer_id" TEXT NOT NULL,
    "dog_id" TEXT NOT NULL,
    "kind" VARCHAR(32) NOT NULL,
    "step_key" VARCHAR(64) NOT NULL,
    "window_start" VARCHAR(16) NOT NULL,
    "trigger_type" VARCHAR(24) NOT NULL,
    "in_app_sent" BOOLEAN NOT NULL DEFAULT false,
    "wechat_sent" BOOLEAN NOT NULL DEFAULT false,
    "wechat_error" VARCHAR(240),
    "sent_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "vaccine_reminder_log_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "vaccine_reminder_subscription_dog_id_idx" ON "vaccine_reminder_subscription"("dog_id");

-- CreateIndex
CREATE UNIQUE INDEX "vaccine_reminder_subscription_customer_id_dog_id_key" ON "vaccine_reminder_subscription"("customer_id", "dog_id");

-- CreateIndex
CREATE INDEX "vaccine_reminder_log_customer_id_sent_at_idx" ON "vaccine_reminder_log"("customer_id", "sent_at");

-- CreateIndex
CREATE INDEX "vaccine_reminder_log_dog_id_sent_at_idx" ON "vaccine_reminder_log"("dog_id", "sent_at");

-- CreateIndex
CREATE UNIQUE INDEX "vaccine_reminder_log_dog_id_kind_window_start_trigger_type_key" ON "vaccine_reminder_log"("dog_id", "kind", "window_start", "trigger_type");

-- AddForeignKey
ALTER TABLE "vaccine_reminder_subscription" ADD CONSTRAINT "vaccine_reminder_subscription_customer_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "user"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vaccine_reminder_subscription" ADD CONSTRAINT "vaccine_reminder_subscription_dog_id_fkey" FOREIGN KEY ("dog_id") REFERENCES "dog"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vaccine_reminder_log" ADD CONSTRAINT "vaccine_reminder_log_dog_id_fkey" FOREIGN KEY ("dog_id") REFERENCES "dog"("id") ON DELETE CASCADE ON UPDATE CASCADE;

