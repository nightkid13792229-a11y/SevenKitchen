-- 第二阶段：实耗系数学习、逐原料净额下单、顺手自用关联锅次与幂等防重

ALTER TABLE "ingredient"
ADD COLUMN IF NOT EXISTS "consumption_factor" DOUBLE PRECISION NOT NULL DEFAULT 1,
ADD COLUMN IF NOT EXISTS "calibration_count" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN IF NOT EXISTS "net_ordering_enabled" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN IF NOT EXISTS "last_calibrated_at" TIMESTAMP(3);

ALTER TABLE "inventory_adjustment"
ADD COLUMN IF NOT EXISTS "packaging_unit_id" VARCHAR(36),
ADD COLUMN IF NOT EXISTS "client_request_id" VARCHAR(80);

CREATE INDEX IF NOT EXISTS "inventory_adjustment_packaging_unit_id_idx"
ON "inventory_adjustment"("packaging_unit_id");

CREATE UNIQUE INDEX IF NOT EXISTS "inventory_adjustment_client_req_ing_key"
ON "inventory_adjustment"("client_request_id", "ingredient_id");

ALTER TABLE "inventory_stocktake_line"
ADD COLUMN IF NOT EXISTS "period_recipe_usage_g" DOUBLE PRECISION,
ADD COLUMN IF NOT EXISTS "period_deducted_g" DOUBLE PRECISION,
ADD COLUMN IF NOT EXISTS "period_actual_usage_g" DOUBLE PRECISION,
ADD COLUMN IF NOT EXISTS "previous_consumption_factor" DOUBLE PRECISION,
ADD COLUMN IF NOT EXISTS "observed_consumption_factor" DOUBLE PRECISION,
ADD COLUMN IF NOT EXISTS "suggested_consumption_factor" DOUBLE PRECISION,
ADD COLUMN IF NOT EXISTS "applied_consumption_factor" DOUBLE PRECISION,
ADD COLUMN IF NOT EXISTS "factor_change_status" VARCHAR(32),
ADD COLUMN IF NOT EXISTS "factor_change_note" VARCHAR(200);
