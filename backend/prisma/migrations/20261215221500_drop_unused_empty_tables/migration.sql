-- Drop three confirmed unused empty tables (production row count = 0, zero code references):
--   1. custom_recipe_delivery_share
--   2. custom_recipe_form_field
--   3. design_recipe_ai_generation_log

DROP TABLE IF EXISTS "custom_recipe_delivery_share";
DROP TABLE IF EXISTS "custom_recipe_form_field";
DROP TABLE IF EXISTS "design_recipe_ai_generation_log";
