-- CreateEnum
CREATE TYPE "TastingRecipeBagLedgerReason" AS ENUM (
  'PRODUCTION_IN',
  'MANUAL_ADJUST',
  'ORDER_RESERVE',
  'ORDER_RELEASE',
  'ORDER_SHIP',
  'RESHIP_RESERVE'
);

-- AlterTable: order
ALTER TABLE "order"
  ADD COLUMN IF NOT EXISTS "promised_shipping_date" TIMESTAMP(3);

-- AlterTable: tasting_pack_config
ALTER TABLE "tasting_pack_config"
  ADD COLUMN IF NOT EXISTS "target_margin" DECIMAL(5,4) NOT NULL DEFAULT 0.25,
  ADD COLUMN IF NOT EXISTS "daily_cutoff_time" VARCHAR(5) NOT NULL DEFAULT '18:00',
  ADD COLUMN IF NOT EXISTS "auto_produce_bags" INTEGER NOT NULL DEFAULT 40;

-- Smoothly initialize target_margin from legacy tasting_multiplier where present
UPDATE "tasting_pack_config"
SET "target_margin" = ROUND(
  GREATEST(0, LEAST(0.70, 1 - 1 / NULLIF("tasting_multiplier", 0)))::numeric,
  4
)
WHERE "tasting_multiplier" IS NOT NULL AND "tasting_multiplier" > 0;

-- AlterTable: tasting_pack (global fixed 1 bag x 100g defaults)
ALTER TABLE "tasting_pack"
  ALTER COLUMN "bags_per_recipe" SET DEFAULT 1,
  ALTER COLUMN "pack_spec_g" SET DEFAULT 100;

-- AlterTable: tasting_pack_production_plan (support per-recipe auto-40-bag production)
ALTER TABLE "tasting_pack_production_plan"
  ALTER COLUMN "tasting_pack_id" DROP NOT NULL,
  ADD COLUMN IF NOT EXISTS "recipe_id" TEXT,
  ADD COLUMN IF NOT EXISTS "planned_bags" INTEGER;

CREATE INDEX IF NOT EXISTS "tasting_pack_production_plan_recipe_id_status_idx"
  ON "tasting_pack_production_plan"("recipe_id", "status");

-- CreateTable: tasting_recipe_bag_stock
CREATE TABLE IF NOT EXISTS "tasting_recipe_bag_stock" (
  "id" TEXT NOT NULL,
  "recipe_id" TEXT NOT NULL,
  "available_bags" INTEGER NOT NULL DEFAULT 0,
  "reserved_bags" INTEGER NOT NULL DEFAULT 0,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,

  CONSTRAINT "tasting_recipe_bag_stock_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "tasting_recipe_bag_stock_recipe_id_key"
  ON "tasting_recipe_bag_stock"("recipe_id");

-- CreateTable: tasting_recipe_bag_ledger
CREATE TABLE IF NOT EXISTS "tasting_recipe_bag_ledger" (
  "id" TEXT NOT NULL,
  "recipe_id" TEXT NOT NULL,
  "delta" INTEGER NOT NULL,
  "reason" "TastingRecipeBagLedgerReason" NOT NULL,
  "order_id" TEXT,
  "production_unit_id" TEXT,
  "note" VARCHAR(200),
  "operator_id" TEXT,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "tasting_recipe_bag_ledger_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "tasting_recipe_bag_ledger_recipe_id_created_at_idx"
  ON "tasting_recipe_bag_ledger"("recipe_id", "created_at");
CREATE INDEX IF NOT EXISTS "tasting_recipe_bag_ledger_order_id_idx"
  ON "tasting_recipe_bag_ledger"("order_id");
CREATE INDEX IF NOT EXISTS "tasting_recipe_bag_ledger_production_unit_id_idx"
  ON "tasting_recipe_bag_ledger"("production_unit_id");

-- CreateTable: tasting_order_bag_allocation
CREATE TABLE IF NOT EXISTS "tasting_order_bag_allocation" (
  "id" TEXT NOT NULL,
  "order_id" TEXT NOT NULL,
  "recipe_id" TEXT NOT NULL,
  "required_bags" INTEGER NOT NULL,
  "reserved_from_stock_bags" INTEGER NOT NULL DEFAULT 0,
  "pending_production_bags" INTEGER NOT NULL DEFAULT 0,
  "linked_production_plan_id" TEXT,
  "fulfilled_at" TIMESTAMP(3),
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,

  CONSTRAINT "tasting_order_bag_allocation_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "tasting_order_bag_allocation_order_id_recipe_id_key"
  ON "tasting_order_bag_allocation"("order_id", "recipe_id");
CREATE INDEX IF NOT EXISTS "tasting_order_bag_allocation_recipe_id_pending_production_bags_idx"
  ON "tasting_order_bag_allocation"("recipe_id", "pending_production_bags");
CREATE INDEX IF NOT EXISTS "tasting_order_bag_allocation_linked_production_plan_id_idx"
  ON "tasting_order_bag_allocation"("linked_production_plan_id");

-- AddForeignKey
ALTER TABLE "tasting_order_bag_allocation"
  ADD CONSTRAINT "tasting_order_bag_allocation_order_id_fkey"
  FOREIGN KEY ("order_id") REFERENCES "order"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "tasting_order_bag_allocation"
  ADD CONSTRAINT "tasting_order_bag_allocation_linked_production_plan_id_fkey"
  FOREIGN KEY ("linked_production_plan_id") REFERENCES "tasting_pack_production_plan"("id") ON DELETE SET NULL ON UPDATE CASCADE;
