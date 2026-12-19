-- 食谱草稿独立持久化临床/特殊营养目标（2026-12-20，双内置 Agent 精简第二步 2A）
-- 使外部 Agent 与人工可直接读写草稿级特殊营养目标，不再依赖内置 AI 会话记录；
-- clinical_plan_cleared_at 用于区分“主动清空”与“未设置（兼容回退旧 AI 会话）”。

ALTER TABLE "design_recipe"
  ADD COLUMN IF NOT EXISTS "clinical_plan_json" JSONB,
  ADD COLUMN IF NOT EXISTS "clinical_plan_updated_at" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "clinical_plan_cleared_at" TIMESTAMP(3);
