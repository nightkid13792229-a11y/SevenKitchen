import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../infrastructure/prisma.service';
import {
  summarizeStructuredLabItems,
  type LabSummaryResult,
  type StructuredLabItem,
} from '../../domain/health/structured-lab';
import { isCustomOrderPlaceholderMedicalRecord } from './health.service';
import {
  isMedicalRecordCurrentlyActive,
  resolveEffectiveMedicalStatusLabel,
  toBeijingDateText,
  toCalendarDateText,
} from '../../domain/health/medical-activity';
import {
  VACCINE_COMPONENT_LABELS,
  classifyRecordKinds,
  normalizeVaccineComponent,
  type VaccineComponent,
} from '../../domain/health/vaccine/products';

/**
 * 健康时间线与就诊前摘要（2026-10-01，第二期）。
 *
 * 背景（老板需求 7、8）：
 *   · 五类记录原先各在各的板块里，**没有一个"一眼看全"的视图** ——
 *     带狗看病前想回顾"这只狗过去发生过什么"，只能一个板块一个板块翻。
 *   · 老板明确：时间线**放在健康管理页内**，不新开板块标签。
 *
 * 这一版把六类数据一次取回并归一成同一种"事件"，
 * 时间线与就诊前摘要共用同一份数据 —— 摘要是分享（第三期）的内容来源。
 */

/** 时间线上的事件类型 */
export type HealthTimelineEventType =
  | 'visit' // 就诊
  | 'checkup' // 体检
  | 'vaccine' // 疫苗
  | 'weight' // 体重
  // 2026-10-02：饮食偏好不再属于健康管理，事件类型 'diet' 一并去掉
  // 2026-12-11：过敏板块已于 2026-10-04 移出健康管理，事件类型 'allergy' 同步从时间线移除

export interface HealthTimelineEvent {
  /** 原始记录 id */
  id: string
  type: HealthTimelineEventType
  /** YYYY-MM-DD */
  date: string
  /** 一行标题 */
  title: string
  /** 补充说明 */
  detail: string
  /** 结构化异常指标汇总或状态，供时间线卡片直接展示 */
  statusLabel?: string
  abnormalLabSummary?: string
  hospitalName?: string
  /** 需要顾客注意的标记：逾期 / 即将到期 */
  flag?: 'overdue' | 'due-soon'
}

export interface HealthTimelineResponse {
  dogId: string
  dogName: string
  total: number
  /** 各板块全量条数（不受 100 条时间线切片限制，供健康管理页书签与总条数使用） */
  counts: {
    visit: number
    checkup: number
    vaccine: number
    weight: number
  }
  /** 按日期从新到旧 */
  events: HealthTimelineEvent[]
  generatedAt: string
}

export interface HealthVisitSummaryResponse {
  dog: {
    id: string
    name: string
    breedName: string | null
    gender: string
    isNeutered: boolean
    birthday: string
    ageText: string
    currentWeightKg: number
    bcsScore: number
    /** 档案里的体重是什么时候录的（判断这个数字还准不准） */
    weightUpdatedAt: string | null
  }
  /** 安全底线：先给医生看过敏 */
  allergies: { allergen: string; notes: string; date: string; certainty?: string }[]
  /** 还没结束的病史（待确认 / 治疗中 / 慢性） */
  ongoingConditions: {
    id: string
    date: string
    diagnosis: string
    chiefComplaint: string
    status: string
    /** 医嘱 / 回家注意 */
    treatment: string
    /** 这次做的检查 */
    exams: string
    /** 体征 */
    vitals: string
    labValues: string
    labItems?: StructuredLabItem[]
    labSummary?: LabSummaryResult
    medications: string[]
    notes: string
    hospitalName?: string
    followUpDate: string | null
    attachmentCount?: number
  }[]
  recentVisits: {
    id: string
    date: string
    diagnosis: string
    chiefComplaint: string
    /** 医嘱 / 回家注意（2026-10-02 起语义收窄） */
    treatment: string
    /** 这次做的检查（2026-10-02 新增） */
    exams: string
    /** 体征：体温、体重、BCS（2026-10-02 新增） */
    vitals: string
    labValues: string
    labItems?: StructuredLabItem[]
    labSummary?: LabSummaryResult
    medications: string[]
    notes: string
    hospitalName?: string
    followUpDate?: string | null
    /**
     * 这条病历的结局：治疗中 / 慢性 / 已康复 / 未标注结果（2026-10-30 新增）。
     *
     * 为什么加：员工端原来单开一块「进行中的问题」，和「最近就诊」重复显示同一条
     * （老板看到同一只狗、"脂肪瘤"出现两遍）。去掉那一块之后，
     * "还没好的"这件事必须留在就诊记录上，否则慢性病会被悄悄略过。
     */
    status: string
    veterinarian: string
    attachmentCount: number
  }[]
  recentCheckups: {
    id: string
    date: string
    checkupType: string
    findings: string
    labValues: string
    labItems?: StructuredLabItem[]
    labSummary?: LabSummaryResult
    recommendations: string
    followUpDate?: string | null
    notes: string
    hospitalName?: string
    attachmentCount: number
    attachmentOnly?: boolean
  }[]
  vaccines: {
    latest: {
      id: string;
      name: string;
      date: string;
      components?: string[];
      componentLabels?: string[];
      kinds?: string[];
      notes?: string;
      reactionLevel?: string;
      reactionTags?: string[];
      productVerified?: boolean;
    }[];
    /** 既往严重过敏史（置顶红色警示给医生看，P1-1） */
    allergyAlerts?: {
      id: string;
      date: string;
      vaccineName: string;
      reactionTags: string[];
      notes: string;
    }[];
    /** 按类别汇总最新有效记录，永不被截断（P1-1） */
    latestByCategory?: {
      core?: { id: string; name: string; date: string; componentLabels: string[] } | null;
      rabies?: { id: string; name: string; date: string } | null;
      lepto?: { id: string; name: string; date: string } | null;
      coreTiter?: {
        id: string;
        date: string;
        resultLabel: string;
        coreOutcome?: string | null;
        antigenDetails?: Record<string, { result?: string; value?: string }> | null;
      } | null;
    };
    /** 近期抗体检测记录（2026-12-10 同步纳入摘要与时间线） */
    antibodyTests?: {
      id: string;
      date: string;
      targetsLabel: string;
      resultLabel: string;
      valueText: string;
      coreOutcome?: string | null;
      antigenDetails?: Record<string, { result?: string; value?: string }> | null;
    }[];
    /** 已逾期或 60 天内到期 */
    upcoming: { id: string; name: string; nextDueDate: string; overdue: boolean }[];
  }
  weight: {
    current: number
    records: { date: string; weightKg: number }[]
    /** 最近两次之间的变化（kg），不足两条时为 null */
    recentChangeKg: number | null
  }
  diet: { preferredFoods: string; pickyFoods: string }
  counts: {
    visits: number
    checkups: number
    allergies: number
    vaccines: number
    weights: number
  }
  attachmentCounts?: {
    visits: number
    checkups: number
    vaccines: number
    allergies: number
  }
  /** 档案里填过的自由文本病史 —— 医生最常问的"以前得过什么" */
  medicalHistory: string
  generatedAt: string
}

/** 时间线最多回看多少条（一次拉全部没有意义，也会让页面很长） */
const TIMELINE_EVENT_LIMIT = 100
/** 摘要里"最近几次"取几条 */
const SUMMARY_RECENT_LIMIT = 5
/** 疫苗提前多久算"即将到期" */
const VACCINE_DUE_SOON_DAYS = 60

@Injectable()
export class HealthTimelineService {
  constructor(private readonly prisma: PrismaService) {}

  /** 健康时间线：四类健康管理记录（就诊、体检、疫苗、体重）按日期倒序排成一条线 */
  async getTimeline(
    customerId: string,
    dogId: string,
  ): Promise<HealthTimelineResponse> {
    const dog = await this.requireOwnedDog(customerId, dogId);

    const [
      rawMedical,
      checkups,
      vaccines,
      antibodyTests,
      weights,
      weightGoalPlans,
    ] = await Promise.all([
      this.prisma.medicalRecord.findMany({ where: { dogId } }),
      this.prisma.checkupRecord.findMany({ where: { dogId } }),
      this.prisma.vaccineRecord.findMany({ where: { dogId } }),
      this.prisma.antibodyTestRecord?.findMany
        ? this.prisma.antibodyTestRecord.findMany({ where: { dogId } })
        : Promise.resolve([]),
      this.prisma.weightRecord.findMany({ where: { dogId } }),
      this.prisma.weightGoalPlan?.findMany
        ? this.prisma.weightGoalPlan.findMany({
            where: { dogId },
            include: { adjustments: { orderBy: { createdAt: 'desc' } } },
            orderBy: { startDate: 'desc' },
          })
        : Promise.resolve([]),
    ]);

    const medical = rawMedical.filter(
      (record) => !isCustomOrderPlaceholderMedicalRecord(record),
    );
    const todayText = toBeijingDateText();

    const events: HealthTimelineEvent[] = [
      ...medical.map((record: any) => {
        const labSummary = summarizeStructuredLabItems(
          record.labItems,
          record.labValues,
        );
        const statusLabel = record.status
          ? resolveEffectiveMedicalStatusLabel(
              record,
              formatMedicalStatus,
              todayText,
            )
          : '';
        const abnormalText =
          labSummary.abnormalCount > 0 ? labSummary.previewText : '';
        return {
          id: record.id,
          type: 'visit' as const,
          date: toCalendarDateText(record.visitDate),
          title: record.diagnosis || record.chiefComplaint || '就诊记录',
          detail: [
            statusLabel,
            abnormalText ? `异常化验：${abnormalText}` : '',
            record.chiefComplaint,
            Array.isArray(record.medications) && record.medications.length > 0
              ? `用药：${record.medications.join('、')}`
              : '',
            record.treatment,
            record.hospitalName,
            record.veterinarian,
          ]
            .filter(Boolean)
            .join(' · '),
          ...(statusLabel ? { statusLabel } : {}),
          ...(abnormalText ? { abnormalLabSummary: abnormalText } : {}),
          ...(record.hospitalName ? { hospitalName: record.hospitalName } : {}),
        };
      }),
      ...checkups.map((record: any) => {
        const labSummary = summarizeStructuredLabItems(
          record.labItems,
          record.labValues,
        );
        const abnormalText =
          labSummary.abnormalCount > 0 ? labSummary.previewText : '';
        const recText = String(record.recommendations || '').trim();
        const followUpText = record.followUpDate
          ? toDateText(record.followUpDate)
          : '';
        const richParts = [
          abnormalText ? `异常化验：${abnormalText}` : labSummary.totalCount > 0 ? labSummary.previewText : '',
          recText ? `医生建议：${recText}` : '',
          followUpText ? `复查：${followUpText}` : '',
          record.notes ? String(record.notes).trim() : '',
          record.hospitalName,
        ].filter(Boolean);
        return {
          id: record.id,
          type: 'checkup' as const,
          date: toDateText(record.checkupDate),
          title:
            record.findings ||
            (!record.labValues && (record.attachments?.length || 0) > 0
              ? '影像资料留档'
              : '体检记录'),
          detail:
            richParts.length > 0
              ? richParts.join(' · ')
              : [formatCheckupType(record.checkupType), record.veterinarian]
                  .filter(Boolean)
                  .join(' · '),
          ...(abnormalText ? { abnormalLabSummary: abnormalText } : {}),
          ...(record.hospitalName ? { hospitalName: record.hospitalName } : {}),
        };
      }),
      ...vaccines.map((record) => ({
        /*
         * 2026-10-15：疫苗事件**不再带 overdue / due-soon 角标**。
         *
         * 那个角标原来是按记录上人工填的"下次到期日"算的 ——
         * 那个字段已经随迁移删掉了（老板："下次到期日整个不用"）。
         * 疫苗的"下一次"只由免疫计划接口回答（需求 R15：提醒只在疫苗页），
         * 时间线只呈现**发生过的事实**。
         */
        id: record.id,
        type: 'vaccine' as const,
        date: toDateText(record.vaccinationDate),
        title: `接种 ${record.vaccineName}`,
        detail: record.notes || '',
      })),
      ...antibodyTests.map((record: any) => ({
        id: record.id,
        type: 'vaccine' as const,
        date: toDateText(record.testedAt),
        title: `抗体检测 · ${formatAntibodyTargetsLabel(record.targets)}（${formatAntibodyResultLabel(record.result)}）`,
        detail: [
          record.value ? `${record.value}${record.unit ? ` ${record.unit}` : ''}` : '',
          record.notes || '',
        ]
          .filter(Boolean)
          .join(' · '),
      })),
      ...weights.map((record) => ({
        id: record.id,
        type: 'weight' as const,
        date: toDateText(record.recordDate),
        title: `${record.weightKg} kg`,
        detail: record.note || '',
      })),
      ...buildWeightPlanTimelineEvents(weightGoalPlans),
    ]

    // 2026-10-02：**饮食偏好的变更不再进时间线**。
    //
    // 第五期把它放进来，是因为那时饮食偏好属于健康管理板块；
    // 后来老板定了"饮食偏好跟健康管理关系不大，只在定制食谱时填写"，
    // 健康管理页的饮食标签也下线了 —— 那么"健康记录"这条时间线上
    // 再混着"新增/去掉某样食材"的事件就不合逻辑了。
    // 变更历史本身照旧保留（定制食谱那边在用），只是不再出现在这里。
    //
    // 2026-12-11：**过敏记录不再进健康记录时间线**。
    // 过敏板块已于 2026-10-04 从健康管理移除并迁至定制食谱；且一份过敏报告或
    // 一次定制同步会拆出十几条独立过敏原，放在时间线里会直接刷屏。
    // 过敏数据照旧保留（定制食谱、爱犬概览、就诊前摘要继续读取），不再出现在时间线。

    events.sort(compareTimelineEvents)

    return {
      dogId: dog.id,
      dogName: dog.name,
      total: events.length,
      counts: {
        visit: medical.length,
        checkup: checkups.length,
        vaccine: vaccines.length + antibodyTests.length,
        weight: weights.length,
      },
      events: events.slice(0, TIMELINE_EVENT_LIMIT),
      generatedAt: new Date().toISOString(),
    }
  }

  /**
   * 就诊前摘要（老板需求 8："带狗去看病前，我最想看到的是过往病史的摘要"）。
   *
   * 排序按医生问诊的实际顺序：
   *   过敏（安全底线）→ 还没好的病 → 最近就诊 → 最近体检 → 疫苗 → 体重 → 饮食
   */
  async getVisitSummary(
    customerId: string,
    dogId: string,
    options: { includeOrderPlaceholders?: boolean } = {},
  ): Promise<HealthVisitSummaryResponse> {
    const dog = await this.requireOwnedDog(customerId, dogId);

    const [rawMedical, checkups, allergies, vaccines, antibodyTests, weights, breed] =
      await Promise.all([
        this.prisma.medicalRecord.findMany({
          where: { dogId },
          orderBy: { visitDate: 'desc' },
        }),
        this.prisma.checkupRecord.findMany({
          where: { dogId },
          orderBy: { checkupDate: 'desc' },
        }),
        this.prisma.allergyRecord.findMany({
          where: { dogId },
          // 与时间线同样带上报告：摘要里的日期也要用检测日期，
          // 否则医生看到的是"录入日期"，会误判这份结论有多新。
          include: { report: { select: { testDate: true, testMethod: true } } },
          orderBy: { createdAt: 'desc' },
        }),
        this.prisma.vaccineRecord.findMany({
          where: { dogId },
          orderBy: { vaccinationDate: 'desc' },
        }),
        this.prisma.antibodyTestRecord?.findMany
          ? this.prisma.antibodyTestRecord.findMany({
              where: { dogId },
              orderBy: { testedAt: 'desc' },
            })
          : Promise.resolve([]),
        this.prisma.weightRecord.findMany({
          where: { dogId },
          orderBy: { recordDate: 'desc' },
          take: SUMMARY_RECENT_LIMIT + 1,
        }),
        dog.breedId
          ? this.prisma.dogBreed.findUnique({ where: { id: dog.breedId } })
          : Promise.resolve(null),
      ]);

    const medical = options.includeOrderPlaceholders
      ? rawMedical
      : rawMedical.filter(
          (record) => !isCustomOrderPlaceholderMedicalRecord(record),
        );

    // 「当前仍需关注的问题」= 统一客观活跃度判定（见 domain/health/medical-activity.ts）
    const todayText = toBeijingDateText();
    const ongoingConditions = medical
      .filter((record) => isMedicalRecordCurrentlyActive(record, todayText))
      .map((record: any) => {
        const labSummary = summarizeStructuredLabItems(
          record.labItems,
          record.labValues,
        );
        return {
          id: record.id,
          date: toCalendarDateText(record.visitDate),
          diagnosis: record.diagnosis,
          chiefComplaint: record.chiefComplaint || '',
          labValues: record.labValues || '',
          labItems: Array.isArray(record.labItems) ? record.labItems : undefined,
          labSummary,
          medications: record.medications || [],
          notes: record.notes || '',
          status: resolveEffectiveMedicalStatusLabel(
            record,
            formatMedicalStatus,
            todayText,
          ),
          treatment: record.treatment || '',
          exams: record.exams || '',
          vitals: record.vitals || '',
          hospitalName: record.hospitalName || undefined,
          followUpDate: record.followUpDate
            ? toCalendarDateText(record.followUpDate)
            : null,
          attachmentCount: Array.isArray(record.attachments)
            ? record.attachments.length
            : 0,
        };
      })

    const weightRecords = weights.map((record) => ({
      date: toDateText(record.recordDate),
      weightKg: record.weightKg,
    }))

    return {
      dog: {
        id: dog.id,
        name: dog.name,
        breedName: breed?.name ?? dog.customBreedName ?? null,
        gender: dog.gender === 'MALE' ? '公' : '母',
        isNeutered: dog.isNeutered,
        birthday: toDateText(dog.birthday),
        ageText: formatAgeText(dog.birthday),
        currentWeightKg: dog.currentWeightKg,
        bcsScore: dog.bcsScore,
        weightUpdatedAt: dog.weightUpdatedAt
          ? toDateText(dog.weightUpdatedAt)
          : null,
      },
      allergies: allergies.map((record) => ({
        allergen: record.allergen,
        notes: record.notes || '',
        // 2026-10-04 第二期：检测日期优先，其次观察日期，最后才退回录入日期
        date: resolveAllergyDate(record),
        certainty: record.certainty,
      })),
      ongoingConditions,
      recentVisits: medical.slice(0, SUMMARY_RECENT_LIMIT).map((record: any) => ({
        id: record.id,
        date: toDateText(record.visitDate),
        diagnosis: record.diagnosis,
        chiefComplaint: record.chiefComplaint || '',
        treatment: record.treatment || '',
        exams: record.exams || '',
        vitals: record.vitals || '',
        labValues: record.labValues || '',
        labItems: Array.isArray(record.labItems) ? record.labItems : undefined,
        labSummary: summarizeStructuredLabItems(record.labItems, record.labValues),
        medications: record.medications || [],
        notes: record.notes || '',
        hospitalName: record.hospitalName || undefined,
        followUpDate: record.followUpDate
          ? toCalendarDateText(record.followUpDate)
          : null,
        /** 有效状态展示：平静旧记录不再永久标为「治疗中」 */
        status: resolveEffectiveMedicalStatusLabel(
          record,
          formatMedicalStatus,
          todayText,
        ),
        veterinarian: record.veterinarian || '',
        attachmentCount: record.attachments.length,
      })),
      recentCheckups: checkups.slice(0, SUMMARY_RECENT_LIMIT).map((record: any) => {
        const attachmentOnly =
          !String(record.findings || '').trim() &&
          !String(record.labValues || '').trim() &&
          record.attachments.length > 0
        const labSummary = summarizeStructuredLabItems(
          record.labItems,
          record.labValues,
        );

        return {
          id: record.id,
          date: toDateText(record.checkupDate),
          checkupType: attachmentOnly
            ? '影像/资料留档（原件未解读）'
            : formatCheckupType(record.checkupType),
          findings: record.findings || '',
          labValues: record.labValues || '',
          labItems: Array.isArray(record.labItems) ? record.labItems : undefined,
          labSummary,
          recommendations: record.recommendations || '',
          followUpDate: record.followUpDate ? toDateText(record.followUpDate) : null,
          notes: record.notes || '',
          hospitalName: record.hospitalName || undefined,
          attachmentCount: record.attachments.length,
          attachmentOnly,
        }
      }),
      vaccines: (() => {
        const mappedVaccines = vaccines.map((record: any) => {
          const kinds = classifyRecordKinds(record);
          const comps = Array.isArray(record.components)
            ? record.components
                .map((c: unknown) => normalizeVaccineComponent(c))
                .filter((c: VaccineComponent | null): c is VaccineComponent => c !== null)
            : [];
          return {
            id: record.id,
            name: record.vaccineName,
            date: toDateText(record.vaccinationDate),
            kinds,
            components: comps,
            componentLabels: comps.map((c: VaccineComponent) => VACCINE_COMPONENT_LABELS[c] || c),
            notes: record.notes || '',
            reactionLevel: record.reactionLevel || 'NONE',
            reactionTags: Array.isArray(record.reactionTags) ? record.reactionTags : [],
            productVerified: record.productVerified !== false,
          };
        });
        const verified = mappedVaccines.filter((v) => v.productVerified);
        const allergyAlerts = mappedVaccines
          .filter((v) => v.reactionLevel === 'SEVERE')
          .map((v) => ({
            id: v.id,
            date: v.date,
            vaccineName: v.name,
            reactionTags: v.reactionTags,
            notes: v.notes,
          }));
        const latestCore = verified.find((v) => v.kinds.includes('core')) ?? null;
        const latestRabies = verified.find((v) => v.kinds.includes('rabies')) ?? null;
        const latestLepto = verified.find((v) => v.kinds.includes('lepto')) ?? null;
        const latestCoreTiterRaw =
          antibodyTests.find(
            (t: any) => Array.isArray(t.targets) && t.targets.includes('CORE'),
          ) ?? null;

        return {
          // 医生摘要展示最多 20 条（避免 3 年一次的核心疫苗被每年狂犬+钩端挤丢）
          latest: mappedVaccines.slice(0, 20),
          allergyAlerts,
          latestByCategory: {
            core: latestCore
              ? {
                  id: latestCore.id,
                  name: latestCore.name,
                  date: latestCore.date,
                  componentLabels: latestCore.componentLabels,
                }
              : null,
            rabies: latestRabies
              ? { id: latestRabies.id, name: latestRabies.name, date: latestRabies.date }
              : null,
            lepto: latestLepto
              ? { id: latestLepto.id, name: latestLepto.name, date: latestLepto.date }
              : null,
            coreTiter: latestCoreTiterRaw
              ? {
                  id: latestCoreTiterRaw.id,
                  date: toDateText(latestCoreTiterRaw.testedAt),
                  resultLabel: formatAntibodyResultLabel(latestCoreTiterRaw.result),
                  coreOutcome: (latestCoreTiterRaw as any).coreOutcome ?? null,
                  antigenDetails: (latestCoreTiterRaw as any).antigenDetails ?? null,
                }
              : null,
          },
          antibodyTests: antibodyTests.slice(0, 15).map((record: any) => ({
            id: record.id,
            date: toDateText(record.testedAt),
            targetsLabel: formatAntibodyTargetsLabel(record.targets),
            resultLabel: formatAntibodyResultLabel(record.result),
            valueText: record.value
              ? `${record.value}${record.unit ? ` ${record.unit}` : ''}`
              : '',
            coreOutcome: record.coreOutcome ?? null,
            antigenDetails: record.antigenDetails ?? null,
          })),
          upcoming: [],
        };
      })(),
      weight: {
        current: dog.currentWeightKg,
        records: weightRecords.slice(0, SUMMARY_RECENT_LIMIT),
        recentChangeKg:
          weightRecords.length >= 2
            ? round1(weightRecords[0].weightKg - weightRecords[1].weightKg)
            : null,
      },
      diet: {
        preferredFoods: dog.preferredFoods || '',
        pickyFoods: dog.pickyFoods || '',
      },
      counts: {
        visits: medical.length,
        checkups: checkups.length,
        allergies: allergies.length,
        vaccines: vaccines.length + antibodyTests.length,
        weights: weights.length,
      },
      attachmentCounts: {
        visits: medical.reduce(
          (sum, r: any) => sum + (Array.isArray(r.attachments) ? r.attachments.length : 0),
          0,
        ),
        checkups: checkups.reduce(
          (sum, r: any) => sum + (Array.isArray(r.attachments) ? r.attachments.length : 0),
          0,
        ),
        vaccines:
          vaccines.reduce(
            (sum, r: any) => sum + (Array.isArray(r.attachments) ? r.attachments.length : 0),
            0,
          ) +
          antibodyTests.reduce(
            (sum, r: any) => sum + (Array.isArray(r.attachments) ? r.attachments.length : 0),
            0,
          ),
        allergies: allergies.reduce(
          (sum, r: any) => sum + (Array.isArray(r.attachments) ? r.attachments.length : 0),
          0,
        ),
      },
      medicalHistory: dog.medicalHistory || '',
      generatedAt: new Date().toISOString(),
    }
  }

  /**
   * 员工用（营养师/管理端）：跳过归属校验。
   *
   * 与顾客侧的差别只有一处：顾客侧要验证"这只是你的狗"，
   * 员工侧由 StaffGuard 在控制器上把关，这里不再要求 customerId。
   */
  async getVisitSummaryForStaff(dogId: string) {
    const dog = await this.prisma.dog.findUnique({ where: { id: dogId } });
    if (!dog) {
      throw new NotFoundException('爱犬不存在');
    }
    return this.getVisitSummary(dog.ownerId, dogId, {
      includeOrderPlaceholders: true,
    });
  }

  /** 顾客只能看自己狗的档案 */
  private async requireOwnedDog(customerId: string, dogId: string) {
    const dog = await this.prisma.dog.findUnique({ where: { id: dogId } })
    if (!dog) {
      throw new NotFoundException('Dog not found')
    }
    if (dog.ownerId !== customerId) {
      throw new ForbiddenException('Access denied')
    }
    return dog
  }
}

// ---------------------------------------------------------------------------
// 纯粹的格式化与排序，放在文件底部便于单测
// ---------------------------------------------------------------------------

/** 时间线排序：日期从新到旧；同一天按类型固定顺序，保证结果稳定 */
const TIMELINE_TYPE_ORDER: Record<HealthTimelineEventType, number> = {
  visit: 0,
  checkup: 1,
  vaccine: 2,
  weight: 3,
}

export function compareTimelineEvents(
  a: HealthTimelineEvent,
  b: HealthTimelineEvent,
): number {
  if (a.date !== b.date) {
    return a.date < b.date ? 1 : -1
  }
  return TIMELINE_TYPE_ORDER[a.type] - TIMELINE_TYPE_ORDER[b.type]
}

export function toDateText(value: Date | string | null | undefined): string {
  if (!value) {
    return ''
  }
  const date = value instanceof Date ? value : new Date(value)
  if (Number.isNaN(date.getTime())) {
    return ''
  }
  const year = date.getFullYear()
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  return `${year}-${month}-${day}`
}

/** 距离今天还有几天（负数表示已经过了） */
export function daysFromToday(dateText: string, today = new Date()): number {
  const target = new Date(`${dateText}T00:00:00`)
  if (Number.isNaN(target.getTime())) {
    return Number.NaN
  }
  const base = new Date(
    today.getFullYear(),
    today.getMonth(),
    today.getDate(),
  )
  return Math.round((target.getTime() - base.getTime()) / 86400000)
}

export function isOverdue(dateText: string, today = new Date()): boolean {
  const days = daysFromToday(dateText, today)
  return !Number.isNaN(days) && days < 0
}

export function isDueSoon(dateText: string, today = new Date()): boolean {
  const days = daysFromToday(dateText, today)
  return !Number.isNaN(days) && days >= 0 && days <= VACCINE_DUE_SOON_DAYS
}

const CHECKUP_TYPE_LABELS: Record<string, string> = {
  ROUTINE: '常规体检',
  PRE_PURCHASE: '购前体检',
  SENIOR_WELLNESS: '老年健康检查',
  PRE_ANESTHESIA: '麻醉前检查',
  PRE_OP: '术前检查',
  EMERGENCY: '急诊检查',
  FOLLOW_UP: '复查',
  IMAGING: 'X光/B超影像',
  ALLERGY: '过敏检查',
  GENETIC: '基因检查',
  INFECTIOUS: '传染病筛查',
}

export function formatCheckupType(value: string | null | undefined): string {
  const key = String(value || '').trim()
  if (!key) {
    return '体检'
  }
  return CHECKUP_TYPE_LABELS[key.toUpperCase()] || key
}

/**
 * 记录状态的中文（只给 AI 看的那一份）。
 *
 * 2026-10-02 老板把「这条现在的情况」从表单里去掉了（信息太多），
 * 所以**新记录一律停在 PENDING_CONFIRMATION**。原来的措辞「待确认」很容易被
 * 读成"病情待确认"（= 还在生病），因此改成「未标注结果」——说的只是
 * "家长没标注这条的结局"，不是临床状态。提示词里也写死了这一层意思。
 */
const MEDICAL_STATUS_LABELS: Record<string, string> = {
  PENDING_CONFIRMATION: '未标注结果',
  TREATING: '治疗中',
  RECOVERED: '已康复',
  CHRONIC: '慢性',
}

export function formatMedicalStatus(value: string | null | undefined): string {
  const key = String(value || '').trim()
  return MEDICAL_STATUS_LABELS[key] || key
}

/** 年龄写成"3 岁 2 个月"，医生一眼就知道该按什么阶段看 */
export function formatAgeText(
  birthday: Date | string | null | undefined,
  today = new Date(),
): string {
  if (!birthday) {
    return ''
  }
  const born = birthday instanceof Date ? birthday : new Date(birthday)
  if (Number.isNaN(born.getTime())) {
    return ''
  }

  let months =
    (today.getFullYear() - born.getFullYear()) * 12 +
    (today.getMonth() - born.getMonth())
  if (today.getDate() < born.getDate()) {
    months -= 1
  }
  if (months < 0) {
    return ''
  }

  const years = Math.floor(months / 12)
  const restMonths = months % 12
  if (years === 0) {
    return `${restMonths} 个月`
  }
  if (restMonths === 0) {
    return `${years} 岁`
  }
  return `${years} 岁 ${restMonths} 个月`
}

function round1(value: number): number {
  return Math.round(value * 10) / 10
}

/**
 * 过敏记录在时间线/摘要里的日期（2026-10-04，过敏重构第二期）。
 *
 * 优先级：检测日期 → 观察日期 → 录入日期（兜底）。
 *
 * 改造前一律用 createdAt。后果：一份 2023 年的检测报告今天录进系统，
 * 在时间线上会显示成"今天"—— 医生看到的时间线是错的，
 * 而这恰恰是"就诊前摘要"最不能出错的地方。
 */
export function resolveAllergyDate(record: {
  createdAt: Date;
  observedAt?: Date | null;
  report?: { testDate?: Date | null } | null;
}): string {
  if (record.report?.testDate) {
    return toDateText(record.report.testDate);
  }
  if (record.observedAt) {
    return toDateText(record.observedAt);
  }
  return toDateText(record.createdAt);
}

export function formatAntibodyTargetsLabel(targets?: string[] | null): string {
  const list = Array.isArray(targets) ? targets : [];
  const hasCore = list.includes('CORE');
  const hasRabies = list.includes('RABIES');
  if (hasCore && hasRabies) return '核心三项 + 狂犬';
  if (hasRabies) return '狂犬';
  return '核心三项';
}

export function formatAntibodyResultLabel(result?: string | null): string {
  if (result === 'PASS') return '合格';
  if (result === 'FAIL') return '不合格';
  return '待兽医判读';
}

function formatWeightAdjustmentTitle(
  reason: string,
  dirLabel: string,
  energyAfter: number,
  note?: string | null,
): string {
  if (reason === 'MANUAL' && note && /暂停/.test(note)) {
    return `暂停${dirLabel}计划`;
  }
  switch (reason) {
    case 'RATE_TOO_SLOW':
      return `调整${dirLabel}热量至 ${energyAfter} 千卡`;
    case 'RATE_TOO_FAST':
      return `放缓${dirLabel}热量至 ${energyAfter} 千卡`;
    case 'GOAL_REACHED':
      return `达成目标体重，转入维持期（${energyAfter} 千卡）`;
    case 'MAINTENANCE_UNDERSHOOT':
      return `维持期继续掉重，上调热量至 ${energyAfter} 千卡`;
    case 'MAINTENANCE_REBOUND':
      return `维持期体重回升，微调至 ${energyAfter} 千卡`;
    case 'MANUAL_FINETUNE':
      return `微调每日热量至 ${energyAfter} 千卡`;
    case 'MANUAL':
      return `手动调整${dirLabel}热量至 ${energyAfter} 千卡`;
    case 'RESUMED':
      return `恢复${dirLabel}热量覆盖（${energyAfter} 千卡）`;
    case 'FLOOR_REACHED':
      return `接近安全热量底线，保持 ${energyAfter} 千卡`;
    default:
      return `${dirLabel}计划热量调整至 ${energyAfter} 千卡`;
  }
}

export function buildWeightPlanTimelineEvents(plans: any[]): HealthTimelineEvent[] {
  const events: HealthTimelineEvent[] = [];
  for (const plan of plans || []) {
    if (!plan) continue;
    const isPuppyMode = plan.planMode === 'PUPPY_BODY_CONDITION';
    const dirLabel = isPuppyMode
      ? '幼犬体态管理'
      : plan.direction === 'GAIN'
        ? '增重'
        : '减重';
    const startDateText = toDateText(plan.startDate || plan.createdAt);
    if (startDateText) {
      const oldestAdj = plan.adjustments?.length
        ? plan.adjustments[plan.adjustments.length - 1]
        : null;
      const startKcal = oldestAdj?.energyBefore ?? plan.currentKcal;
      events.push({
        id: `wgp-start-${plan.id}`,
        type: 'weight',
        date: startDateText,
        title: isPuppyMode
          ? '开启幼犬温和控体态（正餐足量 · 零零食）'
          : `开启${dirLabel}计划（目标 ${plan.targetWeightKg} kg）`,
        detail: [
          plan.startWeightKg != null ? `起始 ${plan.startWeightKg} kg` : '',
          startKcal != null ? `日热量 ${startKcal} 千卡` : '',
        ]
          .filter(Boolean)
          .join(' · '),
      });
    }

    const pausedDateText =
      plan.status === 'PAUSED' && plan.pausedAt ? toDateText(plan.pausedAt) : null;

    for (const adj of plan.adjustments || []) {
      const adjDateText = toDateText(adj.createdAt);
      if (!adjDateText) continue;
      // 当天已处于 PAUSED 且由下方 wgp-pause 事件展示时，跳过同日手动暂停日志，避免时间线重复两条
      if (
        pausedDateText &&
        adjDateText === pausedDateText &&
        adj.reason === 'MANUAL' &&
        adj.energyBefore === adj.energyAfter &&
        adj.note &&
        /暂停/.test(String(adj.note))
      ) {
        continue;
      }
      const kcalDetail =
        adj.energyBefore != null && adj.energyBefore !== adj.energyAfter
          ? `${adj.energyBefore} → ${adj.energyAfter} 千卡`
          : '';
      events.push({
        id: `wgp-adj-${adj.id}`,
        type: 'weight',
        date: adjDateText,
        title: formatWeightAdjustmentTitle(
          adj.reason,
          dirLabel,
          adj.energyAfter,
          adj.note,
        ),
        detail: [
          kcalDetail,
          adj.weightKg != null ? `体重 ${adj.weightKg} kg` : '',
          adj.note || '',
        ]
          .filter(Boolean)
          .join(' · '),
      });
    }

    if (plan.status === 'PAUSED' && plan.pausedAt) {
      const pausedText = toDateText(plan.pausedAt);
      if (pausedText) {
        events.push({
          id: `wgp-pause-${plan.id}`,
          type: 'weight',
          date: pausedText,
          title: `${dirLabel}计划已暂停`,
          detail: plan.pausedReason || '暂按基础维持热量估算',
        });
      }
    }

    if (plan.status === 'COMPLETED' && plan.completedAt) {
      const completedText = toDateText(plan.completedAt);
      if (completedText) {
        const hadFullMaintenance =
          plan.maintenanceStartedAt instanceof Date &&
          plan.completedAt instanceof Date &&
          plan.completedAt.getTime() - plan.maintenanceStartedAt.getTime() >=
            80 * 24 * 60 * 60 * 1000;
        events.push({
          id: `wgp-complete-${plan.id}`,
          type: 'weight',
          date: completedText,
          title: isPuppyMode
            ? '幼犬体态管理已达标结项'
            : hadFullMaintenance
              ? `${dirLabel}与维持计划已圆满结项`
              : `已达标并结束${dirLabel}计划`,
          detail: isPuppyMode
            ? '体态已回到理想区间'
            : `目标体重 ${plan.targetWeightKg} kg`,
        });
      }
    }

    if (plan.status === 'CANCELLED' && plan.cancelledAt) {
      const cancelledText = toDateText(plan.cancelledAt);
      if (cancelledText) {
        events.push({
          id: `wgp-cancel-${plan.id}`,
          type: 'weight',
          date: cancelledText,
          title: `已结束${dirLabel}计划`,
          detail: '后续按基础每日需要量估算喂食',
        });
      }
    }
  }
  return events;
}
