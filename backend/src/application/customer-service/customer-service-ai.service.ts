import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../../infrastructure/prisma.service';
import { AgentProviderConfigService } from '../nutrition-governance/agent-provider-config.service';
import { callDeepSeekJson } from '../recipe-designer/deepseek-chat';
import { WecomSidebarService } from './wecom-sidebar.service';

export type AiKnowledgeCategory = 'TONE_STYLE' | 'FAQ' | 'POLICY_RULE';

export interface AiReplyDraftOption {
  styleLabel: string;
  content: string;
  reason: string;
}

export interface GenerateReplyDraftsResult {
  drafts: AiReplyDraftOption[];
  usedKnowledgeCount: number;
  contextHighlights: string[];
  modelUsed: string;
}

const VALID_CATEGORIES = new Set<AiKnowledgeCategory>([
  'TONE_STYLE',
  'FAQ',
  'POLICY_RULE',
]);

const LEARN_SYSTEM_PROMPT = `你是「Setar赛文的食堂」（宠物鲜食定制、营养补剂分装、狗狗健康管理品牌）的客服知识提炼专家。
你会收到一批真实同步的微信客服聊天记录（已脱敏）以及当前已有的知识条目标题。
请严格基于真实聊天内容提炼，不要编造聊天里没出现过的承诺或价格！
输出 JSON 格式：
{
  "items": [
    {
      "category": "TONE_STYLE | FAQ | POLICY_RULE",
      "title": "简短清晰的标题（如：称呼与结尾语气 / 鲜食怎么解冻加热 / 售后补发原则）",
      "content": "具体规则或老板的标准回复口径（80-220字，贴近真实表达）",
      "sourceSummary": "例如：从 3 段顾客咨询对话中提炼",
      "hitCount": 2
    }
  ]
}
分类说明：
- TONE_STYLE：总结老板真实的说话风格、称呼习惯、安抚方式、口头禅、回复长度。
- FAQ：顾客常问的具体问题 + 老板真实给出的标准回答口径。
- POLICY_RULE：老板明确表态过的服务边界、发货/排期说明、过敏与换粮注意事项、售后/退款红线。
要求：
1. 每类最多提炼 5 条最具代表性的高质量条目；如果聊天量较少，如实提炼能观察到的条目即可（至少提炼 1 条）。
2. 如果已有知识库里已有同义标题，尽量沿用相近标题以便更新覆盖，避免重复堆积。
3. 严禁泄露任何顾客隐私（手机号、地址、真实姓名）。`;

const DRAFT_SYSTEM_PROMPT = `你是「Setar赛文的食堂」的专属人工客服辅助助手，帮助老板在企业微信聊天中快速起草回复草稿。
老板会看到你的 3 条候选草稿并亲自选一条发送，所以你的话术必须像真人在微信里自然聊天一样。

输出严格 JSON：
{
  "drafts": [
    {
      "styleLabel": "稳妥直接版",
      "content": "直接发给顾客的微信回复正文",
      "reason": "一句话说明本条结合了哪些顾客/狗狗/订单信息"
    },
    {
      "styleLabel": "温暖细致版",
      "content": "更柔和贴心、体现专业宠粮营养关怀的回复正文",
      "reason": "一句话说明侧重点"
    },
    {
      "styleLabel": "顺手留存版",
      "content": "解决问题并自然顺带推进下一步（如确认收货/过渡反馈/加企微好友）的回复正文",
      "reason": "一句话说明侧重点"
    }
  ]
}

铁律：
1. 绝对不要说“作为AI”“您好，我是智能客服”之类的话，完全模拟「Setar赛文的食堂」真人店主口吻。
2. 如果学习库里有「TONE_STYLE（老板语气风格）」和「POLICY_RULE（红线）」，必须严格遵守。
3. 严禁编造订单号、发货时间、价格折扣或未出现的体检/过敏结论；资料里没有的事实，就用温和提问向顾客确认。
4. 涉及狗狗过敏原时必须格外谨慎，若档案里标明了过敏食材，主动提醒避开。
5. 每条回复简洁自然（通常 30-110 字），适合微信聊天阅读，不要写长篇大论或列表说明书。
6. 如果老板填写了「本次回复意图」，3 条草稿都必须准确表达老板的意图，只在语气和细致度上区分。`;

@Injectable()
export class CustomerServiceAiService {
  private readonly logger = new Logger(CustomerServiceAiService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly agentProviderConfig: AgentProviderConfigService,
    private readonly wecomSidebarService: WecomSidebarService,
  ) {}

  async listKnowledge(category?: string) {
    const normalizedCat = this.normalizeCategory(category);
    const [items, totalRealConversations, totalRealMessages] =
      await Promise.all([
        this.prisma.customerServiceAiKnowledge.findMany({
          where: normalizedCat ? { category: normalizedCat } : undefined,
          orderBy: [
            { enabled: 'desc' },
            { category: 'asc' },
            { hitCount: 'desc' },
            { updatedAt: 'desc' },
          ],
        }),
        this.prisma.customerServiceConversation.count({
          where: {
            NOT: {
              OR: [
                { externalConversationId: { startsWith: 'miniapp-context:' } },
                { externalConversationId: { startsWith: 'sidebar-bind:' } },
                { externalUserId: 'sys' },
              ],
            },
            messages: {
              some: {
                direction: { in: ['INBOUND', 'OUTBOUND'] },
              },
            },
          },
        }),
        this.prisma.customerServiceMessage.count({
          where: {
            direction: { in: ['INBOUND', 'OUTBOUND'] },
          },
        }),
      ]);

    const summary = {
      total: items.length,
      enabledCount: items.filter((i) => i.enabled).length,
      byCategory: {
        TONE_STYLE: items.filter((i) => i.category === 'TONE_STYLE').length,
        FAQ: items.filter((i) => i.category === 'FAQ').length,
        POLICY_RULE: items.filter((i) => i.category === 'POLICY_RULE').length,
      },
      totalRealConversations,
      totalRealMessages,
    };

    return { items, summary };
  }

  async createKnowledge(input: {
    category: string;
    title: string;
    content: string;
    enabled?: boolean;
  }) {
    const category = this.normalizeCategory(input.category);
    if (!category) {
      throw new Error('请选择有效的知识分类（语气风格 / 高频问答 / 服务红线）');
    }
    const title = input.title?.trim();
    const content = input.content?.trim();
    if (!title || !content) {
      throw new Error('标题和内容不能为空');
    }

    return this.prisma.customerServiceAiKnowledge.create({
      data: {
        category,
        title: title.slice(0, 200),
        content,
        sourceType: 'MANUAL',
        sourceSummary: '人工补充维护',
        hitCount: 1,
        enabled: input.enabled ?? true,
      },
    });
  }

  async updateKnowledge(
    id: string,
    input: {
      category?: string;
      title?: string;
      content?: string;
      enabled?: boolean;
    },
  ) {
    const existing = await this.prisma.customerServiceAiKnowledge.findUnique({
      where: { id },
    });
    if (!existing) {
      throw new Error('知识条目不存在');
    }

    const data: Record<string, unknown> = {};
    if (input.category !== undefined) {
      const cat = this.normalizeCategory(input.category);
      if (!cat) throw new Error('知识分类不正确');
      data.category = cat;
    }
    if (input.title !== undefined) {
      const t = input.title.trim();
      if (!t) throw new Error('标题不能为空');
      data.title = t.slice(0, 200);
    }
    if (input.content !== undefined) {
      const c = input.content.trim();
      if (!c) throw new Error('内容不能为空');
      data.content = c;
    }
    if (input.enabled !== undefined) {
      data.enabled = Boolean(input.enabled);
    }

    return this.prisma.customerServiceAiKnowledge.update({
      where: { id },
      data,
    });
  }

  async deleteKnowledge(id: string) {
    await this.prisma.customerServiceAiKnowledge.delete({ where: { id } });
    return { deleted: true };
  }

  async learnFromRealChats(options?: { limitConversations?: number }) {
    const limit = Math.min(
      Math.max(Number(options?.limitConversations || 50), 1),
      100,
    );

    const conversations = await this.prisma.customerServiceConversation.findMany(
      {
        where: {
          NOT: {
            OR: [
              { externalConversationId: { startsWith: 'miniapp-context:' } },
              { externalConversationId: { startsWith: 'sidebar-bind:' } },
              { externalUserId: 'sys' },
            ],
          },
          messages: {
            some: {
              direction: { in: ['INBOUND', 'OUTBOUND'] },
            },
          },
        },
        orderBy: [{ lastMessageAt: 'desc' }, { updatedAt: 'desc' }],
        take: limit,
        include: {
          messages: {
            where: {
              direction: { in: ['INBOUND', 'OUTBOUND'] },
            },
            orderBy: { createdAt: 'asc' },
            take: 25,
          },
        },
      },
    );

    const validConvs = conversations.filter((c) => c.messages.length > 0);
    if (validConvs.length === 0) {
      throw new Error(
        '目前还没有同步到真实微信客服聊天记录，请先通过微信客服接待顾客后再来一键学习。',
      );
    }

    const totalMessages = validConvs.reduce(
      (sum, c) => sum + c.messages.length,
      0,
    );

    const existingItems = await this.prisma.customerServiceAiKnowledge.findMany(
      {
        orderBy: { updatedAt: 'desc' },
        take: 80,
      },
    );

    const runtime =
      await this.agentProviderConfig.getEnabledDeepSeekRuntimeConfig({
        fallbackToDefault: true,
        fallbackToAnyPurpose: true,
      });

    const transcripts = validConvs.map((conv, idx) => ({
      conversationIndex: idx + 1,
      sourceType: conv.sourceType,
      messages: conv.messages
        .map((m) => ({
          role: m.direction === 'INBOUND' ? '顾客' : '店主',
          text: this.maskPrivacy(m.content || ''),
        }))
        .filter((m) => m.text.length > 0),
    }));

    const parsed = await callDeepSeekJson({
      baseUrl: runtime.baseUrl,
      model: runtime.model,
      apiKey: runtime.apiKey,
      requestTimeoutMs: Math.min(runtime.requestTimeoutMs || 60000, 90000),
      systemPrompt: LEARN_SYSTEM_PROMPT,
      userPayload: {
        analyzedConversationCount: validConvs.length,
        analyzedMessageCount: totalMessages,
        existingKnowledgeTitles: existingItems.map((item) => ({
          category: item.category,
          title: item.title,
        })),
        transcripts,
      },
      temperature: 0.25,
      maxTokens: 4096,
      extraBody: { thinking: { type: 'disabled' } },
    });

    const rawItems = Array.isArray(parsed?.items) ? parsed.items : [];
    const existingByKey = new Map(
      existingItems.map((item) => [
        this.knowledgeDedupeKey(item.category, item.title),
        item,
      ]),
    );

    let createdCount = 0;
    let updatedCount = 0;
    const savedItems: any[] = [];

    for (const raw of rawItems) {
      const rec = raw as Record<string, unknown>;
      const category = this.normalizeCategory(String(rec.category || ''));
      const title = String(rec.title || '').trim().slice(0, 200);
      const content = String(rec.content || '').trim();
      if (!category || !title || !content) continue;

      const sourceSummary =
        String(rec.sourceSummary || '').trim().slice(0, 300) ||
        `从最近 ${validConvs.length} 段真实对话中提炼`;
      const hitCount = Math.max(1, Math.min(999, Number(rec.hitCount || 1)));
      const key = this.knowledgeDedupeKey(category, title);
      const matched = existingByKey.get(key);

      if (matched) {
        // 不覆盖人工手写的条目内容，仅递增频次；AI 学到的条目直接刷新
        const updated = await this.prisma.customerServiceAiKnowledge.update({
          where: { id: matched.id },
          data:
            matched.sourceType === 'MANUAL'
              ? { hitCount: Math.max(matched.hitCount, hitCount) }
              : {
                  content,
                  sourceSummary,
                  hitCount: Math.max(matched.hitCount, hitCount),
                },
        });
        updatedCount += 1;
        savedItems.push(updated);
      } else {
        const created = await this.prisma.customerServiceAiKnowledge.create({
          data: {
            category,
            title,
            content,
            sourceType: 'AI_LEARNED',
            sourceSummary,
            hitCount,
            enabled: true,
          },
        });
        existingByKey.set(key, created);
        createdCount += 1;
        savedItems.push(created);
      }
    }

    return {
      analyzedConversations: validConvs.length,
      analyzedMessages: totalMessages,
      createdCount,
      updatedCount,
      items: savedItems,
      tip:
        validConvs.length < 15
          ? `本次已从 ${validConvs.length} 段真实对话（${totalMessages} 条消息）完成学习；等积累到 20 段以上对话后再点一次学习，AI 会越来越贴近您的表达习惯。`
          : `已从 ${validConvs.length} 段真实对话（${totalMessages} 条消息）提炼更新了 AI 客服学习库。`,
    };
  }

  async generateReplyDrafts(input: {
    externalUserId?: string;
    customerId?: string;
    entry?: string;
    staffIntent?: string;
    customerQuestion?: string;
  }): Promise<GenerateReplyDraftsResult> {
    const [profile, knowledgeItems, runtime] = await Promise.all([
      this.wecomSidebarService.getCustomerProfile({
        externalUserId: input.externalUserId,
        customerId: input.customerId,
        entry: input.entry,
      }),
      this.prisma.customerServiceAiKnowledge.findMany({
        where: { enabled: true },
        orderBy: [{ hitCount: 'desc' }, { updatedAt: 'desc' }],
        take: 40,
      }),
      this.agentProviderConfig.getEnabledDeepSeekRuntimeConfig({
        fallbackToDefault: true,
        fallbackToAnyPurpose: true,
      }),
    ]);

    const contextHighlights: string[] = [];
    if (profile.customer) {
      contextHighlights.push(`顾客：${profile.customer.nickname}`);
    }
    if (profile.dogs.length > 0) {
      const dogDesc = profile.dogs
        .map((d) => {
          const allergies = [
            ...d.allergyRecords.map((a) => a.allergen),
            ...(d.allergyFoods ? [d.allergyFoods] : []),
          ].filter(Boolean);
          return allergies.length > 0
            ? `${d.name}(${d.breedName}，过敏:${allergies.join('/')})`
            : `${d.name}(${d.breedName})`;
        })
        .join('、');
      contextHighlights.push(`狗狗：${dogDesc}`);
    }
    if (profile.orders.length > 0) {
      const latest = profile.orders[0];
      contextHighlights.push(
        `最近订单：${latest.categoryLabel}·${latest.statusLabel}（${latest.summary}）`,
      );
    }
    if (profile.recentMessages.length > 0) {
      contextHighlights.push(`参考了最近 ${profile.recentMessages.length} 条聊天`);
    }
    if (knowledgeItems.length > 0) {
      contextHighlights.push(`引用 ${knowledgeItems.length} 条学习库规则`);
    }

    const payload = {
      staffIntent: input.staffIntent?.trim() || null,
      customerLatestQuestionOverride: input.customerQuestion?.trim() || null,
      kfWindow: profile.kfWindow
        ? {
            isWecomKf: profile.kfWindow.isWecomKf,
            expired: profile.kfWindow.expired,
            remainingMinutes: profile.kfWindow.remainingMinutes,
            remainingReplies: profile.kfWindow.remainingReplies,
          }
        : null,
      customer: profile.customer
        ? {
            nickname: profile.customer.nickname,
            requiresSousVide: profile.customer.requiresSousVide,
            paidOrderCount: profile.stats?.paidOrderCount ?? 0,
            totalSpentYuan: profile.stats?.totalSpentYuan ?? 0,
          }
        : null,
      dogs: profile.dogs.map((d) => ({
        name: d.name,
        breedName: d.breedName,
        ageText: d.ageText,
        currentWeightKg: d.currentWeightKg,
        bcsScore: d.bcsScore,
        allergyFoods: d.allergyFoods,
        pickyFoods: d.pickyFoods,
        allergyRecords: d.allergyRecords.map((a) => a.allergen),
        activeWeightPlan: d.activeWeightPlan,
        medicalHistory: d.medicalHistory,
        internalDesignNote: d.internalDesignNote,
      })),
      recentOrders: profile.orders.slice(0, 5).map((o) => ({
        orderNo: o.orderNo,
        categoryLabel: o.categoryLabel,
        statusLabel: o.statusLabel,
        summary: o.summary,
        scheduleDate: o.scheduleDate,
        trackingNumber: o.trackingNumber,
      })),
      recentBrowsing: profile.browsingHistory.slice(0, 6).map((b) => b.label),
      recentChatMessages: profile.recentMessages.map((m) => ({
        role: m.direction === 'INBOUND' ? '顾客' : '店主',
        content: this.maskPrivacy(m.content || ''),
      })),
      learnedKnowledge: {
        toneStyle: knowledgeItems
          .filter((k) => k.category === 'TONE_STYLE')
          .map((k) => `${k.title}：${k.content}`),
        policyRules: knowledgeItems
          .filter((k) => k.category === 'POLICY_RULE')
          .map((k) => `${k.title}：${k.content}`),
        faqs: knowledgeItems
          .filter((k) => k.category === 'FAQ')
          .map((k) => `${k.title}：${k.content}`),
      },
    };

    const parsed = await callDeepSeekJson({
      baseUrl: runtime.baseUrl,
      model: runtime.model,
      apiKey: runtime.apiKey,
      requestTimeoutMs: Math.min(runtime.requestTimeoutMs || 45000, 60000),
      systemPrompt: DRAFT_SYSTEM_PROMPT,
      userPayload: payload,
      temperature: 0.45,
      maxTokens: 2048,
      extraBody: { thinking: { type: 'disabled' } },
    });

    const rawDrafts = Array.isArray(parsed?.drafts) ? parsed.drafts : [];
    const drafts: AiReplyDraftOption[] = rawDrafts
      .map((item: any, idx: number) => ({
        styleLabel: String(item?.styleLabel || `建议 ${idx + 1}`).trim(),
        content: String(item?.content || '').trim(),
        reason: String(item?.reason || '').trim(),
      }))
      .filter((d) => d.content.length > 0)
      .slice(0, 3);

    if (drafts.length === 0) {
      this.logger.warn('[CustomerServiceAI] Model returned empty drafts');
      throw new Error('AI 暂时未能生成回复建议，请稍后重试');
    }

    return {
      drafts,
      usedKnowledgeCount: knowledgeItems.length,
      contextHighlights,
      modelUsed: runtime.model,
    };
  }

  private normalizeCategory(value?: string | null): AiKnowledgeCategory | null {
    const upper = String(value || '')
      .trim()
      .toUpperCase() as AiKnowledgeCategory;
    return VALID_CATEGORIES.has(upper) ? upper : null;
  }

  private knowledgeDedupeKey(category: string, title: string): string {
    return `${category}:${title.replace(/\s+/g, '').toLowerCase()}`;
  }

  private maskPrivacy(text: string): string {
    return text
      .replace(/(?<!\d)(1[3-9]\d)\d{4}(\d{4})(?!\d)/g, '$1****$2')
      .trim();
  }
}
