-- Add structured packaging auto-deduction config (vacuum bag tiers, zip bags, box pairings, supplement packaging mappings) to global_config
ALTER TABLE "global_config" ADD COLUMN IF NOT EXISTS "packaging_deduction_config" JSONB;
