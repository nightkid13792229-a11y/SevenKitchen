-- 2026-12-01 燕麦米两条营养档案改名（老板确认）
--
-- 背景：原料「燕麦米」(fcd93c98-3500-4c89-afe3-1bce83afa092) 下挂两条营养档案，
-- 展示名都叫「燕麦米」，在原料卡的「档案中文名」列和配方选档案时无法区分：
--   1) b7c3f8a2-4d1e-4c7a-9f6b-2e8a1c5d7f90
--      燕麦米，钢切/生干（USDA 2346397 + 173904 补全）—— 当前主档案
--   2) 66c6f0d7-4c5b-4a22-8189-2b9c82222c12
--      燕麦米，整粒煮饭（KO_RDA 귀리·도정·밥）—— 当前次级档案
--
-- 只改展示名 display_name_zh，不动营养数据、不动映射关系、不动来源 name。
-- 全部按「id + 旧显示名」双条件更新：换到没有这些档案的库、或已经执行过一次时
-- 都是空操作，不会误改同 id 被复用的别的数据。

UPDATE nutrition_food
   SET display_name_zh = '燕麦米（钢切，生）',
       display_name_zh_source = 'MANUAL',
       display_name_zh_reviewed_at = now(),
       display_name_zh_reviewed_by = 'migration:20261201013000',
       updated_at = now()
 WHERE id = 'b7c3f8a2-4d1e-4c7a-9f6b-2e8a1c5d7f90'
   AND display_name_zh = '燕麦米';

UPDATE nutrition_food
   SET display_name_zh = '燕麦米（整粒，煮熟）',
       display_name_zh_source = 'MANUAL',
       display_name_zh_reviewed_at = now(),
       display_name_zh_reviewed_by = 'migration:20261201013000',
       updated_at = now()
 WHERE id = '66c6f0d7-4c5b-4a22-8189-2b9c82222c12'
   AND display_name_zh = '燕麦米';
