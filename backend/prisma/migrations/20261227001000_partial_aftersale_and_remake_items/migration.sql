-- 多食谱成品鲜食「局部售后」升级（2026-12-27）：
-- 1. Order 新增 aftersale_order_item_ids（记录顾客申请售后勾选的问题食谱明细 ID，空数组表示整单）
-- 2. Order 新增 remake_source_order_item_ids（记录 0 元重做单对应原单的哪些食谱明细 ID）
-- 3. 放开 order.remake_from_order_id 的唯一约束，允许同一笔多食谱原单针对不同问题食谱分别生成重做单（同菜防重由应用层按明细校验）

ALTER TABLE "order"
  ADD COLUMN IF NOT EXISTS "aftersale_order_item_ids" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];

ALTER TABLE "order"
  ADD COLUMN IF NOT EXISTS "remake_source_order_item_ids" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];

DROP INDEX IF EXISTS "order_remake_from_order_id_key";
