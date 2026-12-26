-- AlterTable: CheckupRecord & MedicalRecord clinical upgrade (2026-12-26)
ALTER TABLE "checkup_record"
  ADD COLUMN IF NOT EXISTS "attachment_items" JSONB,
  ADD COLUMN IF NOT EXISTS "entry_source" VARCHAR(24) NOT NULL DEFAULT 'OWNER',
  ADD COLUMN IF NOT EXISTS "special_meta" JSONB;

ALTER TABLE "medical_record"
  ADD COLUMN IF NOT EXISTS "attachment_items" JSONB,
  ADD COLUMN IF NOT EXISTS "entry_source" VARCHAR(24) NOT NULL DEFAULT 'OWNER',
  ADD COLUMN IF NOT EXISTS "parent_record_id" TEXT;

CREATE INDEX IF NOT EXISTS "medical_record_parent_record_id_idx" ON "medical_record"("parent_record_id");
