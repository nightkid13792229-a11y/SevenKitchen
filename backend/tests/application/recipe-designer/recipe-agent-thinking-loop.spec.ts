import { RecipeAgentService } from '../../../src/application/recipe-designer/agent/recipe-agent.service';
import * as deepseekToolsChat from '../../../src/application/recipe-designer/deepseek-tools-chat';

function createAgentService() {
  const service = Object.create(RecipeAgentService.prototype) as any;
  service.logger = { warn: jest.fn(), log: jest.fn(), error: jest.fn() };
  service.active = new Set<string>();
  service.stopped = new Set<string>();
  service.pendingStageStart = new Map();
  service.accessFor = jest.fn().mockReturnValue({ role: 'ADMIN', userId: 'u1' });
  service.resolveConfig = jest.fn().mockResolvedValue({
    baseUrl: 'https://example.com',
    model: 'deepseek-v4-pro',
    apiKey: 'test-key',
    requestTimeoutMs: 180000,
  });
  service.designer = {
    getDraft: jest.fn().mockResolvedValue({
      id: 'draft-1',
      name: '咖喱低脂餐',
      contentRevision: 1,
      items: [],
      series: { designMode: 'CUSTOM' },
    }),
    getDraftAllergenWarnings: jest.fn().mockResolvedValue([]),
  };
  service.prisma = {
    recipeDesignAgentSession: {
      findUnique: jest.fn().mockResolvedValue({
        id: 'sess-1',
        designRecipeId: 'draft-1',
        status: 'RUNNING',
      }),
      update: jest.fn().mockResolvedValue({}),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
    },
    recipeDesignAgentMessage: {
      count: jest.fn().mockResolvedValue(0),
      create: jest.fn().mockResolvedValue({}),
    },
  };
  service.buildMessages = jest.fn().mockResolvedValue([
    { role: 'system', content: 'system prompt' },
    { role: 'user', content: '开始设计' },
  ]);
  service.appendMessage = jest.fn().mockResolvedValue(undefined);
  service.recordUsage = jest.fn().mockResolvedValue(undefined);
  service.fail = jest.fn().mockResolvedValue(undefined);
  return service;
}

describe('RecipeAgentService 思考模式多轮回传与降级诊断', () => {
  const origThinking = process.env.RECIPE_AGENT_THINKING;

  beforeEach(() => {
    process.env.RECIPE_AGENT_THINKING = 'stage';
  });

  afterEach(() => {
    jest.restoreAllMocks();
    if (origThinking === undefined) {
      delete process.env.RECIPE_AGENT_THINKING;
    } else {
      process.env.RECIPE_AGENT_THINKING = origThinking;
    }
  });

  it('强制关思考轮与开启思考轮交替时，每条 assistant tool_calls 都带 string reasoning_content', async () => {
    const service = createAgentService();
    const observedRounds: Array<{
      thinking?: string;
      assistantReasoningTypes: string[];
    }> = [];

    service.runTool = jest.fn().mockImplementation(async (_port, _catalog, _kb, call) => {
      if (call.function.name === 'assess') {
        return {
          outcome: { ok: true, data: { overallStatus: 'NON_COMPLIANT', gaps: [{ key: 'calcium', status: 'DEFICIENT' }] } },
          images: [],
          contextImages: [],
        };
      }
      return { outcome: { ok: true, data: {} }, images: [], contextImages: [] };
    });

    const spy = jest.spyOn(deepseekToolsChat, 'callDeepSeekTools').mockImplementation(async (opts) => {
      observedRounds.push({
        thinking: opts.thinking,
        assistantReasoningTypes: opts.messages
          .filter((m) => m.role === 'assistant' && m.tool_calls?.length)
          .map((m) => typeof m.reasoning_content),
      });
      const round = observedRounds.length;
      if (round === 1) {
        return {
          content: null,
          reasoningContent: null,
          toolCalls: [{ id: 'c1', type: 'function', function: { name: 'read_design_context', arguments: '{}' } }],
          usage: { promptTokens: 10, completionTokens: 5 },
        };
      }
      if (round === 2) {
        return {
          content: null,
          reasoningContent: '第2轮思考链',
          toolCalls: Array.from({ length: 20 }, (_, i) => ({
            id: `e-${i}`,
            type: 'function' as const,
            function: { name: 'edit_recipe', arguments: '{}' },
          })),
          usage: { promptTokens: 20, completionTokens: 10 },
        };
      }
      if (round === 3) {
        // forcedTool = 'assess', thinking = 'disabled'
        return {
          content: null,
          reasoningContent: null,
          toolCalls: [{ id: 'c3', type: 'function', function: { name: 'assess', arguments: '{}' } }],
          usage: { promptTokens: 30, completionTokens: 10 },
        };
      }
      return {
        content: '完成本轮',
        reasoningContent: '第4轮思考链',
        toolCalls: [],
        usage: { promptTokens: 40, completionTokens: 10 },
      };
    });

    await service.run('sess-1', 'draft-1', { userId: 'u1', role: 'ADMIN' }, '设计', 'ORDER', 'DESIGN', 'SUPPLEMENT');

    expect(spy).toHaveBeenCalledTimes(4);
    expect(observedRounds[0].thinking).toBe('disabled');
    expect(observedRounds[1].thinking).toBe('enabled');
    expect(observedRounds[1].assistantReasoningTypes).toEqual(['string']);
    expect(observedRounds[2].thinking).toBe('disabled');
    expect(observedRounds[3].thinking).toBe('enabled');
    expect(observedRounds[3].assistantReasoningTypes).toEqual(['string', 'string', 'string']);
  });

  it('单次偶发思考 400 降级会记录可见 TOOL 诊断但不永久锁死；连续两次或明确不支持才永久降级', async () => {
    const service = createAgentService();
    const observedThinking: Array<string | undefined> = [];

    service.runTool = jest.fn().mockImplementation(async (_port, _catalog, _kb, call) => {
      if (call.function.name === 'assess') {
        return {
          outcome: { ok: true, data: { overallStatus: 'NON_COMPLIANT', gaps: [{ key: 'zinc', status: 'DEFICIENT' }] } },
          images: [],
          contextImages: [],
        };
      }
      return { outcome: { ok: true, data: {} }, images: [], contextImages: [] };
    });

    jest.spyOn(deepseekToolsChat, 'callDeepSeekTools').mockImplementation(async (opts) => {
      observedThinking.push(opts.thinking);
      const round = observedThinking.length;
      if (round === 1) {
        return {
          content: null,
          reasoningContent: null,
          toolCalls: [{ id: 'c1', type: 'function', function: { name: 'read_design_context', arguments: '{}' } }],
          usage: null,
        };
      }
      if (round === 2) {
        // 第 1 次偶发 400（非 unsupported）
        return {
          content: null,
          reasoningContent: null,
          thinkingFallback: true,
          thinkingFallbackReason: 'The reasoning_content in the thinking mode must be passed back to the API',
          toolCalls: [{ id: 'c2', type: 'function', function: { name: 'assess', arguments: '{}' } }],
          usage: null,
        };
      }
      if (round === 3) {
        // 应该仍然尝试开启 thinking，这里模拟第 2 次也 400 才触发锁死
        return {
          content: null,
          reasoningContent: null,
          thinkingFallback: true,
          thinkingFallbackReason: 'transient provider 400',
          toolCalls: [{ id: 'c3', type: 'function', function: { name: 'assess', arguments: '{}' } }],
          usage: null,
        };
      }
      return {
        content: '结束',
        reasoningContent: null,
        toolCalls: [],
        usage: null,
      };
    });

    await service.run('sess-1', 'draft-1', { userId: 'u1', role: 'ADMIN' }, '设计', 'ORDER', 'DESIGN', 'SUPPLEMENT');

    // 第2轮 enabled (400降级#1) -> 第3轮未锁死仍是 enabled (400降级#2) -> 第4轮已被锁死为 disabled
    expect(observedThinking).toEqual(['disabled', 'enabled', 'enabled', 'disabled']);
    expect(service.logger.warn).toHaveBeenCalledTimes(2);
    expect(service.appendMessage).toHaveBeenCalledWith(
      'sess-1',
      'TOOL',
      expect.stringContaining('思考模式'),
      expect.objectContaining({
        toolName: 'thinking_fallback',
      }),
    );
  });

  it('供应商明确返回 thinking unsupported 时立即永久关闭本次思考模式', async () => {
    const service = createAgentService();
    const observedThinking: Array<string | undefined> = [];

    service.runTool = jest.fn().mockImplementation(async (_port, _catalog, _kb, call) => {
      if (call.function.name === 'assess') {
        return {
          outcome: { ok: true, data: { overallStatus: 'NON_COMPLIANT', gaps: [{ key: 'zinc', status: 'DEFICIENT' }] } },
          images: [],
          contextImages: [],
        };
      }
      return { outcome: { ok: true, data: {} }, images: [], contextImages: [] };
    });

    jest.spyOn(deepseekToolsChat, 'callDeepSeekTools').mockImplementation(async (opts) => {
      observedThinking.push(opts.thinking);
      const round = observedThinking.length;
      if (round === 1) {
        return {
          content: null,
          reasoningContent: null,
          toolCalls: [{ id: 'c1', type: 'function', function: { name: 'read_design_context', arguments: '{}' } }],
          usage: null,
        };
      }
      if (round === 2) {
        return {
          content: null,
          reasoningContent: null,
          thinkingFallback: true,
          thinkingFallbackReason: 'thinking is not supported on this endpoint',
          toolCalls: [{ id: 'c2', type: 'function', function: { name: 'assess', arguments: '{}' } }],
          usage: null,
        };
      }
      return {
        content: '结束',
        reasoningContent: null,
        toolCalls: [],
        usage: null,
      };
    });

    await service.run('sess-1', 'draft-1', { userId: 'u1', role: 'ADMIN' }, '设计', 'ORDER', 'DESIGN', 'SUPPLEMENT');

    expect(observedThinking).toEqual(['disabled', 'enabled', 'disabled']);
    expect(service.appendMessage).toHaveBeenCalledWith(
      'sess-1',
      'TOOL',
      expect.stringContaining('thinking is not supported'),
      expect.objectContaining({
        toolName: 'thinking_fallback',
      }),
    );
  });
});
