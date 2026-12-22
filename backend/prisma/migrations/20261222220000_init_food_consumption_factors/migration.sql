-- 初始化食材实耗系数（16 项去皮/去壳/带壳蛋类 + 9 项煮熟称重谷物豆类；燕麦片与藜麦保持 1.00 不动）
-- 仅更新尚未经过真实盘点校准且仍为默认 1.00 的食材，保证幂等且不覆盖后续盘点校准结果。
UPDATE "ingredient" AS i
SET
  "consumption_factor" = v.factor,
  "last_calibrated_at" = COALESCE(i."last_calibrated_at", NOW())
FROM (
  VALUES
    -- 去皮 / 去壳 / 带壳蛋类（16 项）
    ('青口贝', 1.80::double precision),
    ('冬瓜', 1.35::double precision),
    ('芦笋', 1.35::double precision),
    ('南瓜', 1.25::double precision),
    ('梨（鲜）', 1.20::double precision),
    ('鸭蛋', 1.18::double precision),
    ('鹌鹑蛋', 1.18::double precision),
    ('苹果', 1.15::double precision),
    ('紫薯', 1.15::double precision),
    ('红薯', 1.15::double precision),
    ('山药', 1.15::double precision),
    ('芋头', 1.15::double precision),
    ('鸡蛋', 1.14::double precision),
    ('土豆', 1.12::double precision),
    ('白萝卜', 1.10::double precision),
    ('胡萝卜', 1.08::double precision),
    -- 煮熟称重谷物 / 豆类（9 项；燕麦片、藜麦按干/生重保持 1.00）
    ('小米', 0.35::double precision),
    ('大米', 0.40::double precision),
    ('燕麦米', 0.40::double precision),
    ('糙米', 0.42::double precision),
    ('黑米', 0.42::double precision),
    ('薏仁米', 0.42::double precision),
    ('红小豆', 0.45::double precision),
    ('绿豆', 0.45::double precision),
    ('大豆', 0.45::double precision)
) AS v(name, factor)
WHERE i."type" = 'FOOD'
  AND i."name" = v.name
  AND i."calibration_count" = 0
  AND ABS(i."consumption_factor" - 1.0) < 0.0005;

-- 修正两项显示单位标错的食材
UPDATE "ingredient"
SET "unit_display_label" = 'g'
WHERE "type" = 'FOOD'
  AND "name" = '芋头'
  AND "base_unit" = 'G'
  AND "unit_display_label" = '份';

UPDATE "ingredient"
SET "unit_display_label" = '毫升'
WHERE "type" = 'FOOD'
  AND "name" = '玉米油'
  AND "base_unit" = 'ML'
  AND "unit_display_label" = 'g';

-- 合并羊肚菌档案：
-- 1. 将现有食谱引用的「羊肚菌（鲜）」更名为「羊肚菌」，开启库存管理，并设置干货折算系数 0.20
UPDATE "ingredient"
SET
  "name" = '羊肚菌',
  "inventory_tracked" = true,
  "consumption_factor" = CASE
    WHEN "calibration_count" = 0 AND ABS("consumption_factor" - 1.0) < 0.0005
    THEN 0.20
    ELSE "consumption_factor"
  END,
  "last_calibrated_at" = COALESCE("last_calibrated_at", NOW())
WHERE "id" = '29c41b2f-f5f4-4930-9edc-4c70e8d8ebd2'
  AND NOT EXISTS (
    SELECT 1 FROM "ingredient" other
    WHERE other."name" = '羊肚菌'
      AND other."id" <> '29c41b2f-f5f4-4930-9edc-4c70e8d8ebd2'
  );

-- 2. 把原「羊肚菌(干)」下的沃集鲜 20g 干货采购商品迁移到「羊肚菌」并设为默认采购商品
UPDATE "procurement_sku"
SET "is_default" = false
WHERE "ingredient_id" = '29c41b2f-f5f4-4930-9edc-4c70e8d8ebd2'
  AND EXISTS (
    SELECT 1 FROM "procurement_sku" sku
    WHERE sku."id" = '6b33a5c9-eb93-499b-9c76-ebe07a37530d'
  );

UPDATE "procurement_sku_price_history"
SET "ingredient_id" = '29c41b2f-f5f4-4930-9edc-4c70e8d8ebd2'
WHERE "procurement_sku_id" = '6b33a5c9-eb93-499b-9c76-ebe07a37530d'
  AND EXISTS (
    SELECT 1 FROM "ingredient" ing
    WHERE ing."id" = '29c41b2f-f5f4-4930-9edc-4c70e8d8ebd2'
  );

UPDATE "procurement_sku"
SET
  "ingredient_id" = '29c41b2f-f5f4-4930-9edc-4c70e8d8ebd2',
  "is_default" = true
WHERE "id" = '6b33a5c9-eb93-499b-9c76-ebe07a37530d'
  AND EXISTS (
    SELECT 1 FROM "ingredient" ing
    WHERE ing."id" = '29c41b2f-f5f4-4930-9edc-4c70e8d8ebd2'
  );

-- 3. 先清理该冗余档案的营养表映射（线上外键为 RESTRICT），再安全删除未被任何食谱/采购单/库存流水引用的冗余「羊肚菌(干)」档案
DELETE FROM "nutrition_food_mapping"
WHERE "ingredient_id" = '3e082f08-c90c-4a45-bca7-a27e91943484'
  AND NOT EXISTS (
    SELECT 1 FROM "recipe_item" ri
    WHERE ri."ingredient_id" = '3e082f08-c90c-4a45-bca7-a27e91943484'
  )
  AND NOT EXISTS (
    SELECT 1 FROM "purchase_item" pi
    WHERE pi."ingredient_id" = '3e082f08-c90c-4a45-bca7-a27e91943484'
  )
  AND NOT EXISTS (
    SELECT 1 FROM "inventory_ledger_entry" le
    WHERE le."ingredient_id" = '3e082f08-c90c-4a45-bca7-a27e91943484'
  );

DELETE FROM "ingredient"
WHERE "id" = '3e082f08-c90c-4a45-bca7-a27e91943484'
  AND NOT EXISTS (
    SELECT 1 FROM "recipe_item" ri
    WHERE ri."ingredient_id" = '3e082f08-c90c-4a45-bca7-a27e91943484'
  )
  AND NOT EXISTS (
    SELECT 1 FROM "purchase_item" pi
    WHERE pi."ingredient_id" = '3e082f08-c90c-4a45-bca7-a27e91943484'
  )
  AND NOT EXISTS (
    SELECT 1 FROM "inventory_ledger_entry" le
    WHERE le."ingredient_id" = '3e082f08-c90c-4a45-bca7-a27e91943484'
  );
