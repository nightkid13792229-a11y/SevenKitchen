-- Add inventory_tracked flag to ingredient (default true; false = daily buy & discard without storing in inventory)
ALTER TABLE "ingredient" ADD COLUMN IF NOT EXISTS "inventory_tracked" BOOLEAN NOT NULL DEFAULT true;
