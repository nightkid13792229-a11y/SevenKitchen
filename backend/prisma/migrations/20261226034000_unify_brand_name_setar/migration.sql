-- 统一品牌名为「Setar赛文的食堂」并清理历史旧称呼（SevenKitchen / 赛文的食堂 / 找Seven爸）
ALTER TABLE "customer_service_config"
  ALTER COLUMN "default_card_title_template" SET DEFAULT 'Setar赛文的食堂 客服咨询';

ALTER TABLE "supplement_shop_config"
  ALTER COLUMN "label_brand_name" SET DEFAULT 'Setar赛文的食堂';

-- 仅同步仍停留在历史默认值的单例配置，不覆盖运营后续自定义文案
UPDATE "customer_service_config"
SET "default_card_title_template" = 'Setar赛文的食堂 客服咨询'
WHERE "default_card_title_template" IN ('SevenKitchen 客服咨询', 'Setar 赛文的食堂 客服咨询');

UPDATE "customer_service_config"
SET "floating_button_text" = '客服'
WHERE "floating_button_text" IN ('找Seven爸', '联系Seven爸', '联系 Seven爸', '找Seven爸爸', '联系Seven爸爸');

UPDATE "supplement_shop_config"
SET "label_brand_name" = 'Setar赛文的食堂'
WHERE "label_brand_name" IN ('赛文的食堂', 'Setar 赛文的食堂', 'seven的厨房', 'SevenKitchen', '七号厨房');
