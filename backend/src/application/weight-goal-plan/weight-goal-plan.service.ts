import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../infrastructure/prisma.service';
import {
  WeightGoalReminderService,
  resolveWeightGoalTemplateId,
} from '../health/weight-goal-reminder.service';
import {
  DOG_BREED_REPOSITORY,
  DOG_REPOSITORY,
  // ⚠️ 必须从 tokens 文件取，不能从 dog.service 取 ——
  // 那会形成 dog.service ↔ weight-goal-plan.service 的循环 import，
  // 令牌在求值时为 undefined，Nest 启动直接失败。
} from '../dog/repository-tokens';
import type { DogRepository } from '../../domain/dog/dog.repository';
import type { DogBreedRepository } from '../../domain/dog/dog-breed.repository';
import {
  TreatInputMode,
  TreatLevel,
  WeightGoalAdjustmentReason,
  WeightGoalDirection,
  WeightGoalPlanStatus,
} from '../../domain/dog/enums';
import { TREAT_LIMITS } from '../../domain/dog/constants';
import { calculateDogEnergy } from '../../domain/dog/dog-calc.service';
import {
  WeighInOutcome,
  WeightGoalPlanMode,
  applyManualTargetWeight,
  calculateRatePercentPerWeek,
  calculateRerForWeight,
  detectIntensityKey,
  evaluateWeighInOutcome,
  evaluateWeightGainScreening,
  evaluateWeightLossScreening,
  findObservationWindowAnchorRecord,
  isGoalReached,
  resolveAdjustableIntensities,
  resolveCustomFinetuneKcal,
  resolveEstimatedGoalDate,
  resolveIntensityKcal,
  resolveIntensityLevels,
  resolveNextReviewDate,
  resolvePlanSafeguards,
  resolveSuggestedPlan,
  resolveWeighInCycleDays,
  shouldCompleteMaintenance,
  shouldPauseForInactivity,
  shouldSuggestBcsRecheck,
  validateTargetWeightDirection,
  PUPPY_BCS_REVIEW_CYCLE_DAYS,
  RATE_OBSERVATION_MIN_DAYS,
  SENIOR_TARGET_RATE_MAX_PERCENT_PER_WEEK,
  TARGET_RATE_MAX_PERCENT_PER_WEEK,
} from '../../domain/dog/weight-goal-plan';
import { calculateDailyEnergyV2ForDog } from '../../domain/dog/energy-v2';
import { resolveDogProfileStage } from '../../domain/dog/dog-stage.service';
import type { Dog } from '../../domain/dog/dog.entity';
import type { DogBreed } from '../../domain/dog/dog-breed.entity';
import type {
  CreateWeightGoalPlanDto,
  PauseWeightGoalPlanDto,
  PuppyBcsReviewDto,
  RecordWeightReminderSubscribeDto,
  ResolveWeighInDecisionDto,
  UpdateWeightGoalIntensityDto,
  UpdateWeightGoalKcalDto,
  UpdateWeightGoalReminderDto,
  UpdateWeightGoalTargetDto,
} from '../../interfaces/dto/weight-goal-plan/weight-goal-plan.dto';

/**
 * 体重管理计划服务（2026-09-29，阶段 B）
 *
 * 老板原话：不只是给用户一个记录体重的工具，而是真真正正能指导用户
 * **通过饮食增减重的可执行方案**。
 *
 * 全部业务规则都在 `domain/dog/weight-goal-plan.ts`（纯函数、单独测试）。
 * 本服务只负责：取数据 → 调纯函数 → 落库 / 组装返回。
 *
 * 与能量算法的关系（B1-4）：计划处于 ACTIVE / MAINTENANCE 时，
 * 该狗的每日能量目标改用 `plan.currentKcal`；PAUSED 与终态则回落到算法默认输出。
 */

const DAY = 1000 * 60 * 60 * 24;

export interface WeighInPendingFeedbackView extends WeighInOutcome {
  status: 'pending' | 'resolved_info';
  weighInDate?: string;
  weightKg?: number;
}

export interface WeightGoalPlanView {
  id: string;
  dogId: string;
  direction: WeightGoalDirection;
  planMode: WeightGoalPlanMode;
  status: WeightGoalPlanStatus;
  isApplied: boolean;
  intensityKey: string;
  maintenanceKcal: number;
  pendingAdjustment: WeighInPendingFeedbackView | null;
  lastWeighInFeedback: WeighInPendingFeedbackView | null;
  remindEnabled: boolean;
  remindHour: number;
  remindWechatQuota: number;
  remindTemplateId: string | null;
  weighInCycleDays: number;
  startWeightKg: number;
  startBcsScore: number;
  targetWeightKg: number;
  suggestedTargetWeightKg: number;
  currentKcal: number;
  floorKcal: number;
  ceilingKcal: number;
  targetRatePercentPerWeek: number;
  startDate: string;
  estimatedGoalDate: string | null;
  nextReviewDate: string | null;
  lastWeighInDate: string | null;
  lastRatePercentPerWeek: number | null;
  pausedReason: string | null;
  maintenanceStartedAt: string | null;
  lastEnergyAdjustedAt: string | null;
  lastBcsReviewAt: string | null;
  daysInMaintenance: number | null;
  needsBcsRecheck: boolean;
  isSenior: boolean;

  /** 当下体重（来自档案或最近称重） */
  currentWeightKg: number;
  /** 朝目标已经走完的量（公斤，正数） */
  changedKg: number;
  /** 距离目标还差多少（公斤，正数） */
  remainingKg: number;
  /** 进度百分比 0-100 */
  progressPercent: number;
  /** 目标是否已达成 */
  goalReached: boolean;

  intensity: { key: string; label: string; factor: number };
  /** 可选力度档位（安全边界内三档均可选） */
  availableIntensities: Array<{ key: string; label: string; kcal: number; allowed: boolean }>;
  /** 给顾客看的提示（不拦截，只是说明） */
  notes: string[];
}

export interface WeightGoalSuggestionView {
  direction: WeightGoalDirection;
  planMode: WeightGoalPlanMode;
  currentWeightKg: number;
  bcsScore: number;
  targetWeightKg: number;
  suggestedTargetWeightKg: number;
  stagedTargetWeightKg: number | null;
  recommendedIntensityKey: string;
  isSenior: boolean;
  isLargeOrGiantPuppy: boolean;
  currentKcal: number;
  floorKcal: number;
  ceilingKcal: number;
  targetRatePercentPerWeek: number;
  estimatedGoalDate: string | null;
  /** 增重方向或减重方向均支持对应健康排查 */
  requiresScreening: boolean;
  screeningQuestions: Array<{ key: string; title: string }>;
  notes: string[];
}

// ==================== 管理后台视图（B3） ====================

export interface AdminWeightGoalPlanListItem {
  id: string;
  dogId: string;
  dogName: string;
  breedName: string | null;
  ownerNickname: string | null;
  ownerPhone: string | null;
  direction: WeightGoalDirection;
  planMode: WeightGoalPlanMode;
  status: WeightGoalPlanStatus;
  startWeightKg: number;
  /** 与顾客端同一口径：取最近一次称重，没有记录才退回档案值 */
  currentWeightKg: number;
  targetWeightKg: number;
  startBcsScore: number;
  currentKcal: number;
  progressPercent: number;
  goalReached: boolean;
  targetRatePercentPerWeek: number;
  lastRatePercentPerWeek: number | null;
  hasPendingAdjustment: boolean;
  isSenior?: boolean;
  startDate: string;
  lastWeighInDate: string | null;
  lastBcsReviewAt?: string | null;
  nextReviewDate: string | null;
  createdAt: string;
}

export interface AdminWeightGoalPlanDetail extends AdminWeightGoalPlanListItem {
  dog: {
    id: string;
    name: string;
    breedName: string | null;
    birthday: string | null;
    bcsScore: number | null;
    activityLevel: string | null;
  };
  owner: { id: string; nickname: string | null; phone: string | null };
  suggestedTargetWeightKg: number;
  floorKcal: number;
  ceilingKcal: number;
  estimatedGoalDate: string | null;
  pausedReason: string | null;
  maintenanceStartedAt: string | null;
  completedAt: string | null;
  cancelledAt: string | null;
  pendingAdjustment: WeighInPendingFeedbackView | null;
  adjustments: Array<{
    id: string;
    reason: string;
    energyBefore: number;
    energyAfter: number;
    ratePercentPerWeek: number | null;
    weightKg: number | null;
    note: string | null;
    createdAt: string;
  }>;
}

@Injectable()
export class WeightGoalPlanService {
  private readonly logger = new Logger(WeightGoalPlanService.name);

  constructor(
    private readonly prisma: PrismaService,
    @Inject(DOG_REPOSITORY)
    private readonly dogRepository: DogRepository,
    @Inject(DOG_BREED_REPOSITORY)
    private readonly dogBreedRepository: DogBreedRepository,
    @Optional()
    private readonly reminderService?: WeightGoalReminderService,
  ) {}

  private async resolveRemindTemplateId(): Promise<string | null> {
    if (this.reminderService?.resolveTemplateId) {
      return this.reminderService.resolveTemplateId().catch(() => null);
    }
    return resolveWeightGoalTemplateId(this.prisma).catch(() => null);
  }

  // ==================== 数据准备 ====================

  private async loadDog(
    dogId: string,
    customerId?: string,
  ): Promise<{
    dog: Dog;
    breed: DogBreed | null;
    maintenanceKcal: number;
    lifeStage: 'PUPPY' | 'ADULT' | 'SENIOR' | 'PREGNANCY' | 'LACTATION';
    isLargeOrGiantPuppy: boolean;
  }> {
    const dog = await this.dogRepository.findById(dogId);
    if (!dog) {
      throw new NotFoundException('Dog not found');
    }
    if (customerId && dog.ownerId !== customerId) {
      throw new ForbiddenException('Access denied');
    }

    const breed = await this.dogBreedRepository.findById(dog.breedId);
    const stage = resolveDogProfileStage(dog, breed);
    // 统一使用全天总热量毛值（正餐 + 零食），彻底消除与下游 applyActivePlanOverride 的零食二次扣减；
    // 幼犬阶段与 calculateDogEnergy 保持完全同源（确保控体态模式跨页热量分毫不差）
    let grossMaintenanceKcal: number;
    if (stage.energyStage === 'PUPPY') {
      const calc = calculateDogEnergy(dog, undefined, breed, false);
      grossMaintenanceKcal = Math.round(
        calc.finalFoodKcal + (calc.treatDeduction || 0),
      );
    } else {
      const energy = calculateDailyEnergyV2ForDog(dog, breed);
      grossMaintenanceKcal = Math.round(
        energy.dailyEnergyKcal + (energy.treatDeduction || 0),
      );
    }
    const isLargeOrGiantPuppy =
      stage.energyStage === 'PUPPY' &&
      (stage.sizeClass === 'LARGE' || stage.sizeClass === 'GIANT');

    return {
      dog,
      breed,
      maintenanceKcal: grossMaintenanceKcal,
      lifeStage: stage.energyStage,
      isLargeOrGiantPuppy,
    };
  }

  /** 当前未结束的计划（ACTIVE / PAUSED / MAINTENANCE） */
  private async findOpenPlan(dogId: string) {
    return this.prisma.weightGoalPlan.findFirst({
      where: {
        dogId,
        status: {
          in: [
            WeightGoalPlanStatus.ACTIVE,
            WeightGoalPlanStatus.PAUSED,
            WeightGoalPlanStatus.MAINTENANCE,
          ],
        },
      },
      orderBy: { createdAt: 'desc' },
    });
  }

  /**
   * 卡片上「当前体重」该用哪个值。
   *
   * 优先取**最近一次称重记录**，而不是档案里的 `currentWeightKg`。
   *
   * 原因（2026-09-29 冒烟测出来的真实缺陷）：记体重时「同时更新档案当前体重」
   * 是个**可选开关**，顾客不同步时档案就还是旧值。于是出现自相矛盾 ——
   * 计划已经按称重记录转成了维持期，卡片却把旧体重当成当前值，
   * `goalReached` 也跟着算成 false。
   *
   * 状态流转（applyWeighIn）本来就是按称重记录判定的，展示口径必须跟它一致。
   */
  private async resolveDisplayWeight(
    dogId: string,
    profileWeightKg: number,
  ): Promise<number> {
    const latest = await this.prisma.weightRecord.findFirst({
      where: { dogId },
      orderBy: [{ recordDate: 'desc' }, { createdAt: 'desc' }],
      select: { weightKg: true },
    });
    return latest?.weightKg ?? profileWeightKg;
  }

  // ==================== 系统建议（不落库） ====================

  async getSuggestion(
    customerId: string,
    dogId: string,
    forcedDirection?: WeightGoalDirection | null,
  ): Promise<WeightGoalSuggestionView | null> {
    const { dog, maintenanceKcal, lifeStage, isLargeOrGiantPuppy } =
      await this.loadDog(dogId, customerId);
    const displayWeight = await this.resolveDisplayWeight(dogId, dog.currentWeightKg);

    const suggestion = resolveSuggestedPlan({
      currentWeightKg: displayWeight,
      bcsScore: dog.bcsScore,
      ownerIdealWeightKg: null,
      maintenanceKcal,
      lifeStage,
      isLargeOrGiantPuppy,
      // 顾客坚持的方向（定制页「我还是想增重/减重」）：只在体况理想、
      // 系统本来不给建议时生效，见 resolveSuggestedPlan 里的边界说明
      forcedDirection: forcedDirection ?? null,
    });

    if (!suggestion) {
      return null;
    }

    return {
      direction: suggestion.direction,
      planMode: suggestion.planMode,
      currentWeightKg: displayWeight,
      bcsScore: dog.bcsScore,
      targetWeightKg: suggestion.targetWeightKg,
      suggestedTargetWeightKg: suggestion.targetWeightKg,
      stagedTargetWeightKg: suggestion.stagedTargetWeightKg,
      recommendedIntensityKey: suggestion.recommendedIntensityKey,
      isSenior: lifeStage === 'SENIOR',
      isLargeOrGiantPuppy,
      currentKcal: suggestion.startKcal,
      floorKcal: suggestion.floorKcal,
      ceilingKcal: suggestion.ceilingKcal,
      targetRatePercentPerWeek: suggestion.targetRatePercentPerWeek,
      estimatedGoalDate: suggestion.estimatedGoalDate
        ? suggestion.estimatedGoalDate.toISOString()
        : null,
      requiresScreening: suggestion.direction === WeightGoalDirection.GAIN,
      screeningQuestions: [],
      notes: suggestion.notes,
    };
  }

  async isReproductionStage(
    customerId: string,
    dogId: string,
  ): Promise<boolean> {
    const { lifeStage } = await this.loadDog(dogId, customerId);
    return lifeStage === 'PREGNANCY' || lifeStage === 'LACTATION';
  }

  // ==================== 建计划 ====================

  async createPlan(
    customerId: string,
    dogId: string,
    dto: CreateWeightGoalPlanDto,
  ): Promise<WeightGoalPlanView> {
    const { dog, maintenanceKcal, lifeStage, isLargeOrGiantPuppy } =
      await this.loadDog(dogId, customerId);

    const existing = await this.findOpenPlan(dogId);
    if (existing) {
      throw new ConflictException('这只狗狗已经有一个进行中的计划了');
    }

    if (lifeStage === 'PREGNANCY' || lifeStage === 'LACTATION') {
      throw new BadRequestException(
        '怀孕或哺乳期需优先保障母犬与幼崽营养，暂不支持开启增减重计划',
      );
    }

    const forcedDirection =
      dto.direction === 'LOSS'
        ? WeightGoalDirection.LOSS
        : dto.direction === 'GAIN'
          ? WeightGoalDirection.GAIN
          : null;

    const displayWeight = await this.resolveDisplayWeight(dogId, dog.currentWeightKg);
    const suggestion = resolveSuggestedPlan({
      currentWeightKg: displayWeight,
      bcsScore: dog.bcsScore,
      ownerIdealWeightKg: null,
      maintenanceKcal,
      lifeStage,
      isLargeOrGiantPuppy,
      forcedDirection,
    });

    if (!suggestion) {
      throw new BadRequestException(
        '当前体况属于理想区间，请选择减重或增重方向后开启计划',
      );
    }

    const now = new Date();
    const isApplied = dto.isApplied ?? true;

    // 幼犬温和控体态模式（不减正餐、只砍零食、每 14 天肋骨复评）
    if (suggestion.planMode === 'PUPPY_BODY_CONDITION') {
      try {
        const plan = await this.prisma.weightGoalPlan.create({
          data: {
            dogId,
            direction: WeightGoalDirection.LOSS,
            planMode: 'PUPPY_BODY_CONDITION',
            status: WeightGoalPlanStatus.ACTIVE,
            isApplied,
            intensityKey: 'STANDARD',
            startWeightKg: dog.currentWeightKg,
            startBcsScore: dog.bcsScore,
            targetWeightKg: dog.currentWeightKg,
            suggestedTargetWeightKg: dog.currentWeightKg,
            currentKcal: maintenanceKcal,
            floorKcal: maintenanceKcal,
            ceilingKcal: maintenanceKcal,
            targetRatePercentPerWeek: 0,
            startDate: now,
            estimatedGoalDate: null,
            nextReviewDate: new Date(
              now.getTime() + PUPPY_BCS_REVIEW_CYCLE_DAYS * DAY,
            ),
            lastWeighInDate: now,
            lastBcsReviewAt: now,
          },
        });
        return this.toView(
          plan,
          await this.resolveDisplayWeight(dogId, dog.currentWeightKg),
          [],
          maintenanceKcal,
          { isSenior: false, bcsConfirmedWeightKg: dog.bcsConfirmedWeightKg },
        );
      } catch (error: any) {
        if (error?.code === 'P2002') {
          throw new ConflictException('这只狗狗已经有一个进行中的计划了');
        }
        throw error;
      }
    }

    // 增重必须先过排查：前 3 项任一为「是」→ 先就医，不进方案
    if (suggestion.direction === WeightGoalDirection.GAIN) {
      const screening = evaluateWeightGainScreening(dto.screening ?? {});
      if (screening.needsVet) {
        throw new BadRequestException(
          `出现需要先就医的情况：${screening.dangerReasons.join('；')}。` +
            '请先带狗狗去兽医排查，确认健康后再回来制定增重计划。',
        );
      }
    }

    // 减重前 3 题临床快筛（如前端传入则校验）
    let lossHasChronicCondition = false;
    if (
      suggestion.direction === WeightGoalDirection.LOSS &&
      dto.screening &&
      Object.keys(dto.screening).length > 0
    ) {
      const lossScreen = evaluateWeightLossScreening(dto.screening);
      if (lossScreen.needsVet) {
        throw new BadRequestException(
          `出现需要先就医排查的信号：${lossScreen.dangerReasons.join('；')}。请先带狗狗去兽医确认原因后再控重。`,
        );
      }
      lossHasChronicCondition = lossScreen.hasChronicCondition;
    }

    // 顾客显式填写的目标体重：严格校验方向（减重必须 < 当前体重，增重必须 > 当前体重）
    const hasExplicitTarget =
      typeof dto.targetWeightKg === 'number' && dto.targetWeightKg > 0;
    if (hasExplicitTarget) {
      const dirErr = validateTargetWeightDirection(
        suggestion.direction,
        dog.currentWeightKg,
        dto.targetWeightKg!,
      );
      if (dirErr) {
        throw new BadRequestException(dirErr);
      }
    }

    // 目标体重：顾客传了就用顾客的，否则用系统建议
    const target = hasExplicitTarget
      ? dto.targetWeightKg!
      : suggestion.targetWeightKg;

    const manual = applyManualTargetWeight({
      direction: suggestion.direction,
      newTargetWeightKg: target,
      suggestedTargetWeightKg: suggestion.targetWeightKg,
      currentWeightKg: dog.currentWeightKg,
      maintenanceKcal,
    });
    if (!manual) {
      throw new BadRequestException('目标体重不合法');
    }

    // 大/巨型偏瘦幼犬增重锁定标准温和档（防激进催肥伤骨骼）；老年犬或慢病犬默认温和档
    let requestedIntensity = dto.intensity;
    if (
      suggestion.direction === WeightGoalDirection.GAIN &&
      isLargeOrGiantPuppy
    ) {
      requestedIntensity = 'STANDARD';
    } else if (
      suggestion.direction === WeightGoalDirection.LOSS &&
      !requestedIntensity &&
      (lifeStage === 'SENIOR' || lossHasChronicCondition)
    ) {
      requestedIntensity = 'GENTLE';
    }

    const intensity = resolveIntensityKcal({
      direction: suggestion.direction,
      intensity: requestedIntensity,
      targetWeightKg: manual.targetWeightKg,
      maintenanceKcal,
    });

    // 起步能量夹进安全区间（顾客选的档位理论上都在区间内，夹一次兜底）
    const startKcal = Math.min(
      Math.max(intensity.kcal, manual.floorKcal),
      manual.ceilingKcal,
    );

    try {
      const plan = await this.prisma.weightGoalPlan.create({
        data: {
          dogId,
          direction: suggestion.direction,
          planMode: 'STANDARD',
          status: WeightGoalPlanStatus.ACTIVE,
          isApplied,
          intensityKey: intensity.key,
          startWeightKg: dog.currentWeightKg,
          startBcsScore: dog.bcsScore,
          targetWeightKg: manual.targetWeightKg,
          suggestedTargetWeightKg: suggestion.targetWeightKg,
          currentKcal: startKcal,
          floorKcal: manual.floorKcal,
          ceilingKcal: manual.ceilingKcal,
          targetRatePercentPerWeek: suggestion.targetRatePercentPerWeek,
          startDate: now,
          estimatedGoalDate: resolveEstimatedGoalDate({
            currentWeightKg: dog.currentWeightKg,
            targetWeightKg: manual.targetWeightKg,
            targetRatePercentPerWeek: suggestion.targetRatePercentPerWeek,
            startDate: now,
          }),
          nextReviewDate: resolveNextReviewDate({ from: now, onTrack: false }),
          lastWeighInDate: null,
          lastEnergyAdjustedAt: now,
        },
      });

      return this.toView(
        plan,
        await this.resolveDisplayWeight(dogId, dog.currentWeightKg),
        [...suggestion.notes, ...manual.notes],
        maintenanceKcal,
        {
          isSenior: lifeStage === 'SENIOR',
          bcsConfirmedWeightKg: dog.bcsConfirmedWeightKg,
        },
      );
    } catch (error: any) {
      // 部分唯一索引兜底：并发建计划时第二个请求会撞 P2002
      if (error?.code === 'P2002') {
        throw new ConflictException('这只狗狗已经有一个进行中的计划了');
      }
      throw error;
    }
  }

  // ==================== 查当前计划 ====================

  async getCurrentPlan(
    customerId: string,
    dogId: string,
  ): Promise<WeightGoalPlanView | null> {
    const { dog, maintenanceKcal, lifeStage } = await this.loadDog(dogId, customerId);
    const plan = await this.findOpenPlan(dogId);
    if (!plan) {
      return null;
    }
    return this.toView(
      plan,
      await this.resolveDisplayWeight(dogId, dog.currentWeightKg),
      [],
      maintenanceKcal,
      {
        isSenior: lifeStage === 'SENIOR',
        bcsConfirmedWeightKg: dog.bcsConfirmedWeightKg,
      },
    );
  }

  /** 调整历史（供后台与「计划调整记录」展示） */
  async getAdjustments(customerId: string, dogId: string) {
    await this.loadDog(dogId, customerId);
    const plan = await this.findOpenPlan(dogId);
    if (!plan) {
      return [];
    }

    const rows = await this.prisma.weightGoalPlanAdjustment.findMany({
      where: { planId: plan.id },
      orderBy: { createdAt: 'desc' },
    });

    return rows.map((row) => ({
      id: row.id,
      reason: row.reason,
      energyBefore: row.energyBefore,
      energyAfter: row.energyAfter,
      ratePercentPerWeek: row.ratePercentPerWeek,
      weightKg: row.weightKg,
      note: row.note,
      createdAt: row.createdAt.toISOString(),
    }));
  }

  // ==================== 改目标体重 ====================

  async updateTargetWeight(
    customerId: string,
    dogId: string,
    dto: UpdateWeightGoalTargetDto,
  ): Promise<WeightGoalPlanView> {
    const { dog, maintenanceKcal, lifeStage } = await this.loadDog(dogId, customerId);
    const plan = await this.requireOpenPlan(dogId);
    if ((plan.planMode ?? 'STANDARD') === 'PUPPY_BODY_CONDITION') {
      throw new BadRequestException(
        '幼犬温和控体态模式自动跟随生长期全量热量，不支持手动修改目标体重',
      );
    }
    const direction = plan.direction as WeightGoalDirection;

    if ((plan.planMode ?? 'STANDARD') !== 'PUPPY_BODY_CONDITION') {
      const displayWeight = await this.resolveDisplayWeight(dogId, dog.currentWeightKg);
      const dirErr = validateTargetWeightDirection(direction, displayWeight, dto.targetWeightKg);
      if (dirErr) {
        throw new BadRequestException(dirErr);
      }
    }

    const manual = applyManualTargetWeight({
      direction,
      newTargetWeightKg: dto.targetWeightKg,
      suggestedTargetWeightKg: plan.suggestedTargetWeightKg,
      currentWeightKg: dog.currentWeightKg,
      maintenanceKcal,
    });
    if (!manual) {
      throw new BadRequestException('目标体重不合法');
    }

    const nextKcal = manual.kcal;
    const levels = resolveIntensityLevels(direction).map((level) => ({
      level,
      kcal: resolveIntensityKcal({
        direction,
        intensity: level.key,
        targetWeightKg: manual.targetWeightKg,
        maintenanceKcal,
      }).kcal,
    }));
    const nextKey = detectIntensityKey({ currentKcal: nextKcal, levelKcal: levels });
    const now = new Date();

    const updated = await this.prisma.$transaction(async (tx) => {
      await tx.weightGoalPlanAdjustment.create({
        data: {
          planId: plan.id,
          reason: WeightGoalAdjustmentReason.MANUAL,
          energyBefore: plan.currentKcal,
          energyAfter: nextKcal,
          weightKg: dog.currentWeightKg,
          note: `顾客把目标体重从 ${plan.targetWeightKg}kg 改为 ${manual.targetWeightKg}kg`,
        },
      });

      return tx.weightGoalPlan.update({
        where: { id: plan.id },
        data: {
          targetWeightKg: manual.targetWeightKg,
          currentKcal: nextKcal,
          intensityKey: nextKey,
          floorKcal: manual.floorKcal,
          ceilingKcal: manual.ceilingKcal,
          ...(nextKcal !== plan.currentKcal ? { lastEnergyAdjustedAt: now } : {}),
          estimatedGoalDate: resolveEstimatedGoalDate({
            currentWeightKg: dog.currentWeightKg,
            targetWeightKg: manual.targetWeightKg,
            targetRatePercentPerWeek: plan.targetRatePercentPerWeek,
            startDate: now,
          }),
        },
      });
    });

    return this.toView(
      updated,
      await this.resolveDisplayWeight(dogId, dog.currentWeightKg),
      manual.notes,
      maintenanceKcal,
      { isSenior: lifeStage === 'SENIOR', bcsConfirmedWeightKg: dog.bcsConfirmedWeightKg },
    );
  }

  // ==================== 全站总开关 & 自由调热量（第 8.2 / 8.3 条） ====================

  async setApplied(
    customerId: string,
    dogId: string,
    applied: boolean,
  ): Promise<WeightGoalPlanView> {
    const { dog, maintenanceKcal, lifeStage } = await this.loadDog(dogId, customerId);
    const plan = await this.requireOpenPlan(dogId);

    if (applied && plan.status === WeightGoalPlanStatus.PAUSED) {
      throw new BadRequestException('当前计划处于暂停状态，请先恢复计划后再开启全站覆盖');
    }

    const updated = await this.prisma.$transaction(async (tx) => {
      if (Boolean(plan.isApplied) !== applied) {
        await tx.weightGoalPlanAdjustment.create({
          data: {
            planId: plan.id,
            reason: applied
              ? WeightGoalAdjustmentReason.RESUMED
              : WeightGoalAdjustmentReason.MANUAL,
            energyBefore: plan.currentKcal,
            energyAfter: plan.currentKcal,
            weightKg: dog.currentWeightKg,
            note: applied
              ? '开启全站热量覆盖（喂食规划、DIY、鲜食下单默认采用计划热量）'
              : '暂停全站热量覆盖（暂时恢复档案原维持热量）',
          },
        });
      }

      return tx.weightGoalPlan.update({
        where: { id: plan.id },
        data: { isApplied: applied },
      });
    });

    return this.toView(
      updated,
      await this.resolveDisplayWeight(dogId, dog.currentWeightKg),
      [],
      maintenanceKcal,
      { isSenior: lifeStage === 'SENIOR', bcsConfirmedWeightKg: dog.bcsConfirmedWeightKg },
    );
  }

  async updateIntensity(
    customerId: string,
    dogId: string,
    dto: UpdateWeightGoalIntensityDto,
  ): Promise<WeightGoalPlanView> {
    const { dog, maintenanceKcal, lifeStage } = await this.loadDog(dogId, customerId);
    const plan = await this.requireOpenPlan(dogId);
    if ((plan.planMode ?? 'STANDARD') === 'PUPPY_BODY_CONDITION') {
      throw new BadRequestException(
        '幼犬温和控体态模式自动跟随生长期全量热量，不支持手动修改热量档位',
      );
    }

    const next = resolveIntensityKcal({
      direction: plan.direction as WeightGoalDirection,
      intensity: dto.intensity,
      targetWeightKg: plan.targetWeightKg,
      maintenanceKcal,
    });
    const clampedKcal = Math.min(
      Math.max(next.kcal, plan.floorKcal),
      plan.ceilingKcal,
    );

    const updated = await this.prisma.$transaction(async (tx) => {
      await tx.weightGoalPlanAdjustment.create({
        data: {
          planId: plan.id,
          reason: WeightGoalAdjustmentReason.MANUAL,
          energyBefore: plan.currentKcal,
          energyAfter: clampedKcal,
          weightKg: dog.currentWeightKg,
          note: `顾客把力度调整为「${next.label}」`,
        },
      });

      return tx.weightGoalPlan.update({
        where: { id: plan.id },
        data: {
          currentKcal: clampedKcal,
          intensityKey: next.key,
          lastEnergyAdjustedAt: new Date(),
          pendingAdjustment: Prisma.DbNull,
        },
      });
    });

    return this.toView(
      updated,
      await this.resolveDisplayWeight(dogId, dog.currentWeightKg),
      [],
      maintenanceKcal,
      { isSenior: lifeStage === 'SENIOR', bcsConfirmedWeightKg: dog.bcsConfirmedWeightKg },
    );
  }

  async updateCustomKcal(
    customerId: string,
    dogId: string,
    dto: UpdateWeightGoalKcalDto,
  ): Promise<WeightGoalPlanView> {
    const { dog, maintenanceKcal, lifeStage } = await this.loadDog(dogId, customerId);
    const plan = await this.requireOpenPlan(dogId);
    if ((plan.planMode ?? 'STANDARD') === 'PUPPY_BODY_CONDITION') {
      throw new BadRequestException(
        '幼犬温和控体态模式自动跟随生长期全量热量，不支持手动微调热量',
      );
    }
    const direction = plan.direction as WeightGoalDirection;

    const levels = resolveIntensityLevels(direction).map((level) => ({
      level,
      kcal: resolveIntensityKcal({
        direction,
        intensity: level.key,
        targetWeightKg: plan.targetWeightKg,
        maintenanceKcal,
      }).kcal,
    }));

    let nextKcal = plan.currentKcal;
    const notes: string[] = [];

    if (dto.intensity && dto.intensity !== 'CUSTOM') {
      const picked = resolveIntensityKcal({
        direction,
        intensity: dto.intensity,
        targetWeightKg: plan.targetWeightKg,
        maintenanceKcal,
      });
      nextKcal = Math.min(Math.max(picked.kcal, plan.floorKcal), plan.ceilingKcal);
    } else if (typeof dto.stepDeltaPct === 'number' && Number.isFinite(dto.stepDeltaPct)) {
      const nudged = resolveCustomFinetuneKcal({
        currentKcal: plan.currentKcal,
        stepDeltaPct: dto.stepDeltaPct,
        floorKcal: plan.floorKcal,
        ceilingKcal: plan.ceilingKcal,
      });
      nextKcal = nudged.nextKcal;
      if (nudged.hitFloor) {
        notes.push(`已达安全热量下限 ${plan.floorKcal} kcal/天，无法继续下调`);
      } else if (nudged.hitCeiling) {
        notes.push(`已达安全热量上限 ${plan.ceilingKcal} kcal/天，无法继续上调`);
      }
    } else if (typeof dto.targetKcal === 'number' && Number.isFinite(dto.targetKcal)) {
      const rounded = Math.round(dto.targetKcal);
      nextKcal = Math.min(Math.max(rounded, plan.floorKcal), plan.ceilingKcal);
      if (nextKcal !== rounded) {
        notes.push(`热量已安全调整为边界值 ${nextKcal} kcal/天`);
      }
    } else {
      throw new BadRequestException('请提供要调整的档位或热量数值');
    }

    const intensityKey = detectIntensityKey({ currentKcal: nextKcal, levelKcal: levels });

    const updated = await this.prisma.$transaction(async (tx) => {
      if (nextKcal !== plan.currentKcal || plan.intensityKey !== intensityKey) {
        await tx.weightGoalPlanAdjustment.create({
          data: {
            planId: plan.id,
            reason:
              intensityKey === 'CUSTOM'
                ? WeightGoalAdjustmentReason.MANUAL_FINETUNE
                : WeightGoalAdjustmentReason.MANUAL,
            energyBefore: plan.currentKcal,
            energyAfter: nextKcal,
            weightKg: dog.currentWeightKg,
            note: `顾客调整每日目标热量：${plan.currentKcal} → ${nextKcal} kcal`,
          },
        });
      }

      return tx.weightGoalPlan.update({
        where: { id: plan.id },
        data: {
          currentKcal: nextKcal,
          intensityKey,
          ...(nextKcal !== plan.currentKcal
            ? { lastEnergyAdjustedAt: new Date() }
            : {}),
          pendingAdjustment: Prisma.DbNull,
        },
      });
    });

    return this.toView(
      updated,
      await this.resolveDisplayWeight(dogId, dog.currentWeightKg),
      notes,
      maintenanceKcal,
      { isSenior: lifeStage === 'SENIOR', bcsConfirmedWeightKg: dog.bcsConfirmedWeightKg },
    );
  }

  // ==================== 称重建议确认（第 8.4 条） & 提醒设置（第 8.7 条） ====================

  async resolveWeighInDecision(
    customerId: string,
    dogId: string,
    dto: ResolveWeighInDecisionDto,
  ): Promise<WeightGoalPlanView> {
    const { dog, maintenanceKcal, lifeStage } = await this.loadDog(dogId, customerId);
    const plan = await this.requireOpenPlan(dogId);
    const pending = this.parseFeedback(plan.pendingAdjustment);
    const viewExtra = {
      isSenior: lifeStage === 'SENIOR',
      bcsConfirmedWeightKg: dog.bcsConfirmedWeightKg,
    };

    if (dto.decision === 'KEEP') {
      const updated = await this.prisma.weightGoalPlan.update({
        where: { id: plan.id },
        data: {
          pendingAdjustment: Prisma.DbNull,
          nextReviewDate: resolveNextReviewDate({ from: new Date(), onTrack: true }),
        },
      });
      return this.toView(
        updated,
        await this.resolveDisplayWeight(dogId, dog.currentWeightKg),
        [],
        maintenanceKcal,
        viewExtra,
      );
    }

    if (dto.decision === 'FINETUNE') {
      return this.updateCustomKcal(customerId, dogId, {
        intensity: dto.intensity,
        stepDeltaPct: dto.stepDeltaPct,
        targetKcal: dto.targetKcal,
      });
    }

    // ACCEPT
    if (!pending || pending.status !== 'pending') {
      return this.toView(
        plan,
        await this.resolveDisplayWeight(dogId, dog.currentWeightKg),
        [],
        maintenanceKcal,
        viewExtra,
      );
    }

    const now = new Date();
    const nextKcal = Number(pending.suggestedKcal) || plan.currentKcal;
    const enteringMaintenance =
      pending.suggestedStatus === 'MAINTENANCE' &&
      plan.status !== WeightGoalPlanStatus.MAINTENANCE;
    const direction = plan.direction as WeightGoalDirection;
    const levels = resolveIntensityLevels(direction).map((level) => ({
      level,
      kcal: resolveIntensityKcal({
        direction,
        intensity: level.key,
        targetWeightKg: plan.targetWeightKg,
        maintenanceKcal,
      }).kcal,
    }));
    const nextIntensityKey = detectIntensityKey({ currentKcal: nextKcal, levelKcal: levels });

    const updated = await this.prisma.$transaction(async (tx) => {
      await tx.weightGoalPlanAdjustment.create({
        data: {
          planId: plan.id,
          reason:
            (pending.reason as WeightGoalAdjustmentReason) ??
            WeightGoalAdjustmentReason.MANUAL,
          energyBefore: plan.currentKcal,
          energyAfter: nextKcal,
          ratePercentPerWeek: pending.ratePercentPerWeek ?? null,
          weightKg: pending.weightKg ?? dog.currentWeightKg,
          note: pending.summary || `顾客采用系统建议：${plan.currentKcal} → ${nextKcal} kcal`,
        },
      });

      return tx.weightGoalPlan.update({
        where: { id: plan.id },
        data: {
          currentKcal: nextKcal,
          intensityKey: nextIntensityKey,
          lastEnergyAdjustedAt: now,
          status: enteringMaintenance ? WeightGoalPlanStatus.MAINTENANCE : plan.status,
          ...(enteringMaintenance
            ? { maintenanceStartedAt: now }
            : {}),
          nextReviewDate: enteringMaintenance
            ? new Date(now.getTime() + 15 * DAY)
            : resolveNextReviewDate({ from: now, onTrack: pending.onTrack }),
          pendingAdjustment: Prisma.DbNull,
        },
      });
    });

    return this.toView(
      updated,
      await this.resolveDisplayWeight(dogId, dog.currentWeightKg),
      [],
      maintenanceKcal,
      viewExtra,
    );
  }

  async updateReminderSettings(
    customerId: string,
    dogId: string,
    dto: UpdateWeightGoalReminderDto,
  ): Promise<WeightGoalPlanView> {
    const { dog, maintenanceKcal, lifeStage } = await this.loadDog(dogId, customerId);
    const plan = await this.requireOpenPlan(dogId);
    const hour =
      typeof dto.hour === 'number' && Number.isFinite(dto.hour)
        ? Math.min(23, Math.max(0, Math.round(dto.hour)))
        : (plan.remindHour ?? 9);

    const updated = await this.prisma.weightGoalPlan.update({
      where: { id: plan.id },
      data: {
        remindEnabled: Boolean(dto.enabled),
        remindHour: hour,
      },
    });

    return this.toView(
      updated,
      await this.resolveDisplayWeight(dogId, dog.currentWeightKg),
      [],
      maintenanceKcal,
      { isSenior: lifeStage === 'SENIOR', bcsConfirmedWeightKg: dog.bcsConfirmedWeightKg },
    );
  }

  async recordWechatSubscribe(
    customerId: string,
    dogId: string,
    dto: RecordWeightReminderSubscribeDto,
  ): Promise<WeightGoalPlanView> {
    const { dog, maintenanceKcal, lifeStage } = await this.loadDog(dogId, customerId);
    const plan = await this.requireOpenPlan(dogId);
    const nextQuota = dto.accepted
      ? Number(plan.remindWechatQuota ?? 0) + 1
      : Number(plan.remindWechatQuota ?? 0);

    const updated = await this.prisma.weightGoalPlan.update({
      where: { id: plan.id },
      data: {
        remindWechatQuota: nextQuota,
        ...(dto.accepted ? { remindEnabled: true } : {}),
      },
    });

    return this.toView(
      updated,
      await this.resolveDisplayWeight(dogId, dog.currentWeightKg),
      [],
      maintenanceKcal,
      { isSenior: lifeStage === 'SENIOR', bcsConfirmedWeightKg: dog.bcsConfirmedWeightKg },
    );
  }

  // ==================== 结束 / 取消 / 暂停 / 恢复 ====================

  async finishPlan(
    customerId: string,
    dogId: string,
    mode: 'END' | 'CANCEL',
  ): Promise<void> {
    await this.loadDog(dogId, customerId);
    const plan = await this.requireOpenPlan(dogId);

    await this.prisma.weightGoalPlan.update({
      where: { id: plan.id },
      data:
        mode === 'CANCEL'
          ? {
              status: WeightGoalPlanStatus.CANCELLED,
              isApplied: false,
              cancelledAt: new Date(),
            }
          : {
              status: WeightGoalPlanStatus.COMPLETED,
              isApplied: false,
              completedAt: new Date(),
            },
    });
    // 能量目标随状态自动回落到算法默认输出 —— 不需要额外清理
  }

  /**
   * 计划期间怀孕 → 自动暂停（与阶段 A 联动）。
   *
   * 暂停而不是结束：产后再回来时还能接着用同一个计划。
   * 期间能量回落到算法默认输出（孕哺口径），不会被计划的低热量压着。
   */
  async pauseForReproduction(dogId: string, reason: string): Promise<void> {
    const plan = await this.findOpenPlan(dogId);
    if (!plan || plan.status === WeightGoalPlanStatus.PAUSED) {
      return;
    }

    await this.prisma.weightGoalPlan.update({
      where: { id: plan.id },
      data: {
        status: WeightGoalPlanStatus.PAUSED,
        isApplied: false,
        pausedAt: new Date(),
        pausedReason: reason,
        pendingAdjustment: Prisma.DbNull,
      },
    });
  }

  /** 家长手动暂停计划（统一为单一 PAUSED 状态，恢复日常维持饭量并暂停提醒） */
  async pausePlan(
    customerId: string,
    dogId: string,
    dto?: PauseWeightGoalPlanDto,
  ): Promise<WeightGoalPlanView> {
    const { dog, maintenanceKcal, lifeStage } = await this.loadDog(dogId, customerId);
    const plan = await this.requireOpenPlan(dogId);

    if (plan.status === WeightGoalPlanStatus.PAUSED) {
      return this.toView(
        plan,
        await this.resolveDisplayWeight(dogId, dog.currentWeightKg),
        [],
        maintenanceKcal,
        { isSenior: lifeStage === 'SENIOR', bcsConfirmedWeightKg: dog.bcsConfirmedWeightKg },
      );
    }

    const reason = dto?.reason?.trim() || '家长手动暂停';
    const now = new Date();
    const updated = await this.prisma.$transaction(async (tx) => {
      await tx.weightGoalPlanAdjustment.create({
        data: {
          planId: plan.id,
          reason: WeightGoalAdjustmentReason.MANUAL,
          energyBefore: plan.currentKcal,
          energyAfter: plan.currentKcal,
          weightKg: dog.currentWeightKg,
          note: `暂停计划（${reason}），期间恢复日常维持饭量`,
        },
      });
      return tx.weightGoalPlan.update({
        where: { id: plan.id },
        data: {
          status: WeightGoalPlanStatus.PAUSED,
          isApplied: false,
          pausedAt: now,
          pausedReason: reason,
          pendingAdjustment: Prisma.DbNull,
        },
      });
    });

    return this.toView(
      updated,
      await this.resolveDisplayWeight(dogId, dog.currentWeightKg),
      [],
      maintenanceKcal,
      { isSenior: lifeStage === 'SENIOR', bcsConfirmedWeightKg: dog.bcsConfirmedWeightKg },
    );
  }

  /** 幼犬温和控体态每 14 天肋骨触诊复评闭环 */
  async completePuppyBcsReview(
    customerId: string,
    dogId: string,
    dto: PuppyBcsReviewDto,
  ): Promise<{ completed: boolean; plan: WeightGoalPlanView | null }> {
    const rawBcs = Number(dto?.bcsScore);
    if (!Number.isFinite(rawBcs) || rawBcs < 1 || rawBcs > 9) {
      throw new BadRequestException('请提供有效的体态评分（1-9）');
    }
    const { dog, maintenanceKcal } = await this.loadDog(dogId, customerId);
    const plan = await this.requireOpenPlan(dogId);
    const bcsScore = Math.min(9, Math.max(1, Math.round(rawBcs)));
    const now = new Date();

    dog.updateProfile({ bcsScore });
    dog.bcsScoreConfirmedAt = now;
    dog.bcsConfirmedWeightKg = dog.currentWeightKg;
    await this.dogRepository.save(dog);

    if (
      (plan.planMode ?? 'STANDARD') === 'PUPPY_BODY_CONDITION' &&
      bcsScore <= 5
    ) {
      await this.prisma.weightGoalPlan.update({
        where: { id: plan.id },
        data: {
          status: WeightGoalPlanStatus.COMPLETED,
          isApplied: false,
          completedAt: now,
          lastBcsReviewAt: now,
          pendingAdjustment: Prisma.DbNull,
        },
      });
      return { completed: true, plan: null };
    }

    const updated = await this.prisma.weightGoalPlan.update({
      where: { id: plan.id },
      data: {
        lastBcsReviewAt: now,
        nextReviewDate: new Date(now.getTime() + PUPPY_BCS_REVIEW_CYCLE_DAYS * DAY),
      },
    });
    return {
      completed: false,
      plan: await this.toView(
        updated,
        await this.resolveDisplayWeight(dogId, dog.currentWeightKg),
        [],
        maintenanceKcal,
        { isSenior: false, bcsConfirmedWeightKg: dog.currentWeightKg },
      ),
    };
  }

  /** 暂停后恢复（孕哺结束、或顾客补称了体重） */
  async resumePlan(customerId: string, dogId: string): Promise<WeightGoalPlanView> {
    const { dog, maintenanceKcal, lifeStage } = await this.loadDog(dogId, customerId);
    const plan = await this.requireOpenPlan(dogId);

    if (lifeStage === 'PREGNANCY' || lifeStage === 'LACTATION') {
      throw new BadRequestException(
        '当前仍处于怀孕或哺乳期，暂不可恢复减重计划',
      );
    }

    if (plan.status !== WeightGoalPlanStatus.PAUSED) {
      return this.toView(
        plan,
        await this.resolveDisplayWeight(dogId, dog.currentWeightKg),
        [],
        maintenanceKcal,
        { isSenior: lifeStage === 'SENIOR', bcsConfirmedWeightKg: dog.bcsConfirmedWeightKg },
      );
    }

    const now = new Date();
    const isPuppyMode = (plan.planMode ?? 'STANDARD') === 'PUPPY_BODY_CONDITION';
    const updated = await this.prisma.$transaction(async (tx) => {
      await tx.weightGoalPlanAdjustment.create({
        data: {
          planId: plan.id,
          reason: WeightGoalAdjustmentReason.RESUMED,
          energyBefore: plan.currentKcal,
          energyAfter: plan.currentKcal,
          weightKg: dog.currentWeightKg,
          note: '暂停后恢复体重管理计划',
        },
      });
      return tx.weightGoalPlan.update({
        where: { id: plan.id },
        data: {
          status: WeightGoalPlanStatus.ACTIVE,
          isApplied: true,
          pausedAt: null,
          pausedReason: null,
          prePauseWarnedAt: null,
          // 刷新称重与调粮锚点，防止暂停超过 8 周恢复后下一小时被定时任务立刻再次打回暂停
          lastWeighInDate: now,
          lastEnergyAdjustedAt: now,
          nextReviewDate: isPuppyMode
            ? new Date(now.getTime() + PUPPY_BCS_REVIEW_CYCLE_DAYS * DAY)
            : resolveNextReviewDate({
                from: now,
                onTrack: false,
              }),
        },
      });
    });

    return this.toView(
      updated,
      await this.resolveDisplayWeight(dogId, dog.currentWeightKg),
      [],
      maintenanceKcal,
      { isSenior: lifeStage === 'SENIOR', bcsConfirmedWeightKg: dog.bcsConfirmedWeightKg },
    );
  }

  // ==================== 能量接入（B1-4 + 第 8.2 条总开关 + 幼犬动态零零食模式） ====================

  async resolveActivePlanMeta(dogId: string): Promise<{
    planKcal: number | null;
    planMode: WeightGoalPlanMode;
    direction: WeightGoalDirection | null;
    status: WeightGoalPlanStatus | null;
    isApplied: boolean;
  }> {
    const plan = await this.prisma.weightGoalPlan.findFirst({
      where: {
        dogId,
        isApplied: true,
        status: {
          in: [WeightGoalPlanStatus.ACTIVE, WeightGoalPlanStatus.MAINTENANCE],
        },
      },
      orderBy: { createdAt: 'desc' },
      select: {
        currentKcal: true,
        planMode: true,
        direction: true,
        status: true,
        isApplied: true,
      },
    });

    if (!plan) {
      return {
        planKcal: null,
        planMode: 'STANDARD',
        direction: null,
        status: null,
        isApplied: false,
      };
    }

    return {
      planKcal: plan.currentKcal ?? null,
      planMode:
        plan.planMode === 'PUPPY_BODY_CONDITION'
          ? 'PUPPY_BODY_CONDITION'
          : 'STANDARD',
      direction: (plan.direction as WeightGoalDirection) ?? null,
      status: (plan.status as WeightGoalPlanStatus) ?? null,
      isApplied: plan.isApplied ?? true,
    };
  }

  async resolveActivePlanKcal(dogId: string): Promise<number | null> {
    const meta = await this.resolveActivePlanMeta(dogId);
    return meta.planKcal;
  }

  /**
   * 把算法算出的能量替换成计划值（B1-4 + 第 8.2 条总开关 + 幼犬温和控体态模式）。
   */
  async applyActivePlanOverride(
    dogId: string,
    algorithmGrossKcal: number,
    treatDeduction: number,
    treatSpec?: {
      treatInputMode?: TreatInputMode;
      treatLevel?: TreatLevel;
      manualTreatKcal?: number | null;
    },
  ): Promise<{
    /** 最终食物能量（毛值扣掉零食） */
    finalFoodKcal: number;
    /** 生效的毛值（计划值或算法值） */
    grossKcal: number;
    source: 'PLAN' | 'ALGORITHM';
    planKcal: number | null;
    planMode?: WeightGoalPlanMode;
    treatDeductionOverride?: number;
    isTreatCappedOverride?: boolean;
    direction?: WeightGoalDirection | null;
    status?: WeightGoalPlanStatus | null;
  }> {
    const meta = await this.resolveActivePlanMeta(dogId);

    // 幼犬温和控体态模式：不锁死静态热量，始终按当前最新生长能量全额供能且强制零食归零
    if (meta.isApplied && meta.planMode === 'PUPPY_BODY_CONDITION') {
      const dynamicGross = Math.round(algorithmGrossKcal);
      return {
        finalFoodKcal: dynamicGross,
        grossKcal: dynamicGross,
        source: 'PLAN',
        planKcal: dynamicGross,
        planMode: 'PUPPY_BODY_CONDITION',
        treatDeductionOverride: 0,
        isTreatCappedOverride: false,
        direction: meta.direction,
        status: meta.status,
      };
    }

    const planKcal = meta.planKcal;

    if (planKcal === null || !Number.isFinite(planKcal)) {
      return {
        finalFoodKcal: algorithmGrossKcal - treatDeduction,
        grossKcal: algorithmGrossKcal,
        source: 'ALGORITHM',
        planKcal: null,
        planMode: 'STANDARD',
        direction: null,
        status: null,
      };
    }

    // 常规计划生效时，若调用方传入狗狗零食习惯（treatSpec），则以「计划热量 planKcal」为基数
    // 重新计算零食扣减并严格执行 10% 上限封顶，确保算克数页、鲜食订购、DIY 与下单计价 100% 一致
    if (treatSpec) {
      const maxTreatAllowance = planKcal * TREAT_LIMITS.CAP_PERCENT;
      let rawTreat = 0;
      if (treatSpec.treatInputMode === TreatInputMode.EXACT_KCAL) {
        const manual = treatSpec.manualTreatKcal;
        if (typeof manual === 'number' && Number.isFinite(manual) && manual > 0) {
          rawTreat = manual;
        } else {
          rawTreat = planKcal * TREAT_LIMITS.LOW_RATIO;
        }
      } else {
        let ratio: number = TREAT_LIMITS.LOW_RATIO;
        if (treatSpec.treatLevel === TreatLevel.NONE) {
          ratio = 0;
        } else if (treatSpec.treatLevel === TreatLevel.LOW) {
          ratio = TREAT_LIMITS.LOW_RATIO;
        } else if (treatSpec.treatLevel === TreatLevel.MODERATE) {
          ratio = TREAT_LIMITS.MODERATE_RATIO;
        } else if (treatSpec.treatLevel === TreatLevel.HIGH) {
          ratio = TREAT_LIMITS.HIGH_RATIO;
        }
        rawTreat = planKcal * ratio;
      }
      const isCapped = rawTreat > maxTreatAllowance;
      const effectiveTreat = Math.round(isCapped ? maxTreatAllowance : rawTreat);
      return {
        finalFoodKcal: Math.max(0, Math.round(planKcal - effectiveTreat)),
        grossKcal: planKcal,
        source: 'PLAN',
        planKcal,
        planMode: 'STANDARD',
        treatDeductionOverride: effectiveTreat,
        isTreatCappedOverride: isCapped,
        direction: meta.direction,
        status: meta.status,
      };
    }

    return {
      finalFoodKcal: Math.max(0, planKcal - treatDeduction),
      grossKcal: planKcal,
      source: 'PLAN',
      planKcal,
      planMode: 'STANDARD',
      direction: meta.direction,
      status: meta.status,
    };
  }

  /**
   * 统一计算单次称重的观测窗锚点、7 天冷静期、近 7 天急跌幅度与老年犬阶段。
   * 由 applyWeighIn 与 recalibrateAfterWeightMutation 共用，确保新增/编辑/删除口径完全一致。
   */
  private async resolveWeighInObservationContext(
    dogId: string,
    plan: {
      startDate?: Date | null;
      startWeightKg?: number | null;
      lastEnergyAdjustedAt?: Date | null;
    },
    currentWeightKg: number,
    recordDate: Date,
    priorRecordsDesc: ReadonlyArray<{ recordDate: Date; weightKg: number }>,
  ): Promise<{
    rate: number | null;
    inCooldownWindow: boolean;
    acuteDropPercent: number | null;
    isSenior: boolean;
  }> {
    const toUtcDayStartMs = (d: Date) =>
      Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());

    const currentMs = recordDate.getTime();
    const currentDayMs = toUtcDayStartMs(recordDate);
    const rawCutoff = plan.lastEnergyAdjustedAt ?? plan.startDate ?? null;
    const validCutoff =
      rawCutoff instanceof Date && !Number.isNaN(rawCutoff.getTime())
        ? rawCutoff
        : null;
    const cutoffDayMs =
      validCutoff && toUtcDayStartMs(validCutoff) <= currentDayMs
        ? toUtcDayStartMs(validCutoff)
        : null;
    const daysSinceCutoff =
      cutoffDayMs !== null ? (currentDayMs - cutoffDayMs) / DAY : null;

    // 短期（< 7 天）急性异常掉重安全检测（比对过去 7 天内最高体重，防止连续小幅连跌漏报）
    let peakRecentWeightKg: number | null = null;
    for (const rec of priorRecordsDesc) {
      const elapsedDays = (currentMs - rec.recordDate.getTime()) / DAY;
      if (elapsedDays > 0 && elapsedDays < RATE_OBSERVATION_MIN_DAYS && rec.weightKg > 0) {
        if (peakRecentWeightKg === null || rec.weightKg > peakRecentWeightKg) {
          peakRecentWeightKg = rec.weightKg;
        }
      }
    }
    const acuteDropPercent =
      peakRecentWeightKg !== null && currentWeightKg < peakRecentWeightKg
        ? ((peakRecentWeightKg - currentWeightKg) / peakRecentWeightKg) * 100
        : null;

    // 距离上次热量调整（或建计划）未满 7 个自然日 → 冷静期，暂不调整热量
    const immediatePrev = priorRecordsDesc[0] ?? null;
    const immediateElapsedDays = immediatePrev
      ? (currentMs - immediatePrev.recordDate.getTime()) / DAY
      : null;

    let effectiveAnchor: { recordDate: Date; weightKg: number; elapsedDays: number } | null = null;
    let inCooldownWindow = false;

    if (daysSinceCutoff !== null && daysSinceCutoff < RATE_OBSERVATION_MIN_DAYS) {
      // 若本次是建计划/调粮后第 0~6 天内称重，且已有基线（有历史记录或显式调过热量）→ 冷静观察中
      if (priorRecordsDesc.length > 0 || Boolean(plan.lastEnergyAdjustedAt)) {
        inCooldownWindow = true;
      }
    } else {
      // 已满 7 天（或无冷静期边界）：先找 >= cutoffDayMs 且距今 >= 7 天的锚点
      const cutoffDateNormalized = cutoffDayMs !== null ? new Date(cutoffDayMs) : null;
      const anchor = findObservationWindowAnchorRecord({
        records: priorRecordsDesc,
        currentRecordDate: recordDate,
        minCutoffDate: cutoffDateNormalized,
        minDays: RATE_OBSERVATION_MIN_DAYS,
      });
      if (anchor) {
        effectiveAnchor = anchor;
      } else if (cutoffDayMs !== null) {
        // 常见闭环：Day 0 称重 → Day 1 点击采用（设 lastEnergyAdjustedAt = Day 1）→ Day 8 复称。
        // 此时已过 7 天冷静期，取 cutoffDayMs 之前最近 1 条基线称重作为起点锚点。
        const preCutoffBaseline = priorRecordsDesc.find(
          (r) =>
            r.recordDate.getTime() < cutoffDayMs &&
            (currentMs - r.recordDate.getTime()) / DAY >= RATE_OBSERVATION_MIN_DAYS,
        );
        if (preCutoffBaseline) {
          effectiveAnchor = {
            recordDate: preCutoffBaseline.recordDate,
            weightKg: preCutoffBaseline.weightKg,
            elapsedDays: (currentMs - preCutoffBaseline.recordDate.getTime()) / DAY,
          };
        } else if (
          typeof plan.startWeightKg === 'number' &&
          plan.startWeightKg > 0 &&
          plan.startDate instanceof Date &&
          !Number.isNaN(plan.startDate.getTime())
        ) {
          const startDayMs = toUtcDayStartMs(plan.startDate);
          const elapsedFromStart = (currentDayMs - startDayMs) / DAY;
          if (elapsedFromStart >= RATE_OBSERVATION_MIN_DAYS) {
            effectiveAnchor = {
              recordDate: plan.startDate,
              weightKg: plan.startWeightKg,
              elapsedDays: elapsedFromStart,
            };
          }
        }
      }

      if (
        !effectiveAnchor &&
        priorRecordsDesc.length > 0 &&
        immediateElapsedDays !== null &&
        immediateElapsedDays > 0 &&
        immediateElapsedDays < RATE_OBSERVATION_MIN_DAYS
      ) {
        inCooldownWindow = true;
      }
    }

    const rate = effectiveAnchor
      ? calculateRatePercentPerWeek({
          previousWeightKg: effectiveAnchor.weightKg,
          currentWeightKg,
          elapsedDays: effectiveAnchor.elapsedDays,
        })
      : null;

    const dogForStage = await Promise.resolve(
      this.dogRepository.findById(dogId),
    ).catch(() => null);
    const breedForStage = dogForStage
      ? await Promise.resolve(
          this.dogBreedRepository.findById(dogForStage.breedId),
        ).catch(() => null)
      : null;
    const isSenior = dogForStage
      ? resolveDogProfileStage(dogForStage, breedForStage).energyStage === 'SENIOR'
      : false;

    return { rate, inCooldownWindow, acuteDropPercent, isSenior };
  }

  // ==================== 称重后自动校正（B1-5 / B1-6 / B1-7） ====================

  /**
   * 顾客记录体重后调用。**不抛错** —— 计划调整失败绝不能影响体重记录本身。
   *
   * 做四件事：
   *   1. 算速率（与上一条满 7 天基线记录比）
   *   2. 状态流转（达标 → 维持期；连续 8 周未称重 → 暂停；维持期满 3 个月 → 结束）
   *   3. 自动校正（太慢加力度 / 太快退力度），撞到安全边界就停
   *   4. 每一步都写一条调整历史
   */
  async applyWeighIn(
    dogId: string,
    weightKg: number,
    recordDate: Date,
  ): Promise<void> {
    try {
      const plan = await this.findOpenPlan(dogId);
      if (!plan) {
        return;
      }

      // 防御：若传入的是早于当前最新称重日的补录记录，转走全量重算，绝不倒写 lastWeighInDate
      if (
        plan.lastWeighInDate instanceof Date &&
        !Number.isNaN(plan.lastWeighInDate.getTime()) &&
        recordDate.getTime() < plan.lastWeighInDate.getTime()
      ) {
        await this.recalibrateAfterWeightMutation(dogId);
        return;
      }

      const direction = plan.direction as WeightGoalDirection;
      const now = new Date();

      // 注：连续 8 周未称重的停更暂停统一由定时任务 WeightGoalReminderService 负责；
      // 家长主动记录本次最新体重本身即为活跃打卡，绝不在称重瞬间反手将其暂停。

      // ---- 维持期满 3 个月 → 结束 ----
      if (
        plan.status === WeightGoalPlanStatus.MAINTENANCE &&
        shouldCompleteMaintenance({
          maintenanceStartedAt: plan.maintenanceStartedAt,
          asOf: now,
        })
      ) {
        await this.prisma.weightGoalPlan.update({
          where: { id: plan.id },
          data: {
            status: WeightGoalPlanStatus.COMPLETED,
            isApplied: false,
            completedAt: now,
            pendingAdjustment: Prisma.DbNull,
          },
        });
        return;
      }

      // 暂停中的计划只更新称重日，不调热量
      if (plan.status === WeightGoalPlanStatus.PAUSED) {
        await this.prisma.weightGoalPlan.update({
          where: { id: plan.id },
          data: {
            lastWeighInDate: recordDate,
            prePauseWarnedAt: null,
          },
        });
        return;
      }

      // 幼犬温和控体态模式：随最新生长体重动态刷新展示热量，绝不走成犬减重速率调粮
      if ((plan.planMode ?? 'STANDARD') === 'PUPPY_BODY_CONDITION') {
        const dynamicKcal = await this.computeMaintenanceAtWeight(
          dogId,
          weightKg,
          plan.currentKcal,
        );
        await this.prisma.weightGoalPlan.update({
          where: { id: plan.id },
          data: {
            lastWeighInDate: recordDate,
            currentKcal: dynamicKcal,
            floorKcal: dynamicKcal,
            ceilingKcal: dynamicKcal,
            prePauseWarnedAt: null,
            pendingAdjustment: Prisma.DbNull,
          },
        });
        return;
      }

      // ---- 算速率：统一走观测窗 + 冷静期 + 近 7 天急跌 + 老年犬护栏 ----
      const recentRecords = await Promise.resolve(
        this.prisma.weightRecord.findMany({
          where: { dogId, recordDate: { lt: recordDate } },
          orderBy: [{ recordDate: 'desc' }, { createdAt: 'desc' }],
          take: 30,
        }),
      ).catch(() => null);

      const fallbackPrev = !Array.isArray(recentRecords)
        ? await this.prisma.weightRecord.findFirst({
            where: { dogId, recordDate: { lt: recordDate } },
            orderBy: [{ recordDate: 'desc' }, { createdAt: 'desc' }],
          })
        : null;

      const candidateRecords = Array.isArray(recentRecords)
        ? recentRecords
        : fallbackPrev
          ? [fallbackPrev]
          : [];

      const { rate, inCooldownWindow, acuteDropPercent, isSenior } =
        await this.resolveWeighInObservationContext(
          dogId,
          plan,
          weightKg,
          recordDate,
          candidateRecords,
        );

      const targetWeightMaintenanceKcal = await this.computeMaintenanceAtWeight(
        dogId,
        plan.targetWeightKg,
        direction === WeightGoalDirection.LOSS ? plan.ceilingKcal : plan.floorKcal,
      );

      const outcome = evaluateWeighInOutcome({
        direction,
        status: plan.status as 'ACTIVE' | 'MAINTENANCE',
        currentKcal: plan.currentKcal,
        floorKcal: plan.floorKcal,
        ceilingKcal: plan.ceilingKcal,
        targetWeightKg: plan.targetWeightKg,
        weightKg,
        ratePercentPerWeek: rate,
        targetWeightMaintenanceKcal,
        maxSafeRatePercentPerWeek: isSenior
          ? SENIOR_TARGET_RATE_MAX_PERCENT_PER_WEEK
          : TARGET_RATE_MAX_PERCENT_PER_WEEK,
        inCooldownWindow,
        acuteDropPercent,
      });

      const storedFeedback: WeighInPendingFeedbackView = {
        ...outcome,
        status: outcome.requiresDecision ? 'pending' : 'resolved_info',
        weighInDate: recordDate.toISOString(),
        weightKg,
      };

      await this.prisma.$transaction(async (tx) => {
        if (outcome.assessmentType === 'limit_reached' && outcome.reason) {
          await tx.weightGoalPlanAdjustment.create({
            data: {
              planId: plan.id,
              reason: outcome.reason,
              energyBefore: plan.currentKcal,
              energyAfter: plan.currentKcal,
              ratePercentPerWeek: rate,
              weightKg,
              note: outcome.summary,
            },
          });
        }

        await tx.weightGoalPlan.update({
          where: { id: plan.id },
          data: {
            lastWeighInDate: recordDate,
            lastRatePercentPerWeek: rate,
            prePauseWarnedAt: null,
            nextReviewDate:
              plan.status === WeightGoalPlanStatus.MAINTENANCE
                ? new Date(now.getTime() + resolveWeighInCycleDays(plan.status) * DAY)
                : resolveNextReviewDate({ from: now, onTrack: outcome.onTrack }),
            pendingAdjustment: storedFeedback as any,
          },
        });
      });
    } catch (error) {
      // 计划调整绝不能影响体重记录本身
      this.logger.error(
        `称重后调整体重管理计划失败（dogId=${dogId}）：${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    }
  }

  /** 编辑、补录旧记录或删除体重记录后重新校对计划的称重基准、速率与待确认建议 */
  async recalibrateAfterWeightMutation(dogId: string): Promise<void> {
    try {
      const plan = await this.findOpenPlan(dogId);
      if (!plan) {
        return;
      }

      const records = await this.prisma.weightRecord.findMany({
        where: { dogId },
        orderBy: [{ recordDate: 'desc' }, { createdAt: 'desc' }],
        take: 30,
      });

      if (!records || records.length === 0) {
        await this.prisma.weightGoalPlan.update({
          where: { id: plan.id },
          data: {
            lastWeighInDate: null,
            lastRatePercentPerWeek: null,
            pendingAdjustment: Prisma.DbNull,
          },
        });
        return;
      }

      const latest = records[0];
      if ((plan.planMode ?? 'STANDARD') === 'PUPPY_BODY_CONDITION') {
        const dynamicKcal = await this.computeMaintenanceAtWeight(
          dogId,
          latest.weightKg,
          plan.currentKcal,
        );
        await this.prisma.weightGoalPlan.update({
          where: { id: plan.id },
          data: {
            lastWeighInDate: latest.recordDate,
            currentKcal: dynamicKcal,
            floorKcal: dynamicKcal,
            ceilingKcal: dynamicKcal,
            pendingAdjustment: Prisma.DbNull,
          },
        });
        return;
      }

      const priorRecords = records
        .slice(1)
        .filter((r) => r.recordDate.getTime() < latest.recordDate.getTime());

      const { rate, inCooldownWindow, acuteDropPercent, isSenior } =
        await this.resolveWeighInObservationContext(
          dogId,
          plan,
          latest.weightKg,
          latest.recordDate,
          priorRecords,
        );

      if (
        plan.status !== WeightGoalPlanStatus.ACTIVE &&
        plan.status !== WeightGoalPlanStatus.MAINTENANCE
      ) {
        await this.prisma.weightGoalPlan.update({
          where: { id: plan.id },
          data: {
            lastWeighInDate: latest.recordDate,
            lastRatePercentPerWeek: rate,
          },
        });
        return;
      }

      const direction = plan.direction as WeightGoalDirection;
      const targetWeightMaintenanceKcal = await this.computeMaintenanceAtWeight(
        dogId,
        plan.targetWeightKg,
        direction === WeightGoalDirection.LOSS ? plan.ceilingKcal : plan.floorKcal,
      );
      const outcome = evaluateWeighInOutcome({
        direction,
        status: plan.status as 'ACTIVE' | 'MAINTENANCE',
        currentKcal: plan.currentKcal,
        floorKcal: plan.floorKcal,
        ceilingKcal: plan.ceilingKcal,
        targetWeightKg: plan.targetWeightKg,
        weightKg: latest.weightKg,
        ratePercentPerWeek: rate,
        targetWeightMaintenanceKcal,
        maxSafeRatePercentPerWeek: isSenior
          ? SENIOR_TARGET_RATE_MAX_PERCENT_PER_WEEK
          : TARGET_RATE_MAX_PERCENT_PER_WEEK,
        inCooldownWindow,
        acuteDropPercent,
      });

      const nextFeedback: WeighInPendingFeedbackView = {
        ...outcome,
        status: outcome.requiresDecision ? 'pending' : 'resolved_info',
        weighInDate: latest.recordDate.toISOString(),
        weightKg: latest.weightKg,
      };

      await this.prisma.weightGoalPlan.update({
        where: { id: plan.id },
        data: {
          lastWeighInDate: latest.recordDate,
          lastRatePercentPerWeek: rate,
          pendingAdjustment:
            outcome.requiresDecision || outcome.assessmentType === 'acute_drop_alert'
              ? (nextFeedback as any)
              : Prisma.DbNull,
        },
      });
    } catch (error) {
      this.logger.error(
        `体重变动重算计划失败（dogId=${dogId}）：${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    }
  }

  // ==================== 管理后台（B3） ====================

  /**
   * 计划列表。
   *
   * ⚠️ 两个刻意的实现选择：
   *   1. `Dog` 模型**没有指向品种的 Prisma 关联**（只有 breedId），
   *      所以品种要单独批量查一次，不能 include。
   *   2. 列表里的「当前体重」同样取**最近一次称重**而不是档案值 ——
   *      与顾客端卡片同一口径（不同步档案是常态）。做法是一次性把涉及的狗的
   *      体重记录查出来在内存里取最新，避免 N+1。
   */
  async listForAdmin(params: {
    status?: string;
    direction?: string;
    keyword?: string;
    page?: number;
    pageSize?: number;
  }): Promise<{ total: number; items: AdminWeightGoalPlanListItem[] }> {
    const page = Math.max(1, params.page ?? 1);
    const pageSize = Math.min(100, Math.max(1, params.pageSize ?? 20));

    const where: any = {};
    if (params.status) {
      where.status = params.status;
    }
    if (params.direction === 'PUPPY_BODY_CONDITION') {
      where.planMode = 'PUPPY_BODY_CONDITION';
    } else if (params.direction === 'LOSS') {
      where.direction = 'LOSS';
      where.planMode = { not: 'PUPPY_BODY_CONDITION' };
    } else if (params.direction) {
      where.direction = params.direction;
    }
    if (params.keyword && params.keyword.trim()) {
      const kw = params.keyword.trim();
      where.dog = {
        OR: [
          { name: { contains: kw, mode: 'insensitive' } },
          { customBreedName: { contains: kw, mode: 'insensitive' } },
          { owner: { nickname: { contains: kw, mode: 'insensitive' } } },
          { owner: { phone: { contains: kw } } },
        ],
      };
    }

    const [total, rows] = await Promise.all([
      this.prisma.weightGoalPlan.count({ where }),
      this.prisma.weightGoalPlan.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * pageSize,
        take: pageSize,
        include: {
          dog: {
            select: {
              id: true,
              name: true,
              breedId: true,
              customBreedName: true,
              birthday: true,
              currentWeightKg: true,
              owner: { select: { nickname: true, phone: true } },
            },
          },
        },
      }),
    ]);

    const [breeds, latestWeights] = await Promise.all([
      this.loadBreedNames(
        rows.map((r) => r.dog?.breedId).filter(Boolean) as string[],
      ),
      this.loadLatestWeights(rows.map((r) => r.dogId)),
    ]);

    const items = await Promise.all(
      rows.map(async (row) => {
        const item = this.toAdminListItem(row, breeds, latestWeights);
        if (item.planMode === 'PUPPY_BODY_CONDITION') {
          item.currentKcal = await this.computeMaintenanceAtWeight(
            row.dogId,
            item.currentWeightKg,
            item.currentKcal,
          );
        }
        return item;
      }),
    );

    return {
      total,
      items,
    };
  }

  /** 计划详情 + 完整调整历史（客服与营养师可见） */
  async getDetailForAdmin(
    planId: string,
  ): Promise<AdminWeightGoalPlanDetail | null> {
    const row = await this.prisma.weightGoalPlan.findUnique({
      where: { id: planId },
      include: {
        dog: {
          select: {
            id: true,
            name: true,
            breedId: true,
            customBreedName: true,
            birthday: true,
            currentWeightKg: true,
            bcsScore: true,
            activityLevel: true,
            owner: { select: { id: true, nickname: true, phone: true } },
          },
        },
        adjustments: { orderBy: { createdAt: 'desc' } },
      },
    });

    if (!row) {
      return null;
    }

    const breeds = await this.loadBreedNames(
      row.dog?.breedId ? [row.dog.breedId] : [],
    );
    const latestWeights = await this.loadLatestWeights([row.dogId]);
    const item = this.toAdminListItem(row as any, breeds, latestWeights);
    if (item.planMode === 'PUPPY_BODY_CONDITION') {
      item.currentKcal = await this.computeMaintenanceAtWeight(
        row.dogId,
        item.currentWeightKg,
        item.currentKcal,
      );
    }

    return {
      ...item,
      dog: {
        id: row.dog?.id ?? row.dogId,
        name: row.dog?.name ?? '',
        breedName: this.resolveBreedName(
          row.dog?.breedId,
          row.dog?.customBreedName,
          breeds,
        ),
        birthday: row.dog?.birthday ? row.dog.birthday.toISOString() : null,
        bcsScore: row.dog?.bcsScore ?? null,
        activityLevel: row.dog?.activityLevel ?? null,
      },
      owner: {
        id: row.dog?.owner?.id ?? '',
        nickname: row.dog?.owner?.nickname ?? null,
        phone: row.dog?.owner?.phone ?? null,
      },
      suggestedTargetWeightKg: row.suggestedTargetWeightKg,
      floorKcal: row.floorKcal,
      ceilingKcal: row.ceilingKcal,
      estimatedGoalDate: row.estimatedGoalDate
        ? row.estimatedGoalDate.toISOString()
        : null,
      pausedReason: row.pausedReason,
      maintenanceStartedAt: row.maintenanceStartedAt
        ? row.maintenanceStartedAt.toISOString()
        : null,
      completedAt: row.completedAt ? row.completedAt.toISOString() : null,
      cancelledAt: row.cancelledAt ? row.cancelledAt.toISOString() : null,
      pendingAdjustment: this.parseFeedback(row.pendingAdjustment),
      adjustments: row.adjustments.map((a) => ({
        id: a.id,
        reason: a.reason,
        energyBefore: a.energyBefore,
        energyAfter: a.energyAfter,
        ratePercentPerWeek: a.ratePercentPerWeek,
        weightKg: a.weightKg,
        note: a.note,
        createdAt: a.createdAt.toISOString(),
      })),
    };
  }

  /** 批量取品种名（Dog 没有品种关联，只能单独查） */
  private async loadBreedNames(
    breedIds: string[],
  ): Promise<Map<string, string>> {
    const unique = Array.from(new Set(breedIds));
    if (unique.length === 0) {
      return new Map();
    }
    const rows = await this.prisma.dogBreed.findMany({
      where: { id: { in: unique } },
      select: { id: true, name: true },
    });
    return new Map(rows.map((r) => [r.id, r.name]));
  }

  /** 批量取每只狗最近一次称重的体重（一次查询，避免 N+1） */
  private async loadLatestWeights(
    dogIds: string[],
  ): Promise<Map<string, number>> {
    const unique = Array.from(new Set(dogIds));
    if (unique.length === 0) {
      return new Map();
    }
    const rows = await this.prisma.weightRecord.findMany({
      where: { dogId: { in: unique } },
      orderBy: [{ recordDate: 'desc' }, { createdAt: 'desc' }],
      select: { dogId: true, weightKg: true },
    });
    const map = new Map<string, number>();
    // 已按日期倒序，第一次出现的即最新的一条
    for (const row of rows) {
      if (!map.has(row.dogId)) {
        map.set(row.dogId, row.weightKg);
      }
    }
    return map;
  }

  private resolveBreedName(
    breedId: string | null | undefined,
    customBreedName: string | null | undefined,
    breeds: Map<string, string>,
  ): string | null {
    if (customBreedName) {
      return customBreedName;
    }
    if (breedId && breeds.has(breedId)) {
      return breeds.get(breedId)!;
    }
    return null;
  }

  private toAdminListItem(
    row: any,
    breeds: Map<string, string>,
    latestWeights: Map<string, number>,
  ): AdminWeightGoalPlanListItem {
    const currentWeightKg =
      latestWeights.get(row.dogId) ??
      row.dog?.currentWeightKg ??
      row.startWeightKg;

    const planMode: WeightGoalPlanMode =
      row.planMode === 'PUPPY_BODY_CONDITION' ? 'PUPPY_BODY_CONDITION' : 'STANDARD';
    const isLoss = row.direction === WeightGoalDirection.LOSS;
    const changedKg = isLoss
      ? row.startWeightKg - currentWeightKg
      : currentWeightKg - row.startWeightKg;
    const totalNeeded = Math.abs(row.startWeightKg - row.targetWeightKg);
    const progressPercent =
      planMode === 'PUPPY_BODY_CONDITION'
        ? 0
        : totalNeeded <= 0
          ? 100
          : Math.min(100, Math.max(0, (changedKg / totalNeeded) * 100));
    const parsedPending = this.parseFeedback(row.pendingAdjustment);

    const birthday =
      row.dog?.birthday instanceof Date
        ? row.dog.birthday
        : row.dog?.birthday
          ? new Date(row.dog.birthday)
          : null;
    const isSenior =
      birthday && !Number.isNaN(birthday.getTime())
        ? (Date.now() - birthday.getTime()) / (DAY * 365.25) >= 7
        : false;

    return {
      id: row.id,
      dogId: row.dogId,
      dogName: row.dog?.name ?? '',
      breedName: this.resolveBreedName(
        row.dog?.breedId,
        row.dog?.customBreedName,
        breeds,
      ),
      ownerNickname: row.dog?.owner?.nickname ?? null,
      ownerPhone: row.dog?.owner?.phone ?? null,
      direction: row.direction,
      planMode,
      status: row.status,
      startWeightKg: row.startWeightKg,
      currentWeightKg,
      targetWeightKg: row.targetWeightKg,
      startBcsScore: row.startBcsScore,
      currentKcal: row.currentKcal,
      progressPercent: Math.round(progressPercent),
      goalReached:
        planMode === 'PUPPY_BODY_CONDITION'
          ? row.status === WeightGoalPlanStatus.COMPLETED
          : isGoalReached({
              direction: row.direction as WeightGoalDirection,
              currentWeightKg,
              targetWeightKg: row.targetWeightKg,
            }),
      targetRatePercentPerWeek: row.targetRatePercentPerWeek,
      lastRatePercentPerWeek: row.lastRatePercentPerWeek ?? null,
      hasPendingAdjustment: Boolean(parsedPending && parsedPending.status === 'pending'),
      isSenior,
      startDate: row.startDate.toISOString(),
      lastWeighInDate: row.lastWeighInDate
        ? row.lastWeighInDate.toISOString()
        : null,
      lastBcsReviewAt: row.lastBcsReviewAt
        ? row.lastBcsReviewAt.toISOString()
        : null,
      nextReviewDate: row.nextReviewDate
        ? row.nextReviewDate.toISOString()
        : null,
      createdAt: row.createdAt.toISOString(),
    };
  }

  // ==================== 组装返回 ====================

  private async requireOpenPlan(dogId: string) {
    const plan = await this.findOpenPlan(dogId);
    if (!plan) {
      throw new NotFoundException('这只狗狗还没有体重管理计划');
    }
    return plan;
  }

  private parseFeedback(raw: any): WeighInPendingFeedbackView | null {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      return null;
    }
    if (typeof raw.assessmentType !== 'string' || typeof raw.tag !== 'string') {
      return null;
    }
    return raw as WeighInPendingFeedbackView;
  }

  private async computeMaintenanceAtWeight(
    dogId: string,
    weightKg: number,
    fallbackKcal: number,
  ): Promise<number> {
    try {
      const dog = await this.dogRepository.findById(dogId);
      if (!dog) return fallbackKcal;
      const breed = await this.dogBreedRepository.findById(dog.breedId);
      const tempDog = { ...dog, currentWeightKg: weightKg } as Dog;
      const stage = resolveDogProfileStage(tempDog, breed);
      let grossKcal: number;
      if (stage.energyStage === 'PUPPY') {
        const calc = calculateDogEnergy(tempDog, undefined, breed, false);
        grossKcal = Math.round(calc.finalFoodKcal + (calc.treatDeduction || 0));
      } else {
        const energy = calculateDailyEnergyV2ForDog(tempDog, breed);
        // 统一返回全天总热量毛值（正餐 + 零食），避免转入维持期后再被下游二次扣零食
        grossKcal = Math.round(
          energy.dailyEnergyKcal + (energy.treatDeduction || 0),
        );
      }
      return grossKcal > 0 ? grossKcal : fallbackKcal;
    } catch {
      return fallbackKcal;
    }
  }

  private async toView(
    plan: any,
    currentWeightKg: number,
    notes: string[],
    dogMaintenanceKcal?: number,
    extra?: { isSenior?: boolean; bcsConfirmedWeightKg?: number | null },
  ): Promise<WeightGoalPlanView> {
    const direction = plan.direction as WeightGoalDirection;
    const planMode: WeightGoalPlanMode =
      plan.planMode === 'PUPPY_BODY_CONDITION' ? 'PUPPY_BODY_CONDITION' : 'STANDARD';
    const isPuppyMode = planMode === 'PUPPY_BODY_CONDITION';
    const isLoss = direction === WeightGoalDirection.LOSS;

    const changedKg = isPuppyMode
      ? 0
      : isLoss
        ? plan.startWeightKg - currentWeightKg
        : currentWeightKg - plan.startWeightKg;
    const totalNeeded = isPuppyMode
      ? 0
      : Math.abs(plan.startWeightKg - plan.targetWeightKg);
    const remainingKg = isPuppyMode ? 0 : Math.max(0, totalNeeded - changedKg);
    const progressPercent = isPuppyMode
      ? 0
      : totalNeeded <= 0
        ? 100
        : Math.min(100, Math.max(0, (changedKg / totalNeeded) * 100));

    const levels = resolveIntensityLevels(direction);
    const maintenanceKcal =
      typeof dogMaintenanceKcal === 'number' && dogMaintenanceKcal > 0
        ? dogMaintenanceKcal
        : isLoss
          ? plan.ceilingKcal
          : plan.floorKcal;
    const displayKcal = isPuppyMode ? maintenanceKcal : plan.currentKcal;

    const kcalOf = (level: { key: string }) =>
      resolveIntensityKcal({
        direction,
        intensity: level.key,
        targetWeightKg: plan.targetWeightKg,
        maintenanceKcal,
      }).kcal;

    const { available: availableIntensities, currentLevel } =
      resolveAdjustableIntensities({
        direction,
        levelKcal: levels.map((level) => ({ level, kcal: kcalOf(level) })),
        currentKcal: displayKcal,
        floorKcal: plan.floorKcal,
        ceilingKcal: plan.ceilingKcal,
      });

    const detectedKey =
      plan.intensityKey && plan.intensityKey !== 'CUSTOM'
        ? plan.intensityKey
        : detectIntensityKey({
            currentKcal: displayKcal,
            levelKcal: levels.map((level) => ({ level, kcal: kcalOf(level) })),
          });

    const rawFeedback = this.parseFeedback(plan.pendingAdjustment);
    const pendingAdjustment =
      rawFeedback && rawFeedback.status === 'pending' ? rawFeedback : null;
    const remindTemplateId = await this.resolveRemindTemplateId();
    const daysInMaintenance =
      plan.status === WeightGoalPlanStatus.MAINTENANCE &&
      plan.maintenanceStartedAt instanceof Date
        ? Math.max(
            1,
            Math.min(
              90,
              Math.floor((Date.now() - plan.maintenanceStartedAt.getTime()) / DAY) + 1,
            ),
          )
        : null;
    const needsBcsRecheck = isPuppyMode
      ? Boolean(
          plan.nextReviewDate instanceof Date &&
            plan.nextReviewDate.getTime() <= Date.now(),
        )
      : plan.status === WeightGoalPlanStatus.ACTIVE &&
        shouldSuggestBcsRecheck(
          plan.startWeightKg,
          currentWeightKg,
          extra?.bcsConfirmedWeightKg,
        );

    return {
      id: plan.id,
      dogId: plan.dogId,
      direction,
      planMode,
      status: plan.status as WeightGoalPlanStatus,
      isApplied:
        plan.status === WeightGoalPlanStatus.PAUSED ||
        plan.status === WeightGoalPlanStatus.COMPLETED ||
        plan.status === WeightGoalPlanStatus.CANCELLED
          ? false
          : (plan.isApplied ?? true),
      intensityKey: detectedKey,
      maintenanceKcal,
      pendingAdjustment,
      lastWeighInFeedback: rawFeedback,
      remindEnabled: Boolean(plan.remindEnabled),
      remindHour:
        typeof plan.remindHour === 'number' ? plan.remindHour : 9,
      remindWechatQuota: Number(plan.remindWechatQuota ?? 0),
      remindTemplateId,
      weighInCycleDays: resolveWeighInCycleDays(plan.status, planMode),
      startWeightKg: plan.startWeightKg,
      startBcsScore: plan.startBcsScore,
      targetWeightKg: plan.targetWeightKg,
      suggestedTargetWeightKg: plan.suggestedTargetWeightKg,
      currentKcal: displayKcal,
      floorKcal: isPuppyMode ? maintenanceKcal : plan.floorKcal,
      ceilingKcal: isPuppyMode ? maintenanceKcal : plan.ceilingKcal,
      targetRatePercentPerWeek: plan.targetRatePercentPerWeek,
      startDate: plan.startDate.toISOString(),
      estimatedGoalDate: plan.estimatedGoalDate
        ? plan.estimatedGoalDate.toISOString()
        : null,
      nextReviewDate: plan.nextReviewDate
        ? plan.nextReviewDate.toISOString()
        : null,
      lastWeighInDate: plan.lastWeighInDate
        ? plan.lastWeighInDate.toISOString()
        : null,
      lastRatePercentPerWeek: plan.lastRatePercentPerWeek ?? null,
      pausedReason: plan.pausedReason ?? null,
      maintenanceStartedAt: plan.maintenanceStartedAt
        ? plan.maintenanceStartedAt.toISOString()
        : null,
      lastEnergyAdjustedAt:
        plan.lastEnergyAdjustedAt instanceof Date
          ? plan.lastEnergyAdjustedAt.toISOString()
          : null,
      lastBcsReviewAt:
        plan.lastBcsReviewAt instanceof Date
          ? plan.lastBcsReviewAt.toISOString()
          : null,
      daysInMaintenance,
      needsBcsRecheck,
      isSenior: Boolean(extra?.isSenior),
      currentWeightKg,
      changedKg: Math.round(changedKg * 100) / 100,
      remainingKg: Math.round(remainingKg * 100) / 100,
      progressPercent: Math.round(progressPercent),
      goalReached: isPuppyMode
        ? plan.status === WeightGoalPlanStatus.COMPLETED
        : isGoalReached({
            direction,
            currentWeightKg,
            targetWeightKg: plan.targetWeightKg,
          }),
      intensity: {
        key: detectedKey === 'CUSTOM' ? 'CUSTOM' : currentLevel.key,
        label: detectedKey === 'CUSTOM' ? '微调' : currentLevel.label,
        factor: currentLevel.factor,
      },
      availableIntensities,
      notes,
    };
  }
}
