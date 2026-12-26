-- Add sous-vide cooking preference on customer ("user") and order ("order").
-- Customer preference defaults new orders to sous-vide; admins can also override per order.
ALTER TABLE "user" ADD COLUMN IF NOT EXISTS "requires_sous_vide" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "order" ADD COLUMN IF NOT EXISTS "requires_sous_vide" BOOLEAN NOT NULL DEFAULT false;
