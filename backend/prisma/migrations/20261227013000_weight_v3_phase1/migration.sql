-- 体重管理板块 V3.0 阶段一升级：
-- 1. Dog 新增 feeding_planner_config（供控重喂食规划按狗云端记忆）
-- 2. WeightGoalPlan 新增 plan_mode（支持幼犬温和控体态模式）、last_energy_adjusted_at、last_bcs_review_at
-- 3. 存量未应用计划（is_applied = false）统一平滑归入 PAUSED，消除双暂停状态分裂

ALTER TABLE "dog"
  ADD COLUMN IF NOT EXISTS "feeding_planner_config" JSONB;

ALTER TABLE "weight_goal_plan"
  ADD COLUMN IF NOT EXISTS "plan_mode" VARCHAR(32) NOT NULL DEFAULT 'STANDARD',
  ADD COLUMN IF NOT EXISTS "last_energy_adjusted_at" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "last_bcs_review_at" TIMESTAMP(3);

UPDATE "weight_goal_plan"
SET
  "status" = 'PAUSED',
  "paused_at" = COALESCE("paused_at", NOW()),
  "paused_reason" = COALESCE("paused_reason", '家长手动暂停'),
  "updated_at" = NOW()
WHERE "status" IN ('ACTIVE', 'MAINTENANCE')
  AND "is_applied" = false;
