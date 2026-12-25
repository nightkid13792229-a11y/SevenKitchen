-- Add index for IngredientProposal lookup by result_ingredient_id (used by AdminController.getAllIngredients hasCreationAudit)
CREATE INDEX IF NOT EXISTS "ingredient_proposal_result_ingredient_id_action_status_idx"
  ON "ingredient_proposal"("result_ingredient_id", "action", "status");
