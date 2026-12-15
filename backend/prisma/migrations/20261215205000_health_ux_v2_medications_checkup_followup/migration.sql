-- AlterTable: 体检记录新增建议复查日期
ALTER TABLE "checkup_record" ADD COLUMN "follow_up_date" DATE;

-- AlterTable: 就诊记录新增结构化用药明细（与 medications 纯药名列同步派生）
ALTER TABLE "medical_record" ADD COLUMN "medication_items" JSONB;

-- AlterTable: 站内消息跳转指针加宽至 128 字符，容纳 dogId:recordId 双 UUID 组合
ALTER TABLE "customer_message" ALTER COLUMN "link_id" TYPE VARCHAR(128);

-- AlterTable: 复诊/复查提醒日志改为「record_kind + record_id」双非空统一防重键
ALTER TABLE "follow_up_reminder_log"
  ADD COLUMN "record_kind" VARCHAR(16) NOT NULL DEFAULT 'MEDICAL',
  ADD COLUMN "record_id" TEXT,
  ADD COLUMN "checkup_record_id" TEXT,
  ALTER COLUMN "medical_record_id" DROP NOT NULL;

-- Backfill: 历史提醒日志全为看病记录，先安全回填 record_id 再施加非空约束
UPDATE "follow_up_reminder_log"
SET "record_kind" = 'MEDICAL',
    "record_id" = COALESCE("medical_record_id", "id")
WHERE "record_id" IS NULL;

ALTER TABLE "follow_up_reminder_log"
  ALTER COLUMN "record_id" SET NOT NULL;

-- DropIndex
DROP INDEX IF EXISTS "follow_up_reminder_log_medical_record_id_follow_up_date_tri_key";

-- CreateIndex
CREATE INDEX "follow_up_reminder_log_medical_record_id_idx" ON "follow_up_reminder_log"("medical_record_id");

-- CreateIndex
CREATE INDEX "follow_up_reminder_log_checkup_record_id_idx" ON "follow_up_reminder_log"("checkup_record_id");

-- CreateIndex
CREATE UNIQUE INDEX "follow_up_reminder_log_record_kind_record_id_follow_up_date_key" ON "follow_up_reminder_log"("record_kind", "record_id", "follow_up_date", "trigger_type");

-- AddForeignKey
ALTER TABLE "follow_up_reminder_log" ADD CONSTRAINT "follow_up_reminder_log_checkup_record_id_fkey" FOREIGN KEY ("checkup_record_id") REFERENCES "checkup_record"("id") ON DELETE CASCADE ON UPDATE CASCADE;
