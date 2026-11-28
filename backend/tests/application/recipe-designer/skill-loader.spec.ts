import { loadSkillsForPhase } from '../../../src/application/recipe-designer/agent/skill-loader';

describe('recipe agent skills', () => {
  it('loads the plan skill', () => {
    expect(loadSkillsForPhase('PLAN')).toContain('recipe-plan');
  });

  it('loads design and assessment skills', () => {
    const text = loadSkillsForPhase('DESIGN');
    expect(text).toContain('recipe-design');
    expect(text).toContain('recipe-assessment');
    expect(text).toContain('recipe-supplement');
    expect(text).toContain('recipe-production');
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

  it('方案阶段不再让模型调用不可用的 reopen_selection', () => {
    const plan = loadSkillsForPhase('PLAN');
    expect(plan).not.toContain('用户同意后调用 `reopen_selection`');
    expect(plan).toContain('方案阶段不要调用');
  });
});
