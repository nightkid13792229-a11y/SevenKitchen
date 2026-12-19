-- 农贸市场 / 线下散买：渠道显示名升级、全量按克食材启用采购、修复脏数据、停用4条旧固定规格并幂等补齐散称SKU
-- 1) 渠道仅改 label 与 aliases，code 永久保持 '农贸市场' 兼容全部历史数据
UPDATE "platform_option_item"
SET
  "label" = '农贸市场 / 线下散买',
  "extra" = jsonb_set(
    COALESCE("extra", '{}'::jsonb),
    '{aliases}',
    '["菜市场","菜场","生鲜市场","本地市场","线下散买","楼下菜店","摊贩","农贸市场/线下散买"]'::jsonb
  ),
  "updated_at" = NOW()
WHERE "set_id" = 'purchase_channel' AND "code" = '农贸市场';

-- 2) 全部未启用采购的按克食材统一启用采购
UPDATE "ingredient"
SET
  "procurement_enabled" = TRUE,
  "updated_at" = NOW()
WHERE "type" = 'FOOD' AND "base_unit" = 'G' AND "procurement_enabled" = FALSE;

-- 3) 修复芹菜农贸市场散称 SKU 脏数据（1kg 被错填为 12g）
UPDATE "procurement_sku" s
SET
  "purchase_to_base_ratio" = 1000,
  "packaging" = '{"links":[],"amount":1000,"amountUnit":"G","printedText":"散称"}'::jsonb,
  "updated_at" = NOW()
FROM "ingredient" i
WHERE s."ingredient_id" = i."id"
  AND i."name" = '芹菜'
  AND s."purchase_channel" = '农贸市场'
  AND LOWER(COALESCE(s."purchase_unit", '')) = 'kg'
  AND s."is_active" = TRUE
  AND s."purchase_to_base_ratio" <> 1000;

-- 4) 规范鸭肝农贸市场散称 SKU 的规格文案
UPDATE "procurement_sku" s
SET
  "product_model" = '散称',
  "packaging" = jsonb_set(
    COALESCE(s."packaging", '{"links":[],"amount":1000,"amountUnit":"G"}'::jsonb),
    '{printedText}',
    '"散称"'::jsonb
  ),
  "updated_at" = NOW()
FROM "ingredient" i
WHERE s."ingredient_id" = i."id"
  AND i."name" = '鸭肝'
  AND s."purchase_channel" = '农贸市场'
  AND LOWER(COALESCE(s."purchase_unit", '')) = 'kg'
  AND s."is_active" = TRUE;

-- 5) 停用 4 条农贸市场旧固定规格 SKU（仅置 is_active=false, is_default=false，历史单据外键完整保留）
-- 先暂存它们的折算公斤价用于新建散称 SKU 初始化参考价
CREATE TEMP TABLE tmp_deprecated_market_prices ON COMMIT DROP AS
SELECT
  s."ingredient_id",
  ROUND((s."current_purchase_price"::numeric * 1000.0 / GREATEST(s."purchase_to_base_ratio"::numeric, 1)), 2) AS price_per_kg
FROM "procurement_sku" s
JOIN "ingredient" i ON i."id" = s."ingredient_id"
WHERE s."purchase_channel" = '农贸市场'
  AND s."is_active" = TRUE
  AND s."current_purchase_price" IS NOT NULL
  AND s."current_purchase_price" > 0
  AND (
    (i."name" = '牛心' AND s."purchase_unit" = '份')
    OR (i."name" = '牛脾' AND s."purchase_unit" = '份')
    OR (i."name" = '猪心' AND s."purchase_unit" = '个')
    OR (i."name" = '青花鱼' AND s."purchase_unit" = '份')
  );

UPDATE "procurement_sku" s
SET
  "is_active" = FALSE,
  "is_default" = FALSE,
  "updated_at" = NOW()
FROM "ingredient" i
WHERE s."ingredient_id" = i."id"
  AND s."purchase_channel" = '农贸市场'
  AND s."is_active" = TRUE
  AND (
    (i."name" = '牛心' AND s."purchase_unit" = '份')
    OR (i."name" = '牛脾' AND s."purchase_unit" = '份')
    OR (i."name" = '猪心' AND s."purchase_unit" = '个')
    OR (i."name" = '青花鱼' AND s."purchase_unit" = '份')
  );

-- 6) 幂等批量补齐所有缺少农贸市场 kg 散称 SKU 的按克食材（115 种全覆盖）
INSERT INTO "procurement_sku" (
  "id",
  "ingredient_id",
  "name",
  "product_model",
  "purchase_channel",
  "purchase_unit",
  "packaging",
  "purchase_to_base_ratio",
  "current_purchase_price",
  "is_default",
  "is_active",
  "sort_order",
  "created_source",
  "created_at",
  "updated_at"
)
SELECT
  md5(random()::text || clock_timestamp()::text || i."id"),
  i."id",
  i."name",
  '散称',
  '农贸市场',
  'kg',
  '{"links":[],"amount":1000,"amountUnit":"G","printedText":"散称"}'::jsonb,
  1000,
  COALESCE(
    (SELECT t."price_per_kg" FROM tmp_deprecated_market_prices t WHERE t."ingredient_id" = i."id" LIMIT 1),
    CASE
      WHEN i."current_price_per_purchase_unit" > 0
        THEN ROUND((i."current_price_per_purchase_unit"::numeric * 1000.0 / GREATEST(i."purchase_to_base_ratio"::numeric, 1)), 2)
      ELSE NULL
    END
  ),
  NOT EXISTS (
    SELECT 1 FROM "procurement_sku" existing_default
    WHERE existing_default."ingredient_id" = i."id"
      AND existing_default."is_active" = TRUE
      AND existing_default."is_default" = TRUE
  ),
  TRUE,
  100,
  'BATCH_MIGRATION',
  NOW(),
  NOW()
FROM "ingredient" i
WHERE i."type" = 'FOOD'
  AND i."base_unit" = 'G'
  AND NOT EXISTS (
    SELECT 1 FROM "procurement_sku" existing_kg
    WHERE existing_kg."ingredient_id" = i."id"
      AND existing_kg."is_active" = TRUE
      AND existing_kg."purchase_channel" = '农贸市场'
      AND LOWER(COALESCE(existing_kg."purchase_unit", '')) = 'kg'
  );
