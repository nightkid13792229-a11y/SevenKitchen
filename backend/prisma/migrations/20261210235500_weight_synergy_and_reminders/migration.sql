-- AlterEnum
ALTER TYPE "WeightGoalAdjustmentReason" ADD VALUE IF NOT EXISTS 'MAINTENANCE_REBOUND';
ALTER TYPE "WeightGoalAdjustmentReason" ADD VALUE IF NOT EXISTS 'MANUAL_FINETUNE';
ALTER TYPE "WeightGoalAdjustmentReason" ADD VALUE IF NOT EXISTS 'RESUMED';

-- AlterTable
ALTER TABLE "global_config"
ADD COLUMN     "wechat_template_weight_reminder" VARCHAR(120);

-- AlterTable
ALTER TABLE "weight_goal_plan"
ADD COLUMN     "is_applied" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "intensity_key" VARCHAR(24) NOT NULL DEFAULT 'STANDARD',
ADD COLUMN     "pending_adjustment" JSONB,
ADD COLUMN     "remind_enabled" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "remind_hour" INTEGER NOT NULL DEFAULT 9,
ADD COLUMN     "remind_wechat_quota" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "last_reminder_sent_at" TIMESTAMP(3),
ADD COLUMN     "pre_pause_warned_at" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "diy_sheet"
ADD COLUMN     "plan_meta" JSONB;

-- CreateTable
CREATE TABLE "weight_goal_reminder_log" (
    "id" TEXT NOT NULL,
    "customer_id" TEXT NOT NULL,
    "dog_id" TEXT NOT NULL,
    "plan_id" TEXT NOT NULL,
    "trigger_type" VARCHAR(24) NOT NULL,
    "trigger_key" VARCHAR(16) NOT NULL,
    "in_app_sent" BOOLEAN NOT NULL DEFAULT false,
    "wechat_sent" BOOLEAN NOT NULL DEFAULT false,
    "wechat_error" VARCHAR(240),
    "sent_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "weight_goal_reminder_log_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "weight_goal_reminder_log_customer_id_sent_at_idx" ON "weight_goal_reminder_log"("customer_id", "sent_at");

-- CreateIndex
CREATE INDEX "weight_goal_reminder_log_dog_id_sent_at_idx" ON "weight_goal_reminder_log"("dog_id", "sent_at");

-- CreateIndex
CREATE UNIQUE INDEX "weight_goal_reminder_log_plan_id_trigger_type_trigger_key_key" ON "weight_goal_reminder_log"("plan_id", "trigger_type", "trigger_key");

-- AddForeignKey
ALTER TABLE "weight_goal_reminder_log" ADD CONSTRAINT "weight_goal_reminder_log_plan_id_fkey" FOREIGN KEY ("plan_id") REFERENCES "weight_goal_plan"("id") ON DELETE CASCADE ON UPDATE CASCADE;
