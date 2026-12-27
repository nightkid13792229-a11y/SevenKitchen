import {
  ForbiddenException,
  GoneException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { randomBytes } from 'node:crypto';
import { PrismaService } from '../../infrastructure/prisma.service';
import { DOG_BREED_REPOSITORY, DOG_REPOSITORY } from '../dog/repository-tokens';
import type { DogRepository } from '../../domain/dog/dog.repository';
import type { DogBreedRepository } from '../../domain/dog/dog-breed.repository';
import { MiniProgramCodeService } from '../wechat/mini-program-code.service';
import { WeightGoalDirection, WeightGoalPlanStatus } from '../../domain/dog/enums';

export const WEIGHT_SHARE_MOMENT_TYPES = [
  'DAILY_CHECKIN',
  'MILESTONE',
  'GOAL_REACHED',
] as const;

export type WeightShareMomentType = (typeof WEIGHT_SHARE_MOMENT_TYPES)[number];

/**
 * 严格白名单脱敏后的体重成果公开快照。
 * 物理隔离于医疗健康摘要：严禁包含任何病历、诊断、化验单、过敏原或主人联系方式。
 */
export interface WeightAchievementSnapshot {
  dogName: string;
  avatarUrl: string | null;
  breedName: string | null;
  momentType: WeightShareMomentType;
  badgeLabel: string;
  headlineValue: string;
  subheadline: string;
  currentWeightKg: number | null;
  startWeightKg: number | null;
  targetWeightKg: number | null;
  changedKg: number | null;
  progressPercent: number | null;
  direction: 'LOSS' | 'GAIN' | null;
  planMode: 'STANDARD' | 'PUPPY_BODY_CONDITION' | null;
  daysElapsed: number | null;
  /** 仅用于海报极简平滑曲线绘制（升序，最多 10 个真实体重数值） */
  curvePoints: number[];
  recordedAt: string;
}

export interface WeightAchievementShareView {
  token: string;
  momentType: WeightShareMomentType;
  availableMoments?: WeightShareMomentType[];
  snapshot: WeightAchievementSnapshot;
  qrCodeUrl: string | null;
  sharePath: string;
  createdAt: string;
}

function round1(val: number): number {
  return Math.round(val * 10) / 10;
}

function formatKgText(val: number): string {
  return `${round1(val).toFixed(1)} kg`;
}

/** 按北京时间（UTC+8）格式化 YYYY-MM-DD，避免 00:00~07:59 跨零点落到前一天 */
function toBeijingDateStr(date: Date): string {
  const bjMs = date.getTime() + 8 * 60 * 60 * 1000;
  return new Date(bjMs).toISOString().slice(0, 10);
}

function normalizeMomentType(value?: string | null): WeightShareMomentType | null {
  const key = String(value || '')
    .trim()
    .toUpperCase();
  if (key === 'DAILY_CHECKIN') return 'DAILY_CHECKIN';
  if (key === 'MILESTONE') return 'MILESTONE';
  if (key === 'GOAL_REACHED') return 'GOAL_REACHED';
  return null;
}

function buildSnapshotFingerprint(s: WeightAchievementSnapshot): string {
  return JSON.stringify([
    s.dogName,
    s.avatarUrl,
    s.breedName,
    s.momentType,
    s.badgeLabel,
    s.headlineValue,
    s.subheadline,
    s.currentWeightKg,
    s.progressPercent,
    s.recordedAt,
    s.curvePoints,
  ]);
}

@Injectable()
export class WeightAchievementShareService {
  private readonly logger = new Logger(WeightAchievementShareService.name);

  constructor(
    private readonly prisma: PrismaService,
    @Inject(DOG_REPOSITORY)
    private readonly dogRepository: DogRepository,
    @Inject(DOG_BREED_REPOSITORY)
    private readonly dogBreedRepository: DogBreedRepository,
    @Optional()
    private readonly miniProgramCodeService?: MiniProgramCodeService,
  ) {}

  async createShare(
    customerId: string,
    dogId: string,
    options?: { momentType?: string | null },
  ): Promise<WeightAchievementShareView> {
    const dog = await this.dogRepository.findById(dogId);
    if (!dog) {
      throw new NotFoundException('Dog not found');
    }
    if (dog.ownerId !== customerId) {
      throw new ForbiddenException('Access denied');
    }

    const [breed, recentRecordsDesc, latestPlan] = await Promise.all([
      dog.breedId ? this.dogBreedRepository.findById(dog.breedId).catch(() => null) : null,
      this.prisma.weightRecord.findMany({
        where: { dogId },
        orderBy: [{ recordDate: 'desc' }, { createdAt: 'desc' }],
        take: 15,
        select: { weightKg: true, recordDate: true },
      }),
      this.prisma.weightGoalPlan.findFirst({
        where: {
          dogId,
          status: {
            in: [
              WeightGoalPlanStatus.ACTIVE,
              WeightGoalPlanStatus.MAINTENANCE,
              WeightGoalPlanStatus.COMPLETED,
            ],
          },
        },
        orderBy: { createdAt: 'desc' },
        select: {
          direction: true,
          planMode: true,
          status: true,
          startWeightKg: true,
          targetWeightKg: true,
          startDate: true,
          completedAt: true,
          lastBcsReviewAt: true,
        },
      }),
    ]);

    const currentWeightKg =
      recentRecordsDesc.length > 0
        ? round1(Number(recentRecordsDesc[0].weightKg))
        : typeof dog.currentWeightKg === 'number' && dog.currentWeightKg > 0
          ? round1(dog.currentWeightKg)
          : null;

    const direction =
      latestPlan?.direction === WeightGoalDirection.LOSS
        ? 'LOSS'
        : latestPlan?.direction === WeightGoalDirection.GAIN
          ? 'GAIN'
          : null;
    const planMode: 'STANDARD' | 'PUPPY_BODY_CONDITION' | null = latestPlan
      ? latestPlan.planMode === 'PUPPY_BODY_CONDITION'
        ? 'PUPPY_BODY_CONDITION'
        : 'STANDARD'
      : null;

    const startWeightKg =
      latestPlan && Number.isFinite(latestPlan.startWeightKg)
        ? round1(latestPlan.startWeightKg)
        : null;
    const targetWeightKg =
      latestPlan &&
      planMode !== 'PUPPY_BODY_CONDITION' &&
      Number.isFinite(latestPlan.targetWeightKg)
        ? round1(latestPlan.targetWeightKg)
        : null;

    // 曲线点：有计划时优先截取计划启动当日及之后的真实记录，防止一年前的旧体重把减重曲线拉成上坡
    let filteredRecords = recentRecordsDesc;
    if (latestPlan?.startDate) {
      const startDayStr = toBeijingDateStr(new Date(latestPlan.startDate));
      const inPlan = recentRecordsDesc.filter(
        (r) => toBeijingDateStr(new Date(r.recordDate)) >= startDayStr,
      );
      if (inPlan.length > 0) {
        filteredRecords = inPlan;
      }
    }

    const curvePoints = filteredRecords
      .slice(0, 10)
      .reverse()
      .map((item) => round1(Number(item.weightKg)))
      .filter((v) => Number.isFinite(v) && v > 0);

    if (
      curvePoints.length < 2 &&
      startWeightKg !== null &&
      currentWeightKg !== null &&
      Math.abs(startWeightKg - currentWeightKg) >= 0.05
    ) {
      curvePoints.splice(0, curvePoints.length, startWeightKg, currentWeightKg);
    } else if (curvePoints.length === 0 && currentWeightKg !== null) {
      curvePoints.push(currentWeightKg);
    }

    let changedKg: number | null = null;
    if (currentWeightKg !== null && startWeightKg !== null) {
      changedKg = round1(currentWeightKg - startWeightKg);
    }

    let progressPercent: number | null = null;
    if (
      planMode === 'STANDARD' &&
      currentWeightKg !== null &&
      startWeightKg !== null &&
      targetWeightKg !== null
    ) {
      const totalNeeded = Math.abs(startWeightKg - targetWeightKg);
      if (totalNeeded <= 0) {
        progressPercent = 100;
      } else {
        const progressed =
          direction === 'LOSS'
            ? startWeightKg - currentWeightKg
            : currentWeightKg - startWeightKg;
        progressPercent = Math.min(100, Math.max(0, Math.round((progressed / totalNeeded) * 100)));
      }
    }

    const now = new Date();
    let daysElapsed: number | null = null;
    if (latestPlan?.startDate) {
      const endMs = (latestPlan.completedAt ?? now).getTime();
      const diffDays = Math.max(
        1,
        Math.round((endMs - new Date(latestPlan.startDate).getTime()) / (24 * 60 * 60 * 1000)),
      );
      daysElapsed = diffDays;
    }

    const isGoalReached =
      latestPlan?.status === WeightGoalPlanStatus.MAINTENANCE ||
      latestPlan?.status === WeightGoalPlanStatus.COMPLETED ||
      (planMode === 'STANDARD' && progressPercent !== null && progressPercent >= 100);

    const hasPositiveDirectionProgress =
      direction === 'LOSS'
        ? changedKg !== null && changedKg <= -0.1
        : direction === 'GAIN'
          ? changedKg !== null && changedKg >= 0.1
          : false;

    const isMilestoneUnlocked =
      isGoalReached ||
      (planMode === 'STANDARD' &&
        progressPercent !== null &&
        progressPercent >= 25 &&
        hasPositiveDirectionProgress) ||
      (planMode === 'PUPPY_BODY_CONDITION' &&
        Boolean(
          latestPlan?.lastBcsReviewAt ||
            (daysElapsed !== null && daysElapsed >= 14),
        ));

    // 真实达成门禁：只解锁真正满足临床进度的卡片，严禁生成虚假达成或反向涨秤海报
    const availableMoments: WeightShareMomentType[] = ['DAILY_CHECKIN'];
    if (isMilestoneUnlocked) {
      availableMoments.push('MILESTONE');
    }
    if (isGoalReached) {
      availableMoments.push('GOAL_REACHED');
    }

    const defaultBestMoment: WeightShareMomentType = isGoalReached
      ? 'GOAL_REACHED'
      : isMilestoneUnlocked
        ? 'MILESTONE'
        : 'DAILY_CHECKIN';

    const requestedMoment = normalizeMomentType(options?.momentType);
    const momentType: WeightShareMomentType =
      requestedMoment && availableMoments.includes(requestedMoment)
        ? requestedMoment
        : defaultBestMoment;

    const { badgeLabel, headlineValue, subheadline } = this.buildMomentCopy({
      momentType,
      currentWeightKg,
      changedKg,
      progressPercent,
      direction,
      planMode,
      daysElapsed,
      isGoalReached,
    });

    const snapshot: WeightAchievementSnapshot = {
      dogName: String(dog.name || '爱犬').trim() || '爱犬',
      avatarUrl: dog.avatarUrl || null,
      breedName: breed?.name || dog.customBreedName || null,
      momentType,
      badgeLabel,
      headlineValue,
      subheadline,
      currentWeightKg,
      startWeightKg,
      targetWeightKg,
      changedKg,
      progressPercent,
      direction,
      planMode,
      daysElapsed,
      curvePoints,
      recordedAt: toBeijingDateStr(
        recentRecordsDesc[0]?.recordDate ? new Date(recentRecordsDesc[0].recordDate) : now,
      ),
    };

    // 幂等复用：若该狗狗同类型最新未撤销分享的快照内容未变（且二维码已就绪或无需生码），直接毫秒级复用
    if (typeof this.prisma.weightAchievementShare?.findFirst === 'function') {
      const existing = await this.prisma.weightAchievementShare.findFirst({
        where: {
          dogId,
          momentType,
          revokedAt: null,
        },
        orderBy: { createdAt: 'desc' },
      });
      if (existing) {
        const existingSnap = this.projectSafeSnapshot(existing.snapshot, existing.momentType);
        const sameContent =
          buildSnapshotFingerprint(existingSnap) === buildSnapshotFingerprint(snapshot);
        if (sameContent && (existing.qrCodeUrl || !this.miniProgramCodeService)) {
          return {
            token: existing.token,
            momentType,
            availableMoments,
            snapshot: existingSnap,
            qrCodeUrl: existing.qrCodeUrl ?? null,
            sharePath: `/pages/weight-goal-plan/share-landing?token=${existing.token}`,
            createdAt: existing.createdAt.toISOString(),
          };
        }
      }
    }

    // 18 字符十六进制 token：加 `ws_` 前缀共 21 字符，满足微信 wxacode scene <= 32 字符硬限制
    const token = randomBytes(9).toString('hex');
    const sharePath = `/pages/weight-goal-plan/share-landing?token=${token}`;

    let qrCodeUrl: string | null = null;
    if (this.miniProgramCodeService) {
      try {
        // 统一指向线上正式版已存在的 pages/home/index 并携带 ws_<token>，
        // 首页检测到 ws_ 前缀后自动无缝跳转至分享落地页，彻底杜绝未发正式版期间扫码报「页面不存在」
        qrCodeUrl = await this.miniProgramCodeService.generateSceneCode({
          scene: `ws_${token}`,
          page: 'pages/home/index',
          fileName: `weight-share-${token}.png`,
          folder: 'weight-share-codes',
          width: 280,
        });
      } catch (err: any) {
        this.logger.warn(
          `[weight-share] 专属小程序码生成失败，尝试回退通用首页码：${err?.message || err}`,
        );
        if (typeof this.miniProgramCodeService.getCodeUrl === 'function') {
          qrCodeUrl = await this.miniProgramCodeService.getCodeUrl().catch(() => null);
        }
      }
    }

    const created = await this.prisma.weightAchievementShare.create({
      data: {
        dogId,
        token,
        momentType,
        snapshot: snapshot as any,
        qrCodeUrl,
        createdBy: customerId,
      },
    });

    return {
      token: created.token,
      momentType,
      availableMoments,
      snapshot,
      qrCodeUrl: created.qrCodeUrl ?? null,
      sharePath,
      createdAt: created.createdAt.toISOString(),
    };
  }

  async getPublicShare(token: string): Promise<WeightAchievementShareView> {
    const cleanToken = String(token || '')
      .trim()
      .replace(/^ws_/, '');
    if (!cleanToken) {
      throw new NotFoundException('分享链接不存在');
    }

    const record = await this.prisma.weightAchievementShare.findUnique({
      where: { token: cleanToken },
    });
    if (!record) {
      throw new NotFoundException('分享链接不存在');
    }
    if (record.revokedAt) {
      throw new GoneException('该体重分享已被主人停止');
    }

    const safeSnapshot = this.projectSafeSnapshot(record.snapshot, record.momentType);

    return {
      token: record.token,
      momentType: safeSnapshot.momentType,
      snapshot: safeSnapshot,
      qrCodeUrl: record.qrCodeUrl ?? null,
      sharePath: `/pages/weight-goal-plan/share-landing?token=${record.token}`,
      createdAt: record.createdAt.toISOString(),
    };
  }

  async revokeShare(customerId: string, dogId: string, token: string): Promise<void> {
    const record = await this.prisma.weightAchievementShare.findUnique({
      where: { token },
    });
    if (!record || record.dogId !== dogId) {
      throw new NotFoundException('分享记录不存在');
    }
    if (record.createdBy !== customerId) {
      throw new ForbiddenException('Access denied');
    }
    if (!record.revokedAt) {
      await this.prisma.weightAchievementShare.update({
        where: { id: record.id },
        data: { revokedAt: new Date() },
      });
    }
  }

  async revokeAllSharesForDog(
    customerId: string,
    dogId: string,
  ): Promise<{ revokedCount: number }> {
    const dog = await this.dogRepository.findById(dogId);
    if (!dog) {
      throw new NotFoundException('Dog not found');
    }
    if (dog.ownerId !== customerId) {
      throw new ForbiddenException('Access denied');
    }
    const result = await this.prisma.weightAchievementShare.updateMany({
      where: {
        dogId,
        revokedAt: null,
      },
      data: {
        revokedAt: new Date(),
      },
    });
    return { revokedCount: Number(result?.count || 0) };
  }

  private projectSafeSnapshot(
    rawInput: unknown,
    fallbackMoment?: string | null,
  ): WeightAchievementSnapshot {
    const raw = (rawInput && typeof rawInput === 'object' ? rawInput : {}) as Partial<WeightAchievementSnapshot>;
    return {
      dogName: String(raw.dogName || '爱犬'),
      avatarUrl: typeof raw.avatarUrl === 'string' ? raw.avatarUrl : null,
      breedName: typeof raw.breedName === 'string' ? raw.breedName : null,
      momentType: normalizeMomentType(raw.momentType || fallbackMoment) ?? 'DAILY_CHECKIN',
      badgeLabel: String(raw.badgeLabel || '体重打卡'),
      headlineValue: String(raw.headlineValue || '--'),
      subheadline: String(raw.subheadline || '科学喂养 · 稳步迈向理想体态'),
      currentWeightKg:
        typeof raw.currentWeightKg === 'number' && Number.isFinite(raw.currentWeightKg)
          ? raw.currentWeightKg
          : null,
      startWeightKg:
        typeof raw.startWeightKg === 'number' && Number.isFinite(raw.startWeightKg)
          ? raw.startWeightKg
          : null,
      targetWeightKg:
        typeof raw.targetWeightKg === 'number' && Number.isFinite(raw.targetWeightKg)
          ? raw.targetWeightKg
          : null,
      changedKg:
        typeof raw.changedKg === 'number' && Number.isFinite(raw.changedKg)
          ? raw.changedKg
          : null,
      progressPercent:
        typeof raw.progressPercent === 'number' && Number.isFinite(raw.progressPercent)
          ? raw.progressPercent
          : null,
      direction: raw.direction === 'LOSS' || raw.direction === 'GAIN' ? raw.direction : null,
      planMode:
        raw.planMode === 'PUPPY_BODY_CONDITION' || raw.planMode === 'STANDARD'
          ? raw.planMode
          : null,
      daysElapsed:
        typeof raw.daysElapsed === 'number' && Number.isFinite(raw.daysElapsed)
          ? raw.daysElapsed
          : null,
      curvePoints: Array.isArray(raw.curvePoints)
        ? raw.curvePoints
            .map((n) => Number(n))
            .filter((n) => Number.isFinite(n) && n > 0)
            .slice(0, 10)
        : [],
      recordedAt: typeof raw.recordedAt === 'string' ? raw.recordedAt : '',
    };
  }

  private buildMomentCopy(params: {
    momentType: WeightShareMomentType;
    currentWeightKg: number | null;
    changedKg: number | null;
    progressPercent: number | null;
    direction: 'LOSS' | 'GAIN' | null;
    planMode: 'STANDARD' | 'PUPPY_BODY_CONDITION' | null;
    daysElapsed: number | null;
    isGoalReached: boolean;
  }): { badgeLabel: string; headlineValue: string; subheadline: string } {
    const {
      momentType,
      currentWeightKg,
      changedKg,
      progressPercent,
      direction,
      planMode,
      daysElapsed,
      isGoalReached,
    } = params;

    if (planMode === 'PUPPY_BODY_CONDITION') {
      if (momentType === 'GOAL_REACHED' && isGoalReached) {
        return {
          badgeLabel: '理想体态达成',
          headlineValue: currentWeightKg !== null ? formatKgText(currentWeightKg) : '体态匀称',
          subheadline: '幼犬正餐足量生长 · 零零食温和控体态达标',
        };
      }
      if (momentType === 'MILESTONE') {
        return {
          badgeLabel: '体态改善打卡',
          headlineValue: currentWeightKg !== null ? formatKgText(currentWeightKg) : '稳步成长',
          subheadline: '生长期正餐足量供应 · 戒掉额外零食稳步匀称',
        };
      }
      return {
        badgeLabel: '幼犬体态打卡',
        headlineValue: currentWeightKg !== null ? formatKgText(currentWeightKg) : '--',
        subheadline: '正餐随生长足量供应 · 远离高卡零食',
      };
    }

    const dirLabel = direction === 'GAIN' ? '增重' : '减重';

    if (momentType === 'GOAL_REACHED' && isGoalReached) {
      const daysPart = daysElapsed ? `历时 ${daysElapsed} 天 · ` : '';
      return {
        badgeLabel: '理想体态达成',
        headlineValue: currentWeightKg !== null ? formatKgText(currentWeightKg) : '圆满达标',
        subheadline: `${daysPart}科学${dirLabel}圆满达标 · 匀速护肌`,
      };
    }

    if (momentType === 'MILESTONE') {
      const hasPositiveChange =
        direction === 'LOSS'
          ? changedKg !== null && changedKg <= -0.1
          : direction === 'GAIN'
            ? changedKg !== null && changedKg >= 0.1
            : false;
      const signedChange = hasPositiveChange
        ? `${changedKg! > 0 ? '+' : ''}${changedKg!.toFixed(1)} kg`
        : currentWeightKg !== null
          ? formatKgText(currentWeightKg)
          : '阶段达成';
      const pct = progressPercent ?? 0;
      const tierBadge =
        pct >= 75 ? '冲刺阶段 75%' : pct >= 50 ? '半程达成' : '阶段达成';
      const subheadline =
        progressPercent !== null && progressPercent >= 25
          ? `已完成${dirLabel}目标 ${progressPercent}% · 科学节奏护肌`
          : '坚持科学记录 · 稳步向理想体态迈进';
      return {
        badgeLabel: tierBadge,
        headlineValue: signedChange,
        subheadline,
      };
    }

    // DAILY_CHECKIN
    return {
      badgeLabel: '体重打卡',
      headlineValue: currentWeightKg !== null ? formatKgText(currentWeightKg) : '--',
      subheadline:
        direction && progressPercent !== null && progressPercent > 0
          ? `今日记录 · 已完成${dirLabel}目标 ${progressPercent}%`
          : '今日记录 · 稳步向理想体态迈进',
    };
  }
}
