import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../../infrastructure/prisma.service';
import {
  buildPlanView,
  kindOfStepKey,
  materializeSteps,
  parseDateText,
  toDateText,
  toVaccineDecisionMap,
  type VaccinePlanView,
} from '../../domain/health/vaccine/engine';

/**
 * 疫苗计划服务（2026-10-15 重做）。
 *
 * 这一层只做三件事：**取数 → 交给纯函数 → 落库**。
 * 排期、状态、合并接种、节奏那一句话全在 `domain/health/vaccine/*` 里，
 * 它们不碰数据库，所以能拿"生日 + 一堆记录"直接跑测试。
 *
 * ── 与改造前的三点不同 ──────────────────────────────────────
 *   ① `audience` 参数**删掉**了：营养师与顾客拿的是同一份
 *      （原来后端里就是 `void audience`，一个死参数）
 *   ② 忽略决定从 `DogVaccinePlan.decisions`（JSON）换成
 *      `VaccineDecision` 表（一条决定一行，带原因与时间）
 *   ③ 决定校验**针对这只狗的实际步骤**（冲突 A4）：
 *      原来拿"默认计划表"校验，非默认步骤（如早产儿那几针）会被 400 拒掉
 */

/**
 * 忽略的原因（2026-10-30 #2 起，两种行为**不再一样**）：
 *   · NOT_NOW  = 这一类推迟 30 天，到期后重新出现；
 *   · STOPPED  = 这一类长期不再提醒，直到手动恢复。
 */
export const VACCINE_DECISION_REASONS = ['NOT_NOW', 'STOPPED'] as const;
export type VaccineDecisionReason = (typeof VACCINE_DECISION_REASONS)[number];

/** “这次先不打”的默认推迟天数（产品口径；老板 2026-10-30 确认） */
const SNOOZE_DAYS = 30;
const DAY_MS = 24 * 60 * 60 * 1000;

@Injectable()
export class VaccinePlanService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * 取某只狗的疫苗计划（冻结契约见技术方案 3.1）。
   */
  async getPlan(customerId: string, dogId: string): Promise<VaccinePlanView> {
    const dog = await this.requireOwnedDog(customerId, dogId);

    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const thirtyDaysAgoMs = today.getTime() - 30 * DAY_MS;

    const [records, decisions, antibodyTests, recentMedicals] = await Promise.all([
      this.prisma.vaccineRecord.findMany({
        where: { dogId },
        orderBy: { vaccinationDate: 'desc' },
      }),
      this.prisma.vaccineDecision.findMany({ where: { dogId } }),
      this.prisma.antibodyTestRecord.findMany({
        where: { dogId },
        orderBy: { testedAt: 'desc' },
      }),
      // 做法 B：兼顾 30 天内在治、未到期复诊、以及 180 天内开具的长疗程用药（超过 30 天且无有效疗程/复诊的旧病仍不触发）
      this.prisma.medicalRecord?.findMany
        ? this.prisma.medicalRecord.findMany({
            where: {
              dogId,
              OR: [
                { visitDate: { gte: new Date(today.getTime() - 180 * DAY_MS) } },
                { followUpDate: { gte: today } },
              ],
            },
            orderBy: { visitDate: 'desc' },
            take: 30,
          })
        : Promise.resolve([]),
    ]);

    const recentMedicalAlert = (() => {
      for (const m of recentMedicals) {
        const visitDateText = toDateText(m.visitDate);
        const visitMs = m.visitDate.getTime();
        const followUpDateText = m.followUpDate ? toDateText(m.followUpDate) : null;
        const hasUpcomingFollowUp = Boolean(m.followUpDate && m.followUpDate.getTime() >= today.getTime());
        const hasActiveMedication = (() => {
          if (!Array.isArray(m.medicationItems)) return false;
          return m.medicationItems.some((item: any) => {
            if (!item || typeof item !== 'object') return false;
            const days = Number(item.days || 0);
            const start = parseDateText(item.startDate || visitDateText);
            if (!start || days <= 0) return false;
            const endMs = start.getTime() + days * DAY_MS;
            return endMs >= today.getTime();
          });
        })();
        const isRecentTreating =
          String(m.status || '').toUpperCase() === 'TREATING' &&
          visitMs >= thirtyDaysAgoMs;
        if (isRecentTreating || hasActiveMedication || hasUpcomingFollowUp) {
          return {
            recordId: m.id,
            date: visitDateText,
            diagnosis: String(m.diagnosis || '近期就诊').trim(),
            status: String(m.status || ''),
            hasActiveMedication,
            followUpDate: followUpDateText,
          };
        }
      }
      return null;
    })();

    return buildPlanView({
      dogId,
      birthday: toDateText(dog.birthday),
      records: records.map((record) => this.toRecordLike(record)),
      decisions: toVaccineDecisionMap(decisions, SNOOZE_DAYS),
      antibodyTests: antibodyTests.map((test) => ({
        id: test.id,
        testedAt: toDateText(test.testedAt),
        targets: test.targets,
        result: test.result,
        coreOutcome: (test as { coreOutcome?: string | null }).coreOutcome ?? null,
        antigenDetails:
          ((test as { antigenDetails?: Record<string, { result?: string; value?: string }> | null }).antigenDetails) ??
          null,
        nextReviewAt: test.nextReviewAt ? toDateText(test.nextReviewAt) : null,
      })),
      currentWeightKg: dog.currentWeightKg,
      recentMedicalAlert,
    });
  }

  /**
   * 记录顾客对某一步的决定（需求 R5：忽略时问一句原因）。
   *
   * ⚠️ 冲突 A4 的修复：校验要针对**这只狗的实际步骤**。
   *    原来用 `buildImmunizationSchedule(birthday)`（默认计划表）校验，
   *    于是任何不在默认表里的步骤都会被 400 拒 —— 顾客点了"忽略"却报错。
   */
  async setDecision(
    customerId: string,
    dogId: string,
    stepKey: string,
    decision: string,
    reason?: string | null,
  ) {
    const dog = await this.requireOwnedDog(customerId, dogId);

    const normalized = String(decision || '')
      .trim()
      .toUpperCase();
    if (normalized !== 'SKIP') {
      throw new BadRequestException(
        '现在只支持 SKIP（这次先不打 / 不再接种了）',
      );
    }

    // 步骤标识必须是**这只狗**程序里真实存在的（含抗体检测生成的复查/补一针步骤）
    const [records, antibodyTests] = await Promise.all([
      this.prisma.vaccineRecord.findMany({ where: { dogId } }),
      this.prisma.antibodyTestRecord
        ? this.prisma.antibodyTestRecord.findMany({ where: { dogId } })
        : Promise.resolve([]),
    ]);
    const todayNow = new Date();
    const recordLikes = records.map((record) => this.toRecordLike(record));
    const step = materializeSteps({
      birthday: dog.birthday,
      records: recordLikes,
      today: todayNow,
    }).find((item) => item.key === stepKey);
    let kind = step?.kind ?? null;
    // P0-4：允许独立跳过「补打满 4 周复测」待办，回退到常规 3 年周期而不关停整个核心疫苗类别
    if (stepKey === 'core-titer-recheck-4w') {
      kind = 'core_titer_recheck' as typeof kind;
    }
    if (!kind && (stepKey === 'core-titer-review' || stepKey === 'core-titer-fail-catchup')) {
      const planView = buildPlanView({
        dogId,
        birthday: toDateText(dog.birthday),
        records: recordLikes,
        antibodyTests: antibodyTests.map((test) => ({
          id: test.id,
          testedAt: toDateText(test.testedAt),
          targets: test.targets,
          result: test.result,
          coreOutcome: (test as { coreOutcome?: string | null }).coreOutcome ?? null,
          nextReviewAt: test.nextReviewAt ? toDateText(test.nextReviewAt) : null,
        })),
        today: todayNow,
      });
      const dynamicStep = planView.plan.find((item) => item.key === stepKey);
      kind = dynamicStep?.kind ?? null;
    }
    if (!kind) {
      throw new BadRequestException('这一步不在当前免疫程序里');
    }

    /*
     * 2026-10-30（#2）：决定改挂类别，“这次先不打”= 这一类推迟 30 天。
     * 没填原因时按 NOT_NOW 处理（旧客户端可能不带 reason），
     * 不再让它变成永久静默。
     */
    const normalizedReason = this.normalizeReason(reason) ?? 'NOT_NOW';
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const snoozeUntil =
      normalizedReason === 'NOT_NOW'
        ? new Date(today.getTime() + SNOOZE_DAYS * DAY_MS)
        : null;

    const saved = await this.prisma.vaccineDecision.upsert({
      where: { dogId_kind: { dogId, kind } },
      create: {
        dogId,
        kind,
        stepKey,
        decision: 'SKIP',
        reason: normalizedReason,
        snoozeUntil,
      },
      update: {
        stepKey,
        decision: 'SKIP',
        reason: normalizedReason,
        snoozeUntil,
      },
    });

    return {
      dogId,
      kind: saved.kind,
      stepKey: saved.stepKey,
      decision: saved.decision,
      reason: saved.reason,
      snoozeUntil: saved.snoozeUntil ? toDateText(saved.snoozeUntil) : null,
    };
  }

  /** 清掉某一类的决定（顾客改主意了 → 一键恢复） */
  async clearDecision(customerId: string, dogId: string, stepKey: string) {
    const dog = await this.requireOwnedDog(customerId, dogId);

    const records = await this.prisma.vaccineRecord.findMany({
      where: { dogId },
    });
    const step = materializeSteps({
      birthday: dog.birthday,
      records: records.map((record) => this.toRecordLike(record)),
      today: new Date(),
    }).find((item) => item.key === stepKey);
    const kind =
      stepKey === 'core-titer-recheck-4w'
        ? 'core_titer_recheck'
        : (step?.kind ?? kindOfStepKey(stepKey));
    if (!kind) {
      throw new BadRequestException('这一步不在当前免疫程序里');
    }

    await this.prisma.vaccineDecision.deleteMany({ where: { dogId, kind } });

    return { dogId, kind, stepKey, decision: null };
  }

  /** 这只狗当前所有的决定（`ignored` 之外，前端"已忽略的 N 项"也可能要它） */
  async listDecisions(customerId: string, dogId: string) {
    await this.requireOwnedDog(customerId, dogId);
    const rows = await this.prisma.vaccineDecision.findMany({
      where: { dogId },
    });
    return {
      dogId,
      decisions: Object.fromEntries(
        rows.map((row) => {
          const kind =
            row.kind ??
            (row.stepKey ? kindOfStepKey(row.stepKey) : null);
          return [
            kind ?? row.stepKey ?? row.id,
            {
              kind,
              stepKey: row.stepKey,
              decision: row.decision,
              reason: row.reason,
              snoozeUntil: row.snoozeUntil
                ? toDateText(row.snoozeUntil)
                : null,
              updatedAt: row.updatedAt,
            },
          ];
        }),
      ),
    };
  }

  /**
   * 库里的记录 → 引擎要的形状。
   *
   * 引擎是**纯函数**，只认 `YYYY-MM-DD` 字符串（不认 Date），
   * 这样"生日 + 一堆记录"可以在测试里直接写出来，不用建库。
   */
  private toRecordLike(record: {
    id: string;
    vaccineName: string;
    vaccinationDate: Date;
    components: string[];
    kinds: string[];
    productVerified: boolean;
    reactionLevel?: string;
    reactionTags?: string[];
    notes?: string | null;
  }) {
    return {
      id: record.id,
      vaccineName: record.vaccineName,
      vaccinationDate: toDateText(record.vaccinationDate),
      // 病种/类别都在写入时算好了；引擎读的时候会按产品库复核一次
      // （产品库后来补齐了 → 老记录跟着变准）
      components: record.components,
      kinds: record.kinds,
      // 没核对过的（识别出来且我们有理由怀疑的）不算进计划
      productVerified: record.productVerified,
      reactionLevel: record.reactionLevel || 'NONE',
      reactionTags: Array.isArray(record.reactionTags) ? record.reactionTags : [],
      notes: record.notes ?? null,
    };
  }

  private normalizeReason(
    reason?: string | null,
  ): VaccineDecisionReason | null {
    if (
      reason === undefined ||
      reason === null ||
      String(reason).trim() === ''
    ) {
      return null;
    }
    const normalized = String(reason).trim().toUpperCase();
    if (!(VACCINE_DECISION_REASONS as readonly string[]).includes(normalized)) {
      throw new BadRequestException(
        '原因只能是 NOT_NOW（这次先不打）/ STOPPED（不再接种了）',
      );
    }
    return normalized as VaccineDecisionReason;
  }

  private async requireOwnedDog(customerId: string, dogId: string) {
    const dog = await this.prisma.dog.findUnique({ where: { id: dogId } });
    if (!dog) {
      throw new NotFoundException('Dog not found');
    }
    if (dog.ownerId !== customerId) {
      throw new ForbiddenException('Access denied');
    }
    return dog;
  }
}

/** 供测试与调用方复用的日期解析（避免各处重复实现） */
export { parseDateText };
