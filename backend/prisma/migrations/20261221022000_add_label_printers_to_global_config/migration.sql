-- Add store-wide shared label printer slot bindings (70x100mm production vs 40x60mm supplement/inventory) to global_config
ALTER TABLE "global_config" ADD COLUMN IF NOT EXISTS "label_printers" JSONB;
