-- AlterTable
ALTER TABLE "global_config" ADD COLUMN     "wechat_template_follow_up_reminder" VARCHAR(120);

-- AlterTable
ALTER TABLE "checkup_record" ADD COLUMN     "hospital_name" TEXT,
ADD COLUMN     "lab_items" JSONB;

-- AlterTable
ALTER TABLE "medical_record" ADD COLUMN     "hospital_name" TEXT,
ADD COLUMN     "lab_items" JSONB;

-- CreateTable
CREATE TABLE "follow_up_reminder_subscription" (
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

    CONSTRAINT "follow_up_reminder_subscription_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "follow_up_reminder_log" (
    "id" TEXT NOT NULL,
    "customer_id" TEXT NOT NULL,
    "dog_id" TEXT NOT NULL,
    "medical_record_id" TEXT NOT NULL,
    "follow_up_date" VARCHAR(16) NOT NULL,
    "trigger_type" VARCHAR(24) NOT NULL,
    "in_app_sent" BOOLEAN NOT NULL DEFAULT false,
    "wechat_sent" BOOLEAN NOT NULL DEFAULT false,
    "wechat_error" VARCHAR(240),
    "sent_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "follow_up_reminder_log_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "follow_up_reminder_subscription_dog_id_idx" ON "follow_up_reminder_subscription"("dog_id");

-- CreateIndex
CREATE UNIQUE INDEX "follow_up_reminder_subscription_customer_id_dog_id_key" ON "follow_up_reminder_subscription"("customer_id", "dog_id");

-- CreateIndex
CREATE INDEX "follow_up_reminder_log_customer_id_sent_at_idx" ON "follow_up_reminder_log"("customer_id", "sent_at");

-- CreateIndex
CREATE INDEX "follow_up_reminder_log_dog_id_follow_up_date_idx" ON "follow_up_reminder_log"("dog_id", "follow_up_date");

-- CreateIndex
CREATE UNIQUE INDEX "follow_up_reminder_log_medical_record_id_follow_up_date_tri_key" ON "follow_up_reminder_log"("medical_record_id", "follow_up_date", "trigger_type");

-- AddForeignKey
ALTER TABLE "follow_up_reminder_subscription" ADD CONSTRAINT "follow_up_reminder_subscription_customer_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "user"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "follow_up_reminder_subscription" ADD CONSTRAINT "follow_up_reminder_subscription_dog_id_fkey" FOREIGN KEY ("dog_id") REFERENCES "dog"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "follow_up_reminder_log" ADD CONSTRAINT "follow_up_reminder_log_dog_id_fkey" FOREIGN KEY ("dog_id") REFERENCES "dog"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "follow_up_reminder_log" ADD CONSTRAINT "follow_up_reminder_log_medical_record_id_fkey" FOREIGN KEY ("medical_record_id") REFERENCES "medical_record"("id") ON DELETE CASCADE ON UPDATE CASCADE;
