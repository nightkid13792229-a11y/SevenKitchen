import {
  PHASE_TOOL_BUDGET,
  forceProposeToolFor,
  phaseSystemLine,
  toolsForForcedCall,
  toolsForPhase,
} from '../../../src/application/recipe-designer/agent/phase-policy';

function names(phase: 'PLAN' | 'SELECT' | 'DESIGN', flow: 'ORDER' | 'CATALOG') {
  return toolsForPhase(phase, flow).map((tool) => tool.function.name);
}

describe('recipe agent phase policy', () => {
  it('PLAN only exposes read tools, ask and propose_plan', () => {
    const tools = names('PLAN', 'ORDER');

    expect(tools).toContain('read_design_context');
    expect(tools).toContain('read_nutrition_profile');
    expect(tools).toContain('read_order_recipes');
    expect(tools).toContain('propose_plan');
    expect(tools).not.toContain('preview_assessment');
    expect(tools).not.toContain('propose_selection');
    expect(tools).not.toContain('edit_recipe');
    expect(tools).not.toContain('assess');
    expect(tools).not.toContain('write_copy');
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

  it('DESIGN exposes write tools', () => {
    const tools = names('DESIGN', 'ORDER');

    expect(tools).toContain('edit_recipe');
    expect(tools).not.toContain('match_food_name');
    expect(tools).toContain('propose_supplement');
    expect(tools).toContain('write_production_steps');
    expect(tools).toContain('read_nutrition_profile');
    expect(tools).toContain('read_order_recipes');
    expect(tools).toContain('preview_assessment');
    expect(tools).toContain('assess');
    expect(tools).toContain('write_copy');
    expect(tools).toContain('revise_plan');
    expect(tools).toContain('reopen_selection');
    expect(tools).not.toContain('propose_plan');
    expect(tools).not.toContain('propose_selection');
  });

  it('ORDER 的 write_copy 不提供卖点，CATALOG 仍提供', () => {
    const order = toolsForPhase('DESIGN', 'ORDER').find(
      (tool) => tool.function.name === 'write_copy',
    )!;
    const catalog = toolsForPhase('DESIGN', 'CATALOG').find(
      (tool) => tool.function.name === 'write_copy',
    )!;

    expect(
      Object.keys((order.function.parameters as any).properties),
    ).not.toContain('sellingPoint');
    expect(
      Object.keys((catalog.function.parameters as any).properties),
    ).toContain('sellingPoint');
    expect(order.function.description).toContain('不写');
  });

  it('强制评估时把工具表收窄到只剩 assess', () => {
    const tools = toolsForPhase('DESIGN', 'ORDER');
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
    expect(phaseSystemLine('DESIGN')).toContain('配方编辑');
  });
});
