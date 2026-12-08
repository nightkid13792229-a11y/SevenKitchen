import {
  extractRationalePendingQuestions,
  formatAskMessage,
  hasAnsweredAskInSession,
  hasUnansweredAskAfterLastUser,
  normalizeAskArgs,
  stripEmptyPendingSectionFromRationale,
} from '../../../src/application/recipe-designer/agent/ask-questions';
import { executeTool } from '../../../src/application/recipe-designer/agent/tools';
import { normalizePlan } from '../../../src/application/recipe-designer/agent/propose-plan';
import { RecipeAgentService } from '../../../src/application/recipe-designer/agent/recipe-agent.service';

describe('ask-questions & multi-step Q&A', () => {
  describe('normalizeAskArgs', () => {
    it('supports multi-step questions payload and strips duplicate "其他" options', () => {
      const normalized = normalizeAskArgs({
        title: '定方案前先确认 2 个关键问题',
        questions: [
          {
            question: '本次减脂和护肝冲突，您希望优先满足哪一侧？',
            options: [
              '（推荐）先控脂 ≤12% DM，蛋白保持中低水平',
              '优先高蛋白保肌，脂肪放宽至 ≤15% DM',
              '其他（自行填写）',
            ],
          },
          {
            question: '以下哪些肉源您本单不想使用？',
            options: ['鸡肉', '鸭肉', '牛肉'],
            allowMultiple: true,
          },
        ],
      });

      expect(normalized).not.toBeNull();
      expect(normalized?.title).toBe('定方案前先确认 2 个关键问题');
      expect(normalized?.questions).toHaveLength(2);
      expect(normalized?.questions[0]).toEqual({
        id: 'q1',
        question: '本次减脂和护肝冲突，您希望优先满足哪一侧？',
        options: [
          '（推荐）先控脂 ≤12% DM，蛋白保持中低水平',
          '优先高蛋白保肌，脂肪放宽至 ≤15% DM',
        ],
      });
      expect(normalized?.questions[1]).toEqual({
        id: 'q2',
        question: '以下哪些肉源您本单不想使用？',
        options: ['鸡肉', '鸭肉', '牛肉'],
        allowMultiple: true,
      });
      // Legacy top-level compatibility fields mirror question 1
      expect(normalized?.question).toBe(normalized?.questions[0].question);
      expect(normalized?.options).toEqual(normalized?.questions[0].options);
    });

    it('keeps backward compatibility with legacy single-question args', () => {
      const normalized = normalizeAskArgs({
        question: '是否沿用上一单低脂方案？',
        options: ['直接沿用', '重新制定'],
      });

      expect(normalized).toEqual({
        questions: [
          {
            id: 'q1',
            question: '是否沿用上一单低脂方案？',
            options: ['直接沿用', '重新制定'],
          },
        ],
        question: '是否沿用上一单低脂方案？',
        options: ['直接沿用', '重新制定'],
      });
    });

    it('returns null when no valid question is provided', () => {
      expect(normalizeAskArgs({})).toBeNull();
      expect(normalizeAskArgs({ questions: [] })).toBeNull();
      expect(normalizeAskArgs({ question: '   ' })).toBeNull();
    });
  });

  describe('formatAskMessage', () => {
    it('formats multi-question payload cleanly for history and model context', () => {
      const payload = normalizeAskArgs({
        title: '有 2 个关键问题需要确认',
        questions: [
          { question: '脂肪上限怎么定？', options: ['（推荐）≤12% DM', '≤15% DM'] },
          { question: '需要避开哪些蛋白？', options: ['鸡肉', '牛肉'], allowMultiple: true },
        ],
      })!;

      const text = formatAskMessage(payload);
      expect(text).toContain('有 2 个关键问题需要确认');
      expect(text).toContain('1. 脂肪上限怎么定？');
      expect(text).toContain('2. 需要避开哪些蛋白？（可多选）');
      expect(text).toContain('- （推荐）≤12% DM');
    });
  });

  describe('rationale pending-question detection and cleanup', () => {
    it('extracts substantive pending questions under 待确认 heading', () => {
      const rationale = [
        '核心判断：',
        '- 既往胰腺炎史，需要严格控脂。',
        '',
        '关键取舍：',
        '- 优先保障蛋白达标。',
        '',
        '待确认：',
        '1. 狗主人近期是否复查过血脂？',
        '2. 是否接受鱼油作为 Omega-3 来源？',
      ].join('\n');

      expect(extractRationalePendingQuestions(rationale)).toEqual([
        '狗主人近期是否复查过血脂？',
        '是否接受鱼油作为 Omega-3 来源？',
      ]);
    });

    it('treats empty placeholder 待确认：无 as zero pending questions and strips it on normalizePlan', () => {
      const rationale = [
        '核心判断：',
        '- 常规成犬维持需求。',
        '',
        '关键取舍：',
        '- 无特殊疾病限值。',
        '',
        '待确认：无',
      ].join('\n');

      expect(extractRationalePendingQuestions(rationale)).toEqual([]);
      const cleaned = stripEmptyPendingSectionFromRationale(rationale);
      expect(cleaned).not.toContain('待确认');
      expect(cleaned).toContain('核心判断');
      expect(cleaned).toContain('关键取舍');

      const plan = normalizePlan({
        summary: '成犬常规维持',
        rationale,
        constraints: [],
      });
      expect(plan.rationale).not.toContain('待确认');
    });
  });

  describe('session ask state helpers', () => {
    it('detects answered ask vs unanswered ask accurately', () => {
      const waitingMessages = [
        { role: 'USER', toolName: null },
        { role: 'TOOL', toolName: 'ask' },
      ];
      expect(hasUnansweredAskAfterLastUser(waitingMessages)).toBe(true);
      expect(hasAnsweredAskInSession(waitingMessages)).toBe(false);

      const answeredMessages = [
        { role: 'USER', toolName: null },
        { role: 'TOOL', toolName: 'ask' },
        { role: 'USER', toolName: null },
      ];
      expect(hasUnansweredAskAfterLastUser(answeredMessages)).toBe(false);
      expect(hasAnsweredAskInSession(answeredMessages)).toBe(true);
    });
  });

  describe('executeTool ask & confirmPlan guard', () => {
    it('passes normalized multi-step ask payload to onAsk callback', async () => {
      const onAsk = jest.fn();
      const outcome = await executeTool(
        'ask',
        {
          questions: [
            { question: '问题 A', options: ['（推荐）选项 1', '选项 2'] },
            { question: '问题 B', options: ['选项 X', '选项 Y'] },
          ],
        },
        {
          port: {} as any,
          catalog: {} as any,
          knowledge: {} as any,
          onAsk,
        },
      );

      expect(outcome.ok).toBe(true);
      expect(onAsk).toHaveBeenCalledTimes(1);
      expect(onAsk.mock.calls[0][0].questions).toHaveLength(2);
    });

    it('blocks confirmPlan when there is an unanswered ask after last USER message', async () => {
      const service = Object.create(RecipeAgentService.prototype) as any;
      service.designer = { getDraft: jest.fn().mockResolvedValue({}) };
      service.prisma = {
        recipeDesignAgentSession: {
          findFirst: jest.fn().mockResolvedValue({
            id: 's1',
            phase: 'PLAN',
            plan: { summary: 'x', constraints: [], nonNutrient: [] },
            selection: null,
          }),
          update: jest.fn().mockResolvedValue({}),
        },
        recipeDesignAgentMessage: {
          findMany: jest.fn().mockResolvedValue([
            { role: 'USER', toolName: null },
            { role: 'TOOL', toolName: 'ask' },
          ]),
        },
      };
      service.active = new Set<string>();
      service.pendingStageStart = new Map<string, any>();
      service.start = jest.fn();

      await expect(
        service.confirmPlan('draft-1', { userId: 'u1', role: 'ADMIN' }, 'APPROVE'),
      ).rejects.toThrow('还有待确认问题尚未回答');
    });
  });
});
