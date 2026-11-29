import { executeTool } from '../../../src/application/recipe-designer/agent/tools';
import { normalizeSupplementProposal } from '../../../src/application/recipe-designer/agent/propose-supplement';

describe('补剂提案工具', () => {
  it('归一化补剂提案，保留 fieldPath 与克数', () => {
    const proposal = normalizeSupplementProposal({
      summary: '评估缺口',
      items: [
        {
          nutritionFoodId: 'nf-zinc',
          name: '锌片',
          weightG: 1,
          fieldPath: 'minerals.zinc',
          unit: 'mg',
          reason: '锌不足',
        },
      ],
    });

    expect(proposal).toEqual({
      summary: '评估缺口',
      items: [
        {
          nutritionFoodId: 'nf-zinc',
          name: '锌片',
          weightG: 1,
          fieldPath: 'minerals.zinc',
          unit: 'mg',
          reason: '锌不足',
        },
      ],
    });
  });

  it('空提案拒绝', () => {
    expect(() => normalizeSupplementProposal({ items: [] })).toThrow(
      '补剂提案至少 1 项',
    );
  });

  it('不设条数上限：缺口有几项就收几项', () => {
    const items = Array.from({ length: 8 }, (_, index) => ({
      nutritionFoodId: `nf-${index}`,
      name: `补剂${index}`,
      weightG: 1,
      fieldPath: `minerals.nutrient${index}`,
      reason: '缺口',
    }));

    const proposal = normalizeSupplementProposal({ items });

    expect(proposal.items).toHaveLength(8);
  });

  it('同一补剂重复列只保留第一条', () => {
    const proposal = normalizeSupplementProposal({
      items: [
        {
          nutritionFoodId: 'nf-zinc',
          name: '锌片',
          weightG: 1,
          fieldPath: 'minerals.zinc',
          reason: '缺口',
        },
        {
          nutritionFoodId: 'nf-zinc',
          name: '锌片',
          weightG: 2,
          fieldPath: 'minerals.zinc',
          reason: '重复',
        },
      ],
    });

    expect(proposal.items).toHaveLength(1);
    expect(proposal.items[0].weightG).toBe(1);
  });

  it('工具返回提案但不写草稿', async () => {
    const context = {
      port: {} as any,
      catalog: {} as any,
      knowledge: {} as any,
      onAsk: jest.fn(),
    };
    const outcome = (await executeTool(
      'propose_supplement',
      {
        items: [
          {
            nutritionFoodId: 'nf-zinc',
            name: '锌片',
            weightG: 1,
            fieldPath: 'minerals.zinc',
            reason: '锌不足',
          },
        ],
      },
      context,
    )) as any;

    expect(outcome.ok).toBe(true);
    expect(outcome.data.items).toHaveLength(1);
    expect(outcome.summary).toContain('补剂提案');
  });
});
