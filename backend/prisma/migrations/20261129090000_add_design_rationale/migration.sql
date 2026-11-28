-- 2026-11-29 定制食谱「设计思路」（见 docs/superpowers/specs/2026-11-29-custom-recipe-design-rationale-design.md）
--
-- 两列都只增可空列：老数据不回填，交付页没有内容时整块不显示。
-- "一句话卖点"（selling_point）保持原样，产品线继续使用；
-- 定制线只是不再写入/展示它，历史数据不删。
--
-- 回滚：DROP COLUMN "design_rationale"（两表各一条），不影响其它字段。

ALTER TABLE "design_recipe" ADD COLUMN "design_rationale" TEXT;
ALTER TABLE "recipe" ADD COLUMN "design_rationale" TEXT;
