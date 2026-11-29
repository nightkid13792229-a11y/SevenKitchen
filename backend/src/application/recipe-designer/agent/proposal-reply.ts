/**
 * 提交类工具的「助手回执」（2026-11-30）。
 *
 * 为什么需要：`propose_plan` / `propose_selection` / `propose_supplement`
 * 成功时只写 session（卡片），不写 ASSISTANT 消息。而回灌给模型的历史
 * 只含 USER / ASSISTANT 两类文本 —— 模型下一轮看到的仍是用户上一轮的
 * 要求，中间没有自己的回复，于是把已经办完的事又答一遍。
 *
 * 这里给每次提交补一句短回执：既写在对话里（人能看到），也进历史
 * （模型知道自己已经答过、在等人工确认）。
 */
export type ProposalToolName =
  | 'propose_plan'
  | 'propose_selection'
  | 'propose_supplement';

function countOf(value: unknown): number {
  return Array.isArray(value) ? value.length : 0;
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object'
    ? (value as Record<string, unknown>)
    : {};
}

export function proposalReplyText(
  tool: ProposalToolName,
  data: unknown,
): string {
  const record = asRecord(data);

  switch (tool) {
    case 'propose_plan': {
      const constraints = countOf(record.constraints);
      const nonNutrient = countOf(record.nonNutrient);
      const parts = [`${constraints} 条数值约束`];
      if (nonNutrient > 0) {
        parts.push(`${nonNutrient} 条非数值约束`);
      }
      return `营养方案已提交：${parts.join('、')}。请在右侧点「确认方案」；确认后我按这份方案继续核对选材与配方。`;
    }
    case 'propose_selection': {
      return `选材清单已提交：${countOf(record.items)} 项。请在右侧点「确认选材」；确认后进入配方编辑。`;
    }
    case 'propose_supplement': {
      return `补剂提案已提交：${countOf(record.items)} 项。请逐条勾选确认，确认后我再写入配方。`;
    }
    default:
      return '已提交，请在右侧确认。';
  }
}
