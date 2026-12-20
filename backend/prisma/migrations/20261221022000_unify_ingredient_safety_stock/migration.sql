-- 将历史「补货点」与采购商品级阈值归并到标准原料唯一字段 safety_stock，并清空已废弃的 reorder_point / target_stock。
-- 幂等安全：仅在 safety_stock 为空时按优先级补齐，不覆盖已配置的安全库存。

-- 1. 标准原料本身未设安全库存、但设过补货点时，沿用补货点作为安全库存
UPDATE ingredient
SET safety_stock = reorder_point
WHERE safety_stock IS NULL
  AND reorder_point IS NOT NULL
  AND reorder_point >= 0;

-- 2. 标准原料仍未设安全库存时，从启用的默认/首个采购商品迁移安全库存（其次补货点）
UPDATE ingredient i
SET safety_stock = sku_pick.threshold
FROM (
  SELECT DISTINCT ON (ps.ingredient_id)
    ps.ingredient_id,
    COALESCE(ps.safety_stock, ps.reorder_point) AS threshold
  FROM procurement_sku ps
  WHERE ps.is_active = true
    AND COALESCE(ps.safety_stock, ps.reorder_point) IS NOT NULL
    AND COALESCE(ps.safety_stock, ps.reorder_point) >= 0
  ORDER BY ps.ingredient_id, ps.is_default DESC, ps.sort_order ASC, ps.created_at ASC
) sku_pick
WHERE i.id = sku_pick.ingredient_id
  AND i.safety_stock IS NULL;

-- 3. 清空标准原料上已停用的补货点与目标库存，避免历史残留值干扰校验或展示
UPDATE ingredient
SET reorder_point = NULL,
    target_stock = NULL
WHERE reorder_point IS NOT NULL
   OR target_stock IS NOT NULL;
