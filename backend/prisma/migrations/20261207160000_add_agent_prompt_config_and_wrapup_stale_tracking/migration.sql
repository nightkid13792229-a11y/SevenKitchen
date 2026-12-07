-- Add editable system prompt config table for lightweight wrapup agents
CREATE TABLE IF NOT EXISTS "agent_prompt_config" (
    "purpose" VARCHAR(80) NOT NULL,
    "system_prompt" TEXT NOT NULL,
    "updated_by" TEXT,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "agent_prompt_config_pkey" PRIMARY KEY ("purpose")
);

-- Track ingredient edits vs wrapup generation revision on design_recipe
ALTER TABLE "design_recipe"
    ADD COLUMN IF NOT EXISTS "ingredients_revision" INTEGER NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS "wrapup_ingredients_revision" INTEGER;
