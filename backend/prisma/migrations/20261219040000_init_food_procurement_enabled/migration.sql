-- 第一阶段：给公开食谱/近90天食谱用过、近90天采购过、或账面仍有非零库存的食材自动开启「用于采购/生产」
-- 仅作用于 type = 'FOOD' 且当前为 false 的记录，幂等安全，不触碰 SUPPLEMENT / PACKAGING
UPDATE ingredient i
SET procurement_enabled = true
WHERE i.type = 'FOOD'
  AND i.procurement_enabled = false
  AND (
    EXISTS (
      SELECT 1
      FROM recipe_item ri
      JOIN recipe r
        ON r.recipe_id = ri.recipe_id AND r.version = ri.recipe_version
      WHERE ri.ingredient_id = i.id
        AND (
          r.status = 'PUBLIC'
          OR GREATEST(r.updated_at, r.created_at) >= NOW() - INTERVAL '90 days'
        )
    )
    OR EXISTS (
      SELECT 1
      FROM purchase_record pr
      WHERE pr.ingredient_id = i.id
        AND GREATEST(pr.purchased_at, pr.created_at) >= NOW() - INTERVAL '90 days'
    )
    OR EXISTS (
      SELECT 1
      FROM purchase_item pi
      WHERE pi.ingredient_id = i.id
        AND pi.created_at >= NOW() - INTERVAL '90 days'
    )
    OR EXISTS (
      SELECT 1
      FROM (
        SELECT ingredient_id
        FROM inventory_ledger_entry
        GROUP BY ingredient_id
        HAVING ABS(COALESCE(SUM(delta_g), 0)) > 0.001
      ) bal
      WHERE bal.ingredient_id = i.id
    )
  );
