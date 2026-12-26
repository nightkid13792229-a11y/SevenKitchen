import {
  BadRequestException,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { PrismaService } from '../../infrastructure/prisma.service';
import { HealthTimelineService } from './health-timeline.service';
import { HealthAnalysisService } from './health-analysis.service';
import { AllergyReportService } from './allergy-report.service';
import { isCustomOrderPlaceholderMedicalRecord } from './health.service';
import {
  deriveKnowledgeTags,
  parseHealthTagOverrides,
} from '../recipe-designer/recipe-designer.service';
import {
  KNOWLEDGE_TAG_VOCABULARY,
} from '../../domain/recipe-designer/knowledge-base/tag-vocabulary';

/**
 * 活动量中文（与小程序顾客侧 `ACTIVITY_LEVEL_LABELS` 同一套说法）。
 *
 * 为什么不把这个映射丢给前端：员工端只读页不想为了五个词再复制一份；
 * 而且两边口径必须一致，放在后端只有一处可改。
 */
const ACTIVITY_LEVEL_LABELS: Record<string, string> = {
  RESTING: '休息',
  LOW: '低活动',
  NORMAL: '正常活动',
  HIGH: '高活动',
  WORKING: '工作犬',
};

/**
 * 营养师端 · 健康档案（2026-10-01，第八期）。
 *
 * ── 老板第 22–25 条 ────────────────────────────────────────
 *   22. 营养师需要独立页面看某只狗的完整健康分析；设计食谱时也能看到
 *   23. 顾客上传的报告原件，后台要能看到
 *   24. 营养师/管理员要能修改健康标签用来纠错
 *   25. 顾客改了健康信息，要实时告知正在为这只狗设计食谱的营养师
 *
 * ── 关于"实时告知"的落地方式（保守做法）────────────────────
 *   本项目没有长连接推送设施，为一个提醒去搭 WebSocket 不划算。
 *   这里改成**可查询的更新标记**：
 *     · lastHealthUpdatedAt = 该狗所有健康记录里最近的一次更新时间（实时算，不加字段）
 *     · 配上这只狗**进行中的定制单**，就能回答"谁该知道"
 *   设计器/工作台进来一查就知道"这只狗的健康信息在你上次看之后有更新"。
 *   效果是"打开就看到"，而不是"弹窗推给你"—— 够用，且不会漏。
 */

/** 定制单里算"正在进行"的状态 —— 只有这些才需要通知营养师 */
const ACTIVE_ORDER_STATUSES = ['PAID', 'IN_PROGRESS'];

/** 报告原件在健康档案里的归类 */
export interface StaffAttachmentItem {
  /** 来自哪条记录 */
  source: 'visit' | 'checkup' | 'allergy';
  recordId: string;
  recordDate: string;
  recordLabel: string;
  /** 顾客自己上传的报告图片地址 */
  url: string;
}

/**
 * 顾客上传的过敏检测报告（2026-11-16）。
 *
 * 为什么单独列出来而不是只塞进 attachments：
 * 员工看档案时关心的是"哪家医院、什么时候测的、结论写了什么"，
 * 一堆散图看不出这些。附件仍然进 attachments（点开看大图），
 * 报告本体在这里按报告分组展示。
 */
export interface StaffAllergyReportItem {
  id: string;
  testDate: string | null;
  testMethod: string;
  institution: string | null;
  summary: string | null;
  attachments: string[];
}

export interface StaffHealthOverview {
  dog: {
    id: string;
    name: string;
    breedName: string | null;
    gender: string;
    isNeutered: boolean;
    birthday: string;
    ageText: string;
    currentWeightKg: number;
    bcsScore: number;
    /** 每日餐数（2026-10-30）：算口粮要用，员工在档案页就该看到 */
    mealsPerDay: number | null;
    /** 活动量代码（RESTING / LOW / NORMAL / HIGH / WORKING） */
    activityLevel: string | null;
    /** 活动量中文（休息 / 低活动 / 正常活动 / 高活动 / 工作犬） */
    activityLevelLabel: string | null;
    preferredFoods: string;
    pickyFoods: string;
    /**
     * 员工在档案里手填的过敏食物（自由文本，2026-11-17）。
     *
     * 与顾客填的结构化 `allergyRecords` 是**两套并存**的数据，
     * 只展示其中一套都会漏（见 `utils/customRecipe.ts` 的同一口径）。
     * 代客下单抽屉要用它，否则会出现"记录里没有 = 不过敏"的反向误导。
     */
    allergyFoods: string;
    medicalHistory: string;
    internalDesignNote: string;
    internalDesignNoteUpdatedAt: string | null;
  };
  counts: Record<string, number>;
  allergies: { allergen: string; notes: string; date: string; certainty?: string }[];
  ongoingConditions: any[];
  recentVisits: any[];
  recentCheckups: any[];
  vaccines: any;
  weight: any;
  diet: { preferredFoods: string; pickyFoods: string };
  dietPreferences: { liked: string[]; disliked: string[] };
  /** 顾客上传的报告原件（老板第 23 条；2026-11-16 起含过敏报告） */
  attachments: StaffAttachmentItem[];
  /** 顾客上传的过敏检测报告（含报告本体信息与原件） */
  allergyReports: StaffAllergyReportItem[];
  /** 定制食谱订单问卷里填写的疾病名称（供营养师与 AI 读取，不污染日常病历流） */
  customOrderMedicalConditions?: string[];
  /** 系统从病历里派生的领域标签 */
  derivedTags: string[];
  /** 人工修正 */
  tagOverrides: { added: string[]; removed: string[] };
  /** 派生 − removed + added = 最终用于检索的标签 */
  effectiveTags: string[];
  /** 受控词表（后台加标签时只能从这里选） */
  vocabulary: string[];
  /** AI 健康分析（营养师视角：看得到未审核条目，也看得到"还没审"的标记） */
  analysis: any;
  /** 这只狗的健康信息最近一次更新时间（实时算） */
  lastHealthUpdatedAt: string;
  generatedAt: string;
}

@Injectable()
export class StaffDogHealthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly timelineService: HealthTimelineService,
    private readonly analysisService: HealthAnalysisService,
    /**
     * 过敏报告的附件存的是 **COS key**（私有目录），读取时必须重新签发。
     *
     * 复用 AllergyReportService 的签发逻辑而不是自己再写一份：
     * 里面还有"老报告按 sourceKey 从订单草稿恢复 key"的兼容，
     * 两处分叉就会出现"顾客能看、员工看不到"。
     * Optional 只为兼容单测直接 new（不传时退回原始值，不炸）。
     */
    @Optional()
    private readonly allergyReportService?: AllergyReportService,
  ) {}

  /**
   * 某只狗的完整健康档案（营养师视角）。
   *
   * 与顾客侧的区别：
   *   · 看得到全部记录（不限于"最近 5 条"）
   *   · **看得到报告原件**（顾客侧只有本人能看）
   *   · 看得到 AI 分析（含未审核条目），并明确标出哪些还没审
   *
   * ⚠️ `includeAnalysis: false` 是给「快速看一眼」的场景用的（2026-10-30）：
   * AI 分析要走大模型，**一次十几秒到几十秒**。员工在订单卡片上点「看狗狗」
   * 只是想确认品种/体重/过敏/病史，等 15 秒等不来就超时了
   * （线上表现：nginx 499，小程序一直转圈）。
   * 小程序那个只读页一律传 false；后台营养师页保持默认（带分析）。
   */
  async getHealthOverview(
    dogId: string,
    options: { includeAnalysis?: boolean } = {},
  ): Promise<StaffHealthOverview> {
    const includeAnalysis = options.includeAnalysis !== false;
    const dog = await this.prisma.dog.findUnique({
      where: { id: dogId },
      include: {
        medicalRecords: { orderBy: { visitDate: 'desc' } },
        checkupRecords: { orderBy: { checkupDate: 'desc' } },
        allergyRecords: { orderBy: { createdAt: 'desc' } },
        allergyReports: {
          orderBy: [{ testDate: 'desc' }, { createdAt: 'desc' }],
          // 只取展示需要的列：ocrText 最长 2 万字，整行取回来纯属浪费
          select: {
            id: true,
            testDate: true,
            testMethod: true,
            institution: true,
            summary: true,
            attachments: true,
            sourceKey: true,
            createdAt: true,
          },
        },
        vaccineRecords: { orderBy: { vaccinationDate: 'desc' } },
        weightRecords: { orderBy: { recordDate: 'desc' }, take: 30 },
        dietPreferences: { orderBy: { createdAt: 'asc' } },
      },
    });

    if (!dog) {
      throw new NotFoundException('爱犬不存在');
    }

    const breed = dog.breedId
      ? await this.prisma.dogBreed.findUnique({ where: { id: dog.breedId } })
      : null;

    // 复用顾客侧那套摘要（过敏/未结束的问题/最近就诊…）
    const summary = await this.timelineService.getVisitSummaryForStaff(dogId);

    // AI 分析：营养师视角，不受顾客侧开关限制
    let analysis: any = null;
    if (includeAnalysis) {
      try {
        analysis = await this.analysisService.analyzeForStaff(dogId);
      } catch (error: any) {
        // 分析失败不能连带把整个健康档案打不开 —— 记录本身才是关键
        analysis = { error: error?.message || '分析生成失败' };
      }
    }

    const attachments: StaffAttachmentItem[] = [];
    for (const record of dog.medicalRecords) {
      for (const url of record.attachments) {
        attachments.push({
          source: 'visit',
          recordId: record.id,
          recordDate: toDateText(record.visitDate),
          recordLabel: record.diagnosis || record.chiefComplaint || '就诊',
          url,
        });
      }
    }
    for (const record of dog.checkupRecords) {
      for (const url of record.attachments) {
        attachments.push({
          source: 'checkup',
          recordId: record.id,
          recordDate: toDateText(record.checkupDate),
          recordLabel: record.findings || record.checkupType || '检查',
          url,
        });
      }
    }

    /**
     * 过敏检测报告（2026-11-16）。
     *
     * 顾客在小程序传的这份报告是过敏红线的第一手证据 ——
     * 此前后台只能看到顾客手打的一行"过敏食物"，看不到报告原件。
     * `?? []` 是给老数据/单测 mock 兜底：缺字段不能让整个档案打不开。
     */
    const rawReports: any[] = (dog as any).allergyReports ?? [];
    const allergyReports: StaffAllergyReportItem[] = await Promise.all(
      rawReports.map(async (report: any) => {
        const urls: string[] = Array.isArray(report.attachments)
          ? report.attachments.map((item: unknown) => String(item || ''))
          : [];
        // 存的是 COS key / 老代理地址：直接塞进 <img> 一定是破图
        const signed = this.allergyReportService
          ? await this.allergyReportService.signStoredAttachments(
              urls,
              report.sourceKey,
            )
          : urls;
        return {
          id: report.id,
          testDate: report.testDate ? toDateText(report.testDate) : null,
          testMethod: report.testMethod ?? 'UNKNOWN',
          institution: report.institution ?? null,
          summary: report.summary ?? null,
          attachments: signed,
        };
      }),
    );

    for (const report of allergyReports) {
      for (const url of report.attachments) {
        attachments.push({
          source: 'allergy',
          recordId: report.id,
          recordDate: report.testDate ?? '',
          recordLabel: report.summary || report.institution || '过敏检测',
          url,
        });
      }
    }

    // 派生标签用与食谱设计**同一套**逻辑算出来，避免两处口径不一致：
    // 营养师在这里看到的标签，必须就是设计器实际会用的那一份。
    const derivedTags = deriveKnowledgeTags({
      lifeStageLabel: summary.dog.ageText || null,
      ageMonths: null,
      bcsScore: dog.bcsScore,
      currentWeightKg: dog.currentWeightKg,
      weightTrend: [],
      medicalHistory: dog.medicalHistory,
      checkups: dog.checkupRecords.map((item) => ({
        findings: item.findings,
        labValues: item.labValues,
        recommendations: item.recommendations,
      })),
      medicalRecords: dog.medicalRecords.map((item) => ({
        diagnosis: item.diagnosis,
        chiefComplaint: item.chiefComplaint,
        labValues: item.labValues,
      })),
    }).tags;
    const tagOverrides = parseHealthTagOverrides(dog.healthTagOverrides);
    const effectiveTags = applyOverrides(derivedTags, tagOverrides);

    // 营养师端也读取近期定制单问卷填写的疾病（不再造假病历，改为直读订单问卷 + 兼容历史占位条）
    const customOrders = (this.prisma as any).customRecipeOrder?.findMany
      ? await (this.prisma as any).customRecipeOrder.findMany({
          where: { dogId, status: { in: ['PAID', 'IN_PROGRESS', 'COMPLETED'] } },
          orderBy: { createdAt: 'desc' },
          take: 5,
          select: { medicalConditions: true },
        })
      : [];
    const customOrderMedicalConditions: string[] = Array.from(
      new Set([
        ...dog.medicalRecords
          .filter((r: any) => isCustomOrderPlaceholderMedicalRecord(r))
          .map((r: any) => String(r.diagnosis || '').trim())
          .filter(Boolean),
        ...customOrders.flatMap((o: any) =>
          Array.isArray(o.medicalConditions)
            ? o.medicalConditions.map((s: any) => String(s || '').trim()).filter(Boolean)
            : [],
        ),
      ]),
    );

    const visibleVisits = (summary.recentVisits || []).map((visit) => ({
      ...visit,
      chiefComplaint: isCustomOrderPlaceholderMedicalRecord(visit)
        ? '下单问卷提供'
        : visit.chiefComplaint,
    }));

    return {
      dog: {
        id: dog.id,
        name: dog.name,
        breedName: breed?.name ?? dog.customBreedName ?? null,
        gender: dog.gender === 'MALE' ? '公' : '母',
        isNeutered: dog.isNeutered,
        birthday: toDateText(dog.birthday),
        ageText: summary.dog.ageText,
        currentWeightKg: dog.currentWeightKg,
        bcsScore: dog.bcsScore,
        mealsPerDay: dog.mealsPerDay ?? null,
        activityLevel: dog.activityLevel ?? null,
        activityLevelLabel: ACTIVITY_LEVEL_LABELS[dog.activityLevel] ?? null,
        preferredFoods: dog.preferredFoods || '',
        pickyFoods: dog.pickyFoods || '',
        allergyFoods: dog.allergyFoods || '',
        medicalHistory: dog.medicalHistory || '',
        internalDesignNote: dog.internalDesignNote || '',
        internalDesignNoteUpdatedAt: dog.internalDesignNoteUpdatedAt
          ? dog.internalDesignNoteUpdatedAt.toISOString()
          : null,
      },
      counts: {
        visits: dog.medicalRecords.length,
        checkups: dog.checkupRecords.length,
        allergies: dog.allergyRecords.length,
        vaccines: dog.vaccineRecords.length,
        weights: dog.weightRecords.length,
        attachments: attachments.length,
      },
      allergies: summary.allergies,
      ongoingConditions: summary.ongoingConditions,
      recentVisits: visibleVisits,
      recentCheckups: summary.recentCheckups,
      customOrderMedicalConditions,
      vaccines: summary.vaccines,
      weight: summary.weight,
      diet: summary.diet,
      dietPreferences: {
        liked: dog.dietPreferences
          .filter((item) => item.kind === 'LIKED')
          .map((item) => item.foodName),
        disliked: dog.dietPreferences
          .filter((item) => item.kind === 'DISLIKED')
          .map((item) => item.foodName),
      },
      attachments,
      allergyReports,
      derivedTags,
      tagOverrides,
      effectiveTags,
      vocabulary: [...KNOWLEDGE_TAG_VOCABULARY].sort(),
      analysis,
      lastHealthUpdatedAt: await this.resolveLastHealthUpdatedAt(dogId),
      generatedAt: new Date().toISOString(),
    };
  }

  /**
   * 保存健康标签的人工修正（老板第 24 条）。
   *
   * 只接受受控词表里的标签 —— 后台手输一个系统不认识的标签，
   * 结果就是"改了但检索不到"，比不改更糟。
   */
  async setHealthTagOverrides(
    dogId: string,
    input: { added?: string[]; removed?: string[] },
  ) {
    const dog = await this.prisma.dog.findUnique({ where: { id: dogId } });
    if (!dog) {
      throw new NotFoundException('爱犬不存在');
    }

    const vocabulary = new Set(
      KNOWLEDGE_TAG_VOCABULARY.map((tag) => tag.toLowerCase()),
    );
    const normalize = (value: unknown, field: string): string[] => {
      if (value === undefined || value === null) return [];
      if (!Array.isArray(value)) {
        throw new BadRequestException(`${field} 必须是数组`);
      }
      const list = Array.from(
        new Set(
          value
            .map((item) => String(item ?? '').trim().toLowerCase())
            .filter(Boolean),
        ),
      );
      const unknown = list.filter((tag) => !vocabulary.has(tag));
      if (unknown.length > 0) {
        throw new BadRequestException(
          `这些标签不在受控词表里，改了也检索不到：${unknown.join('、')}`,
        );
      }
      return list.slice(0, 40);
    };

    const overrides = {
      added: normalize(input?.added, 'added'),
      removed: normalize(input?.removed, 'removed'),
    };

    // 同一个标签同时出现在 added 与 removed 里是自相矛盾的，直接拦掉
    const conflict = overrides.added.filter((tag) => overrides.removed.includes(tag));
    if (conflict.length > 0) {
      throw new BadRequestException(
        `同一个标签不能既加又删：${conflict.join('、')}`,
      );
    }

    await this.prisma.dog.update({
      where: { id: dogId },
      data: { healthTagOverrides: overrides as any },
    });

    return { dogId, overrides };
  }

  /**
   * 健康信息有更新的狗（老板第 25 条）。
   *
   * 回答两个问题：
   *   · 哪些狗的健康记录最近被改过
   *   · 其中哪些狗**有进行中的定制单** —— 那才是需要通知营养师的
   *
   * 排序按更新时间倒序，默认看最近 7 天。
   */
  async listHealthUpdates(options: { days?: number } = {}) {
    const days = Math.min(Math.max(Number(options.days) || 7, 1), 90);
    const since = new Date(Date.now() - days * 86400000);

    const [medical, checkups, allergies, vaccines, weights, dietChanges] =
      await Promise.all([
        this.prisma.medicalRecord.findMany({
          where: { updatedAt: { gte: since } },
          select: { dogId: true, updatedAt: true },
        }),
        this.prisma.checkupRecord.findMany({
          where: { updatedAt: { gte: since } },
          select: { dogId: true, updatedAt: true },
        }),
        this.prisma.allergyRecord.findMany({
          where: { updatedAt: { gte: since } },
          select: { dogId: true, updatedAt: true },
        }),
        this.prisma.vaccineRecord.findMany({
          where: { updatedAt: { gte: since } },
          select: { dogId: true, updatedAt: true },
        }),
        this.prisma.weightRecord.findMany({
          where: { createdAt: { gte: since } },
          select: { dogId: true, createdAt: true },
        }),
        this.prisma.dogDietPreferenceChange.findMany({
          where: { changedAt: { gte: since } },
          select: { dogId: true, changedAt: true },
        }),
      ]);

    const latest = new Map<string, Date>();
    const bump = (dogId: string, at: Date) => {
      const current = latest.get(dogId);
      if (!current || at.getTime() > current.getTime()) {
        latest.set(dogId, at);
      }
    };
    for (const item of medical) bump(item.dogId, item.updatedAt);
    for (const item of checkups) bump(item.dogId, item.updatedAt);
    for (const item of allergies) bump(item.dogId, item.updatedAt);
    for (const item of vaccines) bump(item.dogId, item.updatedAt);
    for (const item of weights) bump(item.dogId, item.createdAt);
    for (const item of dietChanges) bump(item.dogId, item.changedAt);

    const dogIds = [...latest.keys()];
    if (dogIds.length === 0) {
      return { days, total: 0, items: [] };
    }

    const [dogs, orders] = await Promise.all([
      this.prisma.dog.findMany({
        where: { id: { in: dogIds } },
        select: { id: true, name: true, ownerId: true },
      }),
      this.prisma.customRecipeOrder.findMany({
        where: {
          dogId: { in: dogIds },
          status: { in: ACTIVE_ORDER_STATUSES as any },
        },
        select: { id: true, dogId: true, orderId: true, status: true },
      }),
    ]);

    const dogNameById = new Map(dogs.map((dog) => [dog.id, dog.name]));
    const ordersByDog = new Map<string, typeof orders>();
    for (const order of orders) {
      const list = ordersByDog.get(order.dogId) || [];
      list.push(order);
      ordersByDog.set(order.dogId, list);
    }

    const items = [...latest.entries()]
      .map(([dogId, at]) => {
        const activeOrders = ordersByDog.get(dogId) || [];
        return {
          dogId,
          dogName: dogNameById.get(dogId) || '',
          updatedAt: at.toISOString(),
          /** 有进行中的定制单 → 这才是"正在为它设计食谱"、需要通知的 */
          activeOrderCount: activeOrders.length,
          activeOrders: activeOrders.map((order) => ({
            orderId: order.orderId,
            status: order.status,
          })),
        };
      })
      .sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : -1));

    return { days, total: items.length, items };
  }

  /** 一只狗所有健康记录里最近的一次更新时间（实时算，不加字段） */
  private async resolveLastHealthUpdatedAt(dogId: string): Promise<string> {
    const [medical, checkups, allergies, vaccines, weights, dietChanges] =
      await Promise.all([
        this.prisma.medicalRecord.findFirst({
          where: { dogId },
          orderBy: { updatedAt: 'desc' },
          select: { updatedAt: true },
        }),
        this.prisma.checkupRecord.findFirst({
          where: { dogId },
          orderBy: { updatedAt: 'desc' },
          select: { updatedAt: true },
        }),
        this.prisma.allergyRecord.findFirst({
          where: { dogId },
          orderBy: { updatedAt: 'desc' },
          select: { updatedAt: true },
        }),
        this.prisma.vaccineRecord.findFirst({
          where: { dogId },
          orderBy: { updatedAt: 'desc' },
          select: { updatedAt: true },
        }),
        this.prisma.weightRecord.findFirst({
          where: { dogId },
          orderBy: { createdAt: 'desc' },
          select: { createdAt: true },
        }),
        this.prisma.dogDietPreferenceChange.findFirst({
          where: { dogId },
          orderBy: { changedAt: 'desc' },
          select: { changedAt: true },
        }),
      ]);

    const times = [
      medical?.updatedAt,
      checkups?.updatedAt,
      allergies?.updatedAt,
      vaccines?.updatedAt,
      weights?.createdAt,
      dietChanges?.changedAt,
    ].filter(Boolean) as Date[];

    if (times.length === 0) {
      return '';
    }
    return new Date(Math.max(...times.map((time) => time.getTime()))).toISOString();
  }
}

/** 派生 − removed + added */
export function applyOverrides(
  derived: string[],
  overrides: { added: string[]; removed: string[] },
): string[] {
  const set = new Set(derived.map((tag) => tag.toLowerCase()));
  for (const tag of overrides.removed) set.delete(tag.toLowerCase());
  for (const tag of overrides.added) set.add(tag.toLowerCase());
  return [...set].sort();
}

function toDateText(value: Date): string {
  const year = value.getFullYear();
  const month = String(value.getMonth() + 1).padStart(2, '0');
  const day = String(value.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}
