-- 定制食谱 AI 设计流程优化与局部重构（2026-12-06）
-- 1. 新增食材段 / 补剂段枚举 RecipeAgentDesignStage
-- 2. RecipeDesignAgentSession 新增 design_stage / plan_source_draft_id / dog_context_snapshot
-- 3. 新增原料最近选用营养档案记忆表 ingredient_nutrition_profile_history

DO $$ BEGIN
    CREATE TYPE "RecipeAgentDesignStage" AS ENUM ('FOOD', 'SUPPLEMENT');
EXCEPTION
    WHEN duplicate_object THEN NULL;
END $$;

ALTER TABLE "recipe_design_agent_session"
    ADD COLUMN IF NOT EXISTS "design_stage" "RecipeAgentDesignStage",
    ADD COLUMN IF NOT EXISTS "plan_source_draft_id" TEXT,
    ADD COLUMN IF NOT EXISTS "dog_context_snapshot" JSONB;

CREATE TABLE IF NOT EXISTS "ingredient_nutrition_profile_history" (
    "id" TEXT NOT NULL,
    "ingredient_id" TEXT NOT NULL,
    "nutrition_food_id" TEXT NOT NULL,
    "source" VARCHAR(40) NOT NULL DEFAULT 'MANUAL',
    "updated_by" TEXT,
    "used_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ingredient_nutrition_profile_history_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "ingredient_nutrition_profile_history_ingredient_id_key"
    ON "ingredient_nutrition_profile_history"("ingredient_id");
CREATE INDEX IF NOT EXISTS "ingredient_nutrition_profile_history_nutrition_food_id_idx"
    ON "ingredient_nutrition_profile_history"("nutrition_food_id");

DO $$ BEGIN
    ALTER TABLE "ingredient_nutrition_profile_history"
        ADD CONSTRAINT "ingredient_nutrition_profile_history_ingredient_id_fkey"
        FOREIGN KEY ("ingredient_id") REFERENCES "ingredient"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION
    WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
    ALTER TABLE "ingredient_nutrition_profile_history"
        ADD CONSTRAINT "ingredient_nutrition_profile_history_nutrition_food_id_fkey"
        FOREIGN KEY ("nutrition_food_id") REFERENCES "nutrition_food"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION
    WHEN duplicate_object THEN NULL;
END $$;
