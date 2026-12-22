-- 1. 释放孤立的 ACTIVE 生产库存预占（无关联采购单，且 source_order_ids 中已无任何待生产/进行中订单）
-- 含线上已确认的 2026-12-19 孤立预占记录 0ba02916-2cb3-4de1-b2d4-77212dd7571d
UPDATE "inventory_allocation" AS ia
SET
  "status" = 'RELEASED',
  "released_at" = COALESCE(ia."released_at", NOW())
WHERE ia."status" = 'ACTIVE'
  AND ia."source_type" = 'PRODUCTION'
  AND ia."purchase_list_id" IS NULL
  AND NOT EXISTS (
    SELECT 1
    FROM "order" AS o
    WHERE o."id" = ANY(ia."source_order_ids")
      AND o."status" IN ('PAID', 'PURCHASING', 'IN_PRODUCTION')
  );

-- 2. 正式开启「完工自动扣减原料库存」：
--    已完成期初盘点，且采购毛重入库与生产完工扣库已全链路对齐同口径
UPDATE "global_config"
SET
  "auto_deduct_inventory_on_production" = true,
  "updated_at" = NOW()
WHERE "id" = 'singleton'
  AND "auto_deduct_inventory_on_production" = false;
