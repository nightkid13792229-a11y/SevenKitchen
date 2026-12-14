import {
  MAX_PLAN_MACRO_PREVIEWS,
  PHASE_TOOL_BUDGET,
  forceProposeToolFor,
  phaseSystemLine,
  shouldForceEditAfterPreview,
  shouldLimitPlanMacroPreview,
  shouldRejectEmptyDraftPreview,
  toolsForForcedCall,
  toolsForPhase,
} from '../../../src/application/recipe-designer/agent/phase-policy';

function names(phase: 'PLAN' | 'SELECT' | 'DESIGN', flow: 'ORDER' | 'CATALOG') {
  return toolsForPhase(phase, flow).map((tool) => tool.function.name);
}

describe('recipe agent phase policy', () => {
  it('PLAN only exposes read tools, read-only preview_macros, ask and propose_plan', () => {
    const orderTools = names('PLAN', 'ORDER');
    const catalogTools = names('PLAN', 'CATALOG');

    expect(orderTools).toContain('read_design_context');
    expect(orderTools).toContain('read_draft');
    expect(orderTools).toContain('find_food');
    expect(orderTools).toContain('read_nutrition_profile');
    expect(orderTools).toContain('read_order_recipes');
    expect(orderTools).toContain('preview_macros');
    expect(orderTools).toContain('academic_web_search');
    expect(orderTools).toContain('academic_web_read');
    expect(orderTools).toContain('propose_plan');
    expect(orderTools).not.toContain('preview_assessment');
    expect(orderTools).not.toContain('propose_selection');
    expect(orderTools).not.toContain('edit_recipe');
    expect(orderTools).not.toContain('assess');
    expect(orderTools).not.toContain('write_copy');

    expect(catalogTools).toContain('read_draft');
    expect(catalogTools).toContain('find_food');
    expect(catalogTools).toContain('preview_macros');
    expect(catalogTools).toContain('propose_plan');
    expect(catalogTools).not.toContain('edit_recipe');
    expect(catalogTools).not.toContain('assess');
  });

  it('PLAN 阶段的 preview_macros 不受 DESIGN 试算写锁影响，但受单轮 PLAN 试算上限保护', () => {
    expect(
      shouldRejectEmptyDraftPreview({
        phase: 'PLAN',
        toolName: 'preview_macros',
        itemsInDraft: 0,
      }),
    ).toBe(false);
    expect(
      shouldForceEditAfterPreview({
        phase: 'PLAN',
        toolName: 'preview_macros',
        previewsSinceEdit: 99,
      }),
    ).toBe(false);

    expect(
      shouldLimitPlanMacroPreview({
        phase: 'PLAN',
        toolName: 'preview_macros',
        planMacroPreviews: MAX_PLAN_MACRO_PREVIEWS - 1,
      }),
    ).toBe(false);
    expect(
      shouldLimitPlanMacroPreview({
        phase: 'PLAN',
        toolName: 'preview_macros',
        planMacroPreviews: MAX_PLAN_MACRO_PREVIEWS,
      }),
    ).toBe(true);
    expect(
      shouldLimitPlanMacroPreview({
        phase: 'DESIGN',
        toolName: 'preview_macros',
        planMacroPreviews: MAX_PLAN_MACRO_PREVIEWS + 10,
      }),
    ).toBe(false);
    expect(
      shouldLimitPlanMacroPreview({
        phase: 'PLAN',
        toolName: 'read_draft',
        planMacroPreviews: MAX_PLAN_MACRO_PREVIEWS + 10,
      }),
    ).toBe(false);
  });

  it('SELECT exposes propose_selection but still no write tools', () => {
    const tools = names('SELECT', 'ORDER');

    expect(tools).toContain('propose_selection');
    expect(tools).toContain('match_food_name');
    expect(tools).toContain('read_nutrition_profile');
    expect(tools).toContain('read_order_recipes');
    expect(tools).toContain('preview_assessment');
    expect(tools).toContain('revise_plan');
    expect(tools).not.toContain('find_food');
    expect(tools).not.toContain('read_draft');
    expect(tools).not.toContain('kb_find');
    expect(tools).not.toContain('propose_plan');
    expect(tools).not.toContain('edit_recipe');
    expect(tools).not.toContain('assess');
    expect(tools).not.toContain('write_copy');
  });

  it('both CATALOG and ORDER DESIGN split into FOOD and SUPPLEMENT with flow-specific tool isolation', () => {
    const catalogFood = toolsForPhase('DESIGN', 'CATALOG', 'FOOD').map(
      (t) => t.function.name,
    );
    expect(catalogFood).toContain('edit_recipe');
    expect(catalogFood).toContain('preview_macros');
    expect(catalogFood).toContain('finish_food_stage');
    expect(catalogFood).toContain('revise_plan');
    expect(catalogFood).toContain('read_taxonomy');
    expect(catalogFood).toContain('read_series_stages');
    expect(catalogFood).not.toContain('read_order_recipes');
    expect(catalogFood).not.toContain('read_dog_recipe_history');
    expect(catalogFood).not.toContain('assess');
    expect(catalogFood).not.toContain('propose_supplement');
    expect(catalogFood).not.toContain('finish');
    expect(catalogFood).not.toContain('reopen_selection');

    const catalogSupp = toolsForPhase('DESIGN', 'CATALOG', 'SUPPLEMENT').map(
      (t) => t.function.name,
    );
    expect(catalogSupp).toContain('assess');
    expect(catalogSupp).toContain('reopen_food_stage');
    expect(catalogSupp).toContain('finish');
    expect(catalogSupp).toContain('edit_recipe');
    expect(catalogSupp).toContain('read_series_stages');
    expect(catalogSupp).not.toContain('propose_supplement');
    expect(catalogSupp).not.toContain('read_order_recipes');
    expect(catalogSupp).not.toContain('read_dog_recipe_history');
    expect(catalogSupp).not.toContain('preview_macros');
    expect(catalogSupp).not.toContain('finish_food_stage');

    const orderFood = toolsForPhase('DESIGN', 'ORDER', 'FOOD').map(
      (t) => t.function.name,
    );
    expect(orderFood).toContain('edit_recipe');
    expect(orderFood).toContain('preview_macros');
    expect(orderFood).toContain('finish_food_stage');
    expect(orderFood).toContain('revise_plan');
    expect(orderFood).toContain('read_order_recipes');
    expect(orderFood).not.toContain('read_series_stages');
    expect(orderFood).not.toContain('read_taxonomy');
    expect(orderFood).not.toContain('update_recipe_name');
    expect(orderFood).not.toContain('update_design_rationale');
    expect(orderFood).not.toContain('write_production_steps');
    expect(orderFood).not.toContain('write_copy');
    expect(orderFood).not.toContain('read_launch_readiness');
    expect(orderFood).not.toContain('assess');
    expect(orderFood).not.toContain('propose_supplement');
    expect(orderFood).not.toContain('preview_assessment');
    expect(orderFood).not.toContain('finish');
    expect(orderFood).not.toContain('reopen_selection');

    const orderSupp = toolsForPhase('DESIGN', 'ORDER', 'SUPPLEMENT').map(
      (t) => t.function.name,
    );
    expect(orderSupp).toContain('assess');
    expect(orderSupp).not.toContain('propose_supplement');
    expect(orderSupp).toContain('reopen_food_stage');
    expect(orderSupp).toContain('finish');
    expect(orderSupp).toContain('revise_plan');
    expect(orderSupp).toContain('edit_recipe');
    expect(orderSupp).not.toContain('read_series_stages');
    expect(orderSupp).not.toContain('preview_macros');
    expect(orderSupp).not.toContain('finish_food_stage');
    expect(orderSupp).not.toContain('write_production_steps');
    expect(orderSupp).not.toContain('update_recipe_name');
    expect(orderSupp).not.toContain('update_design_rationale');
    expect(orderSupp).not.toContain('write_copy');
    expect(orderSupp).not.toContain('read_launch_readiness');
  });

  it('设计对话 Agent 在所有阶段均不暴露收尾与交付工具', () => {
    const forbidden = [
      'write_production_steps',
      'update_recipe_name',
      'update_design_rationale',
      'write_copy',
      'read_launch_readiness',
    ];
    for (const flow of ['ORDER', 'CATALOG'] as const) {
      for (const phase of ['PLAN', 'SELECT', 'DESIGN'] as const) {
        const exposed = toolsForPhase(phase, flow).map((t) => t.function.name);
        for (const toolName of forbidden) {
          expect(exposed).not.toContain(toolName);
        }
      }
    }
  });

  it('强制评估时把工具表收窄到只剩 assess', () => {
    const tools = toolsForPhase('DESIGN', 'ORDER', 'SUPPLEMENT');
    expect(tools.map((tool) => tool.function.name)).toContain('edit_recipe');

    const forced = toolsForForcedCall(tools, 'assess');

    expect(forced.map((tool) => tool.function.name)).toEqual(['assess']);
    // 其它强制工具不动，仍保留完整工具表
    expect(toolsForForcedCall(tools, 'ask')).toBe(tools);
    expect(toolsForForcedCall(tools, null)).toBe(tools);
  });

  it('ORDER hides the product-line taxonomy tool in every phase', () => {
    for (const phase of ['PLAN', 'SELECT', 'DESIGN'] as const) {
      expect(names(phase, 'ORDER')).not.toContain('read_taxonomy');
    }
  });

  it('CATALOG keeps the taxonomy tool', () => {
    expect(names('PLAN', 'CATALOG')).toContain('read_taxonomy');
  });

  it('only forces propose near the resource budget', () => {
    const forceAt = PHASE_TOOL_BUDGET.PLAN - 12;
    expect(forceAt).toBeLessThan(PHASE_TOOL_BUDGET.PLAN);
    expect(forceProposeToolFor('PLAN', forceAt - 1)).toBeNull();
    expect(forceProposeToolFor('PLAN', forceAt)).toBe('propose_plan');
    expect(forceProposeToolFor('SELECT', forceAt)).toBe('propose_selection');
    expect(forceProposeToolFor('DESIGN', 30)).toBeNull();
  });

  it('gives the model a phase instruction', () => {
    expect(phaseSystemLine('PLAN')).toContain('不要改配方');
    expect(phaseSystemLine('PLAN')).toContain('0 命中就换词');
    expect(phaseSystemLine('SELECT')).toContain('不要改配方');
    expect(phaseSystemLine('DESIGN', 'CATALOG', 'FOOD')).toContain('食材与宏量');
    expect(phaseSystemLine('DESIGN', 'CATALOG', 'SUPPLEMENT')).toContain('补剂与营养评估');
  });
});
