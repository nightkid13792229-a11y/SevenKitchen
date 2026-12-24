-- AlterTable: VaccineRecord post-vaccination reaction tracking (2026-12-25 clinical upgrade)
ALTER TABLE "vaccine_record"
  ADD COLUMN IF NOT EXISTS "reaction_level" TEXT NOT NULL DEFAULT 'NONE',
  ADD COLUMN IF NOT EXISTS "reaction_tags" TEXT[] DEFAULT ARRAY[]::TEXT[];

-- AlterTable: AntibodyTestRecord core 3-antigen outcome & breakdown (2026-12-25 clinical upgrade)
ALTER TABLE "antibody_test_record"
  ADD COLUMN IF NOT EXISTS "core_outcome" TEXT,
  ADD COLUMN IF NOT EXISTS "antigen_details" JSONB;
