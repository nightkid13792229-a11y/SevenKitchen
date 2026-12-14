import { loadSkillsForPhase } from '../../../src/application/recipe-designer/agent/skill-loader';

describe('recipe agent skills', () => {
  it('loads the plan skill', () => {
    expect(loadSkillsForPhase('PLAN')).toContain('recipe-plan');
  });

  it('loads two-stage design skills (FOOD and SUPPLEMENT) for both ORDER and CATALOG', () => {
    const foodCatalog = loadSkillsForPhase('DESIGN', 'CATALOG', 'FOOD');
    expect(foodCatalog).toContain('recipe-food-stage');
    expect(foodCatalog).toContain('recipe-ingredients');
    expect(foodCatalog).not.toContain('recipe-supplement-stage');

    const suppCatalog = loadSkillsForPhase('DESIGN', 'CATALOG', 'SUPPLEMENT');
    expect(suppCatalog).toContain('recipe-supplement-stage');
    expect(suppCatalog).toContain('recipe-assessment');
    expect(suppCatalog).toContain('recipe-supplement');
    expect(suppCatalog).not.toContain('recipe-food-stage');
  });

  it('does not hard-code general food taboos in skills', () => {
    expect(loadSkillsForPhase('PLAN')).not.toContain('豆类、粗纤维');
    expect(loadSkillsForPhase('PLAN')).not.toContain('MAINTAIN 不写');
    expect(loadSkillsForPhase('SELECT')).not.toContain('高脂坚果');
    expect(loadSkillsForPhase('SELECT')).not.toContain('高碘海藻');
  });

  it('选材规则不再要求覆盖 15 类，并支持对话里只删指定项', () => {
    const select = loadSkillsForPhase('SELECT');
    expect(select).not.toContain('15 类');
    expect(select).not.toContain('skippedCategories');
    expect(select).toContain('只删用户点名的那一项');
  });

  it('补档后要求重新提交清单，而不是只口头核对', () => {
    const select = loadSkillsForPhase('SELECT');
    expect(select).toContain('重新提交');
    expect(select).toContain('propose_selection');
  });

  it('loads both recipe-plan and recipe-catalog-planning for CATALOG PLAN phase', () => {
    const text = loadSkillsForPhase('PLAN', 'CATALOG');
    expect(text).toContain('# recipe-plan');
    expect(text).toContain('# recipe-catalog-planning');
    expect(text).toContain('read_catalog_gap_analysis');
    expect(text).toContain('set_series_taxonomy');
    expect(text).toContain('start_routine_catalog_design');
    expect(text).toContain('PER_KG_DM');
  });

  it('does not load removed recipe-catalog-starter skill or propose_catalog_starter', () => {
    const planCatalog = loadSkillsForPhase('PLAN', 'CATALOG');
    const selectCatalog = loadSkillsForPhase('SELECT', 'CATALOG');
    expect(planCatalog).not.toContain('propose_catalog_starter');
    expect(selectCatalog).not.toContain('propose_catalog_starter');
    expect(selectCatalog).not.toContain('recipe-catalog-starter');
  });

  it('includes structured finish guidance in SUPPLEMENT stage and differentiation profile check in FOOD stage', () => {
    const foodCatalog = loadSkillsForPhase('DESIGN', 'CATALOG', 'FOOD');
    expect(foodCatalog).toContain('read_catalog_ingredient_stats');
    expect(foodCatalog).toContain('read_nutrition_profile');

    const suppCatalog = loadSkillsForPhase('DESIGN', 'CATALOG', 'SUPPLEMENT');
    expect(suppCatalog).toContain('选材思路与差异化说明');
    expect(suppCatalog).toContain('补剂配齐与全项评估结果');
  });

  it('方案阶段不再让模型调用不可用的 reopen_selection', () => {
    const plan = loadSkillsForPhase('PLAN');
    expect(plan).not.toContain('用户同意后调用 `reopen_selection`');
    expect(plan).toContain('方案阶段不要调用');
  });

  it('方案手册解除“不查原料库”禁令、去除易被机械照抄的磷虾油括号口诀并启发同源过敏排查，配比手册支持结构受迫时坦诚建言微调方案', () => {
    const plan = loadSkillsForPhase('PLAN', 'ORDER');
    expect(plan).not.toContain('不查原料库');
    expect(plan).not.toContain('（鱼油/磷虾油/海鱼；海产过敏时写藻油）');
    expect(plan).toContain('find_food');
    expect(plan).toContain('assessmentBaseline');
    expect(plan).toContain('同源');

    const foodOrder = loadSkillsForPhase('DESIGN', 'ORDER', 'FOOD');
    expect(foodOrder).toContain('revise_plan');
    expect(foodOrder).toContain('天然');

    const suppOrder = loadSkillsForPhase('DESIGN', 'ORDER', 'SUPPLEMENT');
    expect(suppOrder).toContain('revise_plan');
  });
});
