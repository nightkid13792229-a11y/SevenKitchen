import { CustomerServiceAiService } from '../../../src/application/customer-service/customer-service-ai.service';
import * as deepseekChat from '../../../src/application/recipe-designer/deepseek-chat';

describe('CustomerServiceAiService', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  const buildMocks = () => {
    const prisma: any = {
      customerServiceAiKnowledge: {
        findMany: jest.fn().mockResolvedValue([]),
        findUnique: jest.fn().mockResolvedValue(null),
        create: jest.fn().mockImplementation(({ data }) =>
          Promise.resolve({ id: 'k-new', ...data }),
        ),
        update: jest.fn().mockImplementation(({ where, data }) =>
          Promise.resolve({ id: where.id, ...data }),
        ),
        delete: jest.fn().mockResolvedValue({}),
      },
      customerServiceConversation: {
        findMany: jest.fn().mockResolvedValue([]),
        count: jest.fn().mockResolvedValue(2),
      },
      customerServiceMessage: {
        count: jest.fn().mockResolvedValue(6),
      },
    };

    const agentProviderConfig: any = {
      getEnabledDeepSeekRuntimeConfig: jest.fn().mockResolvedValue({
        provider: 'deepseek',
        baseUrl: 'https://api.deepseek.com',
        model: 'deepseek-v4-flash',
        reviewModel: 'deepseek-v4-pro',
        apiKey: 'sk-test',
        maxConcurrency: 1,
        requestTimeoutMs: 30000,
        retryCount: 1,
      }),
    };

    const wecomSidebarService: any = {
      getCustomerProfile: jest.fn().mockResolvedValue({
        matched: true,
        matchedBy: 'BOUND',
        wechatProfile: { externalUserId: 'wm-1', nickname: '小豆包', avatar: null, unionid: null, entry: 'single_kf_tools' },
        kfWindow: {
          isWecomKf: true,
          expired: false,
          remainingMinutes: 2700,
          remainingReplies: 4,
          repliedCountSinceLastInbound: 1,
          lastInboundAt: new Date().toISOString(),
          expiresAt: new Date(Date.now() + 45 * 3600 * 1000).toISOString(),
          inviteFriendText: '欢迎加好友',
        },
        customer: {
          id: 'cust-1',
          nickname: '豆包家长',
          phone: '15910686679',
          requiresSousVide: false,
        },
        stats: { paidOrderCount: 4, totalSpentYuan: 680, dogCount: 1 },
        dogs: [
          {
            id: 'dog-1',
            name: '豆包',
            breedName: '比熊',
            ageText: '2岁',
            currentWeightKg: 5.2,
            bcsScore: 5,
            allergyFoods: '鸡肉',
            pickyFoods: null,
            allergyRecords: [{ id: 'a1', allergen: '鸡肉', certainty: 'CONFIRMED', notes: null }],
            activeWeightPlan: null,
            medicalHistory: null,
            internalDesignNote: '偏爱鸭肉',
          },
        ],
        orders: [
          {
            orderNo: 'SP2026122001',
            categoryLabel: '补剂分装',
            statusLabel: '已发货',
            summary: '补剂分装 30天',
            scheduleDate: '2026-12-21',
            trackingNumber: 'SF888888',
          },
        ],
        browsingHistory: [{ label: '查看了食谱详情「低脂鸭肉鲜食」' }],
        recentMessages: [
          { id: 'm1', direction: 'INBOUND', content: '请问这单快递到哪了呀，还有鸡肉过敏能吃鸭肉吗？', createdAt: new Date().toISOString() },
        ],
      }),
    };

    const service = new CustomerServiceAiService(
      prisma,
      agentProviderConfig,
      wecomSidebarService,
    );
    return { prisma, agentProviderConfig, wecomSidebarService, service };
  };

  it('learns tone, FAQ, and policy rules from real synced conversations and deduplicates', async () => {
    const { prisma, service } = buildMocks();
    prisma.customerServiceConversation.findMany.mockResolvedValue([
      {
        id: 'conv-1',
        sourceType: 'ORDER',
        messages: [
          { direction: 'OUTBOUND', content: '您好呀～建议提前一晚放冷藏解冻，隔水温热到微温就可以给宝贝吃啦' },
          { direction: 'INBOUND', content: '我手机号138-1234-5678，身份证510104199001011234，鲜食怎么解冻？' },
        ],
      },
    ]);

    const spy = jest.spyOn(deepseekChat, 'callDeepSeekJson').mockResolvedValue({
      items: [
        {
          category: 'TONE_STYLE',
          title: '温和亲切称呼',
          content: '常用“您好呀～”“宝贝”等温柔口吻，简洁自然。',
          sourceSummary: '从 1 段对话提炼',
          hitCount: 'not-a-number',
        },
        {
          category: 'FAQ',
          title: '鲜食解冻与加热方式',
          content: '提前一晚放冰箱冷藏解冻，喂食前隔水温热到微温即可。',
          sourceSummary: '从 1 段对话提炼',
          hitCount: 1,
        },
      ],
    });

    const result = await service.learnFromRealChats();
    expect(result.analyzedConversations).toBe(1);
    expect(result.createdCount).toBe(2);
    expect(prisma.customerServiceAiKnowledge.create).toHaveBeenCalledTimes(2);
    // 新学条目默认待审核（enabled: false）且非数字 hitCount 安全降级为 1
    expect(prisma.customerServiceAiKnowledge.create).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        data: expect.objectContaining({
          enabled: false,
          hitCount: 1,
        }),
      }),
    );
    // 确认带横杠的手机号与 18 位身份证均已脱敏
    const callArg = spy.mock.calls[0][0];
    const serialized = JSON.stringify(callArg.userPayload);
    expect(serialized).toContain('138****5678');
    expect(serialized).not.toContain('138-1234-5678');
    expect(serialized).not.toContain('510104199001011234');
  });

  it('generates reply drafts without leaking internalDesignNote and preserves full category counts on filter', async () => {
    const { prisma, service } = buildMocks();
    prisma.customerServiceAiKnowledge.findMany.mockResolvedValue([
      {
        id: 'k-1',
        category: 'TONE_STYLE',
        title: '温柔语气',
        content: '称呼狗狗为宝贝，句子简短。',
        enabled: true,
      },
      {
        id: 'k-2',
        category: 'FAQ',
        title: '解冻方法',
        content: '冷藏解冻',
        enabled: true,
      },
    ]);

    const spy = jest.spyOn(deepseekChat, 'callDeepSeekJson').mockResolvedValue({
      drafts: [
        {
          styleLabel: '稳妥直接版',
          content: '您好呀～您的补剂订单已发货（顺丰 SF888888），豆包对鸡肉过敏，鸭肉配方是不含鸡肉的，可以放心选哦。',
          reason: '结合了豆包鸡肉过敏档案与最新补剂顺丰单号',
        },
        {
          styleLabel: '温暖细致版',
          content: '豆包妈妈您好呀，刚刚帮您查了单号 SF888888 已经在路上了～豆包鸡肉过敏的话，低脂鸭肉那款很适合它，我们也会重点避开鸡肉的。',
          reason: '更温和贴心，同时呼应近期浏览的低脂鸭肉鲜食',
        },
      ],
    });

    const res = await service.generateReplyDrafts({
      externalUserId: 'wm-1',
      entry: 'single_kf_tools',
      staffIntent: '告知已发顺丰且鸭肉不含鸡肉',
    });

    expect(res.drafts).toHaveLength(2);
    expect(res.usedKnowledgeCount).toBe(2);
    expect(res.contextHighlights.some((h) => h.includes('鸡肉'))).toBe(true);
    // 确认员工内部备忘 internalDesignNote 绝对未发给大模型
    expect(JSON.stringify(spy.mock.calls[0][0].userPayload)).not.toContain('偏爱鸭肉');

    // 验证按分类筛选时，其他分类的汇总数不会被归零
    const listed = await service.listKnowledge('FAQ');
    expect(listed.items).toHaveLength(1);
    expect(listed.summary.total).toBe(2);
    expect(listed.summary.byCategory.TONE_STYLE).toBe(1);
    expect(listed.summary.byCategory.FAQ).toBe(1);

    // 验证人工编辑 AI 条目内容后升级为 MANUAL，防下次批量学习覆盖
    prisma.customerServiceAiKnowledge.findUnique.mockResolvedValue({
      id: 'k-2',
      category: 'FAQ',
      title: '解冻方法',
      content: '冷藏解冻',
      sourceType: 'AI_LEARNED',
      enabled: true,
    });
    await service.updateKnowledge('k-2', { content: '建议冷藏解冻 8 小时' });
    expect(prisma.customerServiceAiKnowledge.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          sourceType: 'MANUAL',
        }),
      }),
    );
  });
});
