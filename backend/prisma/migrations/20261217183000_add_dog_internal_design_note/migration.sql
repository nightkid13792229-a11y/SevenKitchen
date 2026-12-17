-- Add internal-only recipe design notes on dog profile (staff/admin only)
ALTER TABLE "dog"
  ADD COLUMN IF NOT EXISTS "internal_design_note" TEXT,
  ADD COLUMN IF NOT EXISTS "internal_design_note_updated_at" TIMESTAMP(3);
