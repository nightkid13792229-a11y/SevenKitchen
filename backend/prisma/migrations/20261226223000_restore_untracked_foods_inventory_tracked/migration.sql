-- 2026-12-26: 将存量被标为「无需入库」的在用食材恢复为「需要入库」，
-- 并为尚未设安全库存的日采食材默认补齐 0（用光不报红灯、有剩自动抵扣）。
UPDATE "ingredient"
SET
  "inventory_tracked" = true,
  "safety_stock" = COALESCE("safety_stock", 0)
WHERE "type" = 'FOOD'
  AND "inventory_tracked" = false
  AND "name" NOT IN ('饮用水', '纯净水', '凉白开');
