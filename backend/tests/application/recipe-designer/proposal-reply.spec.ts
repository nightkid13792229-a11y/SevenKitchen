/**
 * 方案/选材/补剂提交后的「助手回执」（2026-11-30）。
 *
 * 背景：提交卡片（propose_plan / propose_selection）过去只写 session，
 * 不写 ASSISTANT 消息；下一轮回灌历史时，模型看到的最后一条人类消息
 * 还是上一轮的要求，于是把已经执行过的事又答一遍（2026-11-29 实测：
 * 用户问「最近 5 次」，模型先补答了两轮前的「加两条数值约束」）。
 */
import { proposalReplyText } from '../../../src/application/recipe-designer/agent/proposal-reply';

describe('proposalReplyText', () => {
  it('方案提交后说明约束条数，并指向「确认方案」', () => {
    const text = proposalReplyText('propose_plan', {
      summary: '维持型全价熟食',
      constraints: [{}, {}],
      nonNutrient: [{}],
    });

    expect(text).toContain('2 条数值约束');
    expect(text).toContain('1 条非数值约束');
    expect(text).toContain('确认方案');
  });

  it('选材提交后带上清单条数，并指向「确认选材」', () => {
    const text = proposalReplyText('propose_selection', {
      items: Array.from({ length: 6 }, () => ({ name: '火鸡胸肉' })),
    });

    expect(text).toContain('6 项');
    expect(text).toContain('确认选材');
  });

  it('补剂提案提示逐条勾选（不会自动写入配方）', () => {
    const text = proposalReplyText('propose_supplement', {
      items: [{ name: '锌片' }, { name: '鱼油' }, { name: '钙粉' }],
    });

    expect(text).toContain('3 项');
    expect(text).toContain('逐条勾选');
  });

  it('数据不完整也不抛错（模型可能只提交空壳）', () => {
    const text = proposalReplyText('propose_plan', null);
    expect(text).toContain('确认方案');
  });
});
