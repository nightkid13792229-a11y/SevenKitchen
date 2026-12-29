/**
 * Dog Application Service
 * Application layer service for Dog domain operations
 */

import {
  Injectable,
  Inject,
  Logger,
  NotFoundException,
  ForbiddenException,
  BadRequestException,
  Optional,
} from '@nestjs/common';
import { randomUUID } from 'crypto';
import type { DogRepository } from '../../domain/dog/dog.repository';
import type { DogBreedRepository } from '../../domain/dog/dog-breed.repository';
import type { RecipeRepository } from '../../domain/recipe/recipe.repository';
import { PrismaService } from '../../infrastructure/prisma.service';
import { Dog } from '../../domain/dog/dog.entity';
import {
  DogGender,
  ActivityLevel,
  LifeStageOverride,
  DogSizeCategory,
  TreatInputMode,
  TreatLevel,
  MIXED_BREED_VIRTUAL_ID,
  calculateDogEnergy,
} from '../../domain';
import { DogBreed } from '../../domain/dog/dog-breed.entity';
import { GrowthCurveType } from '../../domain/dog/enums';
import { resolveDogProfileStage } from '../../domain/dog/dog-stage.service';
import { SearchGovernanceService } from '../search-governance/search-governance.service';
import { WeightGoalPlanService } from '../weight-goal-plan/weight-goal-plan.service';
import type {
  FeedingPlannerConfigData,
  UpdateFeedingPlannerConfigDto,
} from '../../interfaces/dto/dogs/feeding-planner-config.dto';

export interface CreateDogProfileDto {
  ownerId: string;
  name: string;
  breedId: string;
  customBreedName?: string | null;
  birthday: Date;
  gender: DogGender;
  isNeutered: boolean;
  currentWeightKg: number;
  bcsScore: number;
  activityLevel: ActivityLevel;
  lifeStageOverride: LifeStageOverride;
  sizeClassOverride?: DogSizeCategory | null;
  mealsPerDay?: number;
  treatInputMode?: TreatInputMode;
  treatLevel?: TreatLevel;
  manualTreatKcal?: number | null;
  medicalHistory?: string | null;
  allergyFoods?: string | null;
  pickyFoods?: string | null;
  /**
   * 「这一项是顾客亲自选的」标记。
   * 体况评分/活动量/每日餐数都有默认值，不区分确认的话定制门槛就形同虚设。
   */
  bcsScoreConfirmed?: boolean;
  activityLevelConfirmed?: boolean;
  mealsPerDayConfirmed?: boolean;
  /** 喜欢的食材（决策 7）：顾客端可写，配方设计器与 AI 会读 */
  preferredFoods?: string | null;
  /** 繁殖期信息（2026-09-29，阶段 A）：切到怀孕/哺乳时填写 */
  matingDate?: Date | string | null;
  expectedDueDate?: Date | string | null;
  deliveryDate?: Date | string | null;
  litterSize?: number | null;
}

export interface UpdateDogProfileDto {
  name?: string;
  breedId?: string;
  customBreedName?: string | null;
  birthday?: Date;
  gender?: DogGender;
  isNeutered?: boolean;
  currentWeightKg?: number;
  bcsScore?: number;
  activityLevel?: ActivityLevel;
  lifeStageOverride?: LifeStageOverride;
  sizeClassOverride?: DogSizeCategory | null;
  mealsPerDay?: number;
  treatInputMode?: TreatInputMode;
  treatLevel?: TreatLevel;
  manualTreatKcal?: number | null;
  medicalHistory?: string | null;
  allergyFoods?: string | null;
  pickyFoods?: string | null;
  /** 同 CreateDogProfileDto：只认 true，不传/false 都不清掉已有确认时间 */
  bcsScoreConfirmed?: boolean;
  activityLevelConfirmed?: boolean;
  mealsPerDayConfirmed?: boolean;
  preferredFoods?: string | null;
  /** 繁殖期信息（2026-09-29，阶段 A）：切到怀孕/哺乳时填写 */
  matingDate?: Date | string | null;
  expectedDueDate?: Date | string | null;
  deliveryDate?: Date | string | null;
  litterSize?: number | null;
}

/** 把 DTO 里的日期字符串转成 Date；空值/非法值一律返回 null */
function toNullableDate(value: Date | string | null | undefined): Date | null {
  if (value === null || value === undefined || value === '') {
    return null;
  }
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

export interface CalcPreviewResult {
  rer: number;
  totalDer: number;
  finalFoodKcal: number;
  baselineFinalFoodKcal?: number;
  treatDeduction: number;
  isTreatCapped: boolean;
  dailyIntakeG?: number;
  /** 这个能量是哪来的：计划生效期间为 'PLAN'，否则是算法默认输出（阶段 D1） */
  energySource?: 'PLAN' | 'ALGORITHM';
  /** 计划值（仅 energySource === 'PLAN' 时有） */
  planKcal?: number | null;
  planMode?: 'STANDARD' | 'PUPPY_BODY_CONDITION';
  planDirection?: string | null;
  planStatus?: string | null;
  /**
   * 没有食谱时用于估算克数的能量密度（已上架食谱的中位数）。
   * 只作展示，不参与计价或制作单。
   */
  estimatedEnergyDensityKcalPerKg?: number;
  /** 按上面那个密度估算的每日克数（约数，页面要带「约」字） */
  estimatedDailyIntakeG?: number;
  calcDetails?: Record<string, any>;
}

export interface CalcForRecipeResult {
  rer: number;
  totalDer: number;
  finalFoodKcal: number;
  baselineFinalFoodKcal?: number;
  treatDeduction: number;
  isTreatCapped: boolean;
  dailyIntakeG: number;
  baselineDailyIntakeG?: number;
  perMealIntakeG: number;
  mealsPerDay: number;
  energySource?: 'PLAN' | 'ALGORITHM';
  planKcal?: number | null;
  planMode?: 'STANDARD' | 'PUPPY_BODY_CONDITION';
  planDirection?: string | null;
  planStatus?: string | null;
}

/**
 * 仓储令牌。
 *
 * `DOG_REPOSITORY` / `DOG_BREED_REPOSITORY` 定义在 `./repository-tokens`
 * 而不是这里 —— 本文件要注入 WeightGoalPlanService，而它又要用这两个令牌，
 * 定义在这里会形成循环 import（详见那个文件的说明）。
 * 这里 import 后再 re-export，本文件自己能用，既有
 * `from '../dog/dog.service'` 的写法也继续可用。
 */
import {
  DOG_REPOSITORY,
  DOG_BREED_REPOSITORY,
} from './repository-tokens';

export { DOG_REPOSITORY, DOG_BREED_REPOSITORY };

export const RECIPE_REPOSITORY = Symbol('RecipeRepository');
export const PRISMA_SERVICE = Symbol('PrismaService');
const MAX_BREED_SEARCH_EXPANSION_TERMS = 8;
const BREED_DESCRIPTOR_PATTERN = /(小型|中型|大型|巨型|标准|迷你|玩具|微型)/g;
type BreedTokenSource = 'name' | 'derived' | 'alias';

interface BreedSearchToken {
  value: string;
  source: BreedTokenSource;
}

@Injectable()
export class DogService {
  private readonly logger = new Logger(DogService.name);

  constructor(
    @Inject(DOG_REPOSITORY)
    private readonly dogRepository: DogRepository,
    @Inject(DOG_BREED_REPOSITORY)
    private readonly dogBreedRepository: DogBreedRepository,
    @Inject(RECIPE_REPOSITORY)
    private readonly recipeRepository: RecipeRepository, // TODO: Will be used for recipe-based calculations
    @Inject(PRISMA_SERVICE)
    private readonly prisma: PrismaService,
    /**
     * 体重管理计划（阶段 D1/D2）。
     *
     * 注入它是为了让 `calcPreview` 输出的能量**反映计划**——
     * 计划生效时该狗的每日能量目标就是计划值，而不是算法默认维持量。
     * 狗狗详情的三个出口都走 calcPreview，改这一处就全覆盖了。
     *
     * 不会成环：WeightGoalPlanService 依赖的是 DOG_REPOSITORY 这个**工厂 provider**，
     * 不是 DogService 本身。
     */
    private readonly weightGoalPlanService: WeightGoalPlanService,
    @Optional()
    private readonly searchGovernanceService?: SearchGovernanceService,
  ) {
    // Suppress unused warning - will be used in future implementations
    void this.recipeRepository;
  }

  async searchBreeds(keyword?: string | null): Promise<DogBreed[]> {
    const trimmed = keyword?.trim() ?? '';
    const breeds = await this.dogBreedRepository.findAll();
    if (!trimmed) {
      return breeds;
    }

    const searchTerms = await this.expandBreedSearchTerms(trimmed);

    const results = breeds
      .map((breed) => ({
        breed,
        score: this.getBreedSearchScore(breed, searchTerms),
      }))
      .filter((item) => item.score > 0)
      .sort((left, right) => {
        const scoreDiff = right.score - left.score;
        if (scoreDiff !== 0) {
          return scoreDiff;
        }

        if (Boolean(right.breed.isCommon) !== Boolean(left.breed.isCommon)) {
          return Number(Boolean(right.breed.isCommon)) - Number(Boolean(left.breed.isCommon));
        }

        if (left.breed.name.length !== right.breed.name.length) {
          return left.breed.name.length - right.breed.name.length;
        }

        return left.breed.name.localeCompare(right.breed.name, 'zh-Hans-CN');
      })
      .map((item) => item.breed);

    await this.recordBreedSearch(trimmed, results.length);

    return results;
  }

  private async recordBreedSearch(rawQuery: string, resultCount: number) {
    if (!rawQuery.trim()) {
      return;
    }

    try {
      await this.searchGovernanceService?.recordSearchEvent({
        domain: 'BREED',
        source: 'DOG_BREED_SEARCH',
        rawQuery,
        resultCount,
      });
    } catch {
      this.logger.warn('Breed search logging failed');
    }
  }

  private async expandBreedSearchTerms(keyword: string): Promise<string[]> {
    let expanded: string[] = [];
    try {
      expanded =
        (await this.searchGovernanceService?.expandQuery('BREED', keyword)) ?? [];
    } catch {
      this.logger.warn(
        'Breed search governance expansion failed; falling back to original query',
      );
    }

    const seen = new Set<string>();
    return [keyword, ...expanded]
      .map((term) => term.trim())
      .filter((term) => {
        const normalized = this.normalizeBreedSearchText(term);
        if (!normalized || seen.has(normalized)) {
          return false;
        }
        seen.add(normalized);
        return true;
      })
      .slice(0, MAX_BREED_SEARCH_EXPANSION_TERMS);
  }

  private getBreedSearchScore(breed: DogBreed, searchTerms: string[]): number {
    const breedTokens = this.getBreedSearchTokens(breed);

    return searchTerms.reduce((bestScore, term, termIndex) => {
      const termScore = this.getTermSearchScore(breedTokens, term);
      if (termScore <= 0) {
        return bestScore;
      }

      return Math.max(
        bestScore,
        (MAX_BREED_SEARCH_EXPANSION_TERMS - termIndex) * 1000 + termScore,
      );
    }, 0);
  }

  private getTermSearchScore(breedTokens: BreedSearchToken[], term: string): number {
    const termVariants = this.buildBreedTokenVariants(term);
    return breedTokens.reduce((bestScore, token) => {
      const tokenScore = termVariants.reduce((bestVariantScore, variant) => {
        if (token.value === variant) {
          return Math.max(bestVariantScore, this.getExactBreedTokenScore(token.source));
        }

        if (token.value.startsWith(variant) || variant.startsWith(token.value)) {
          return Math.max(bestVariantScore, this.getPrefixBreedTokenScore(token.source));
        }

        if (token.value.includes(variant) || variant.includes(token.value)) {
          return Math.max(bestVariantScore, this.getContainsBreedTokenScore(token.source));
        }

        return bestVariantScore;
      }, 0);

      return Math.max(bestScore, tokenScore);
    }, 0);
  }

  private getExactBreedTokenScore(source: BreedTokenSource): number {
    if (source === 'name') {
      return 120;
    }

    if (source === 'derived') {
      return 115;
    }

    return 110;
  }

  private getPrefixBreedTokenScore(source: BreedTokenSource): number {
    if (source === 'alias') {
      return 95;
    }

    return source === 'name' ? 100 : 98;
  }

  private getContainsBreedTokenScore(source: BreedTokenSource): number {
    if (source === 'alias') {
      return 85;
    }

    return source === 'name' ? 90 : 88;
  }

  private getBreedSearchTokens(breed: DogBreed): BreedSearchToken[] {
    const seen = new Set<string>();
    const tokens: BreedSearchToken[] = [];
    const addTokens = (values: string[], source: BreedTokenSource) => {
      values.forEach((value) => {
        if (!value) {
          return;
        }

        const dedupeKey = `${source}:${value}`;
        if (seen.has(dedupeKey)) {
          return;
        }

        seen.add(dedupeKey);
        tokens.push({ value, source });
      });
    };

    addTokens(this.buildBreedTokenVariants(breed.name), 'name');
    addTokens(
      this.buildBreedTokenVariants(breed.name.split(/[（(]/)[0] || ''),
      'derived',
    );
    (breed.aliases ?? []).forEach((alias) => {
      addTokens(this.buildBreedTokenVariants(alias), 'alias');
    });

    return tokens;
  }

  private buildBreedTokenVariants(value: string): string[] {
    const normalized = this.normalizeBreedSearchText(value);
    if (!normalized) {
      return [];
    }

    const withoutDescriptors = normalized.replace(BREED_DESCRIPTOR_PATTERN, '');
    const withoutSuffix = normalized.replace(/[犬狗]/g, '');
    const withoutDescriptorsAndSuffix = withoutDescriptors.replace(/[犬狗]/g, '');

    return Array.from(
      new Set([
        normalized,
        withoutDescriptors,
        withoutSuffix,
        withoutDescriptorsAndSuffix,
      ]),
    ).filter((token) => token.length > 0);
  }

  private normalizeBreedSearchText(value: string): string {
    return value
      .normalize('NFKC')
      .trim()
      .toLocaleLowerCase()
      .replace(/\s+/g, '')
      .replace(/[()（）【】[\]{}_\-\\/·•.,，。:：;；'"`]/g, '');
  }

  /**
   * Create a new dog profile
   */
  async createDogProfile(dto: CreateDogProfileDto): Promise<Dog> {
    const id = randomUUID();
    // 只有混血/自定义通道才允许保存手填品种名，避免「标准品种 + 手填词」脏数据
    const normalizedCustomBreedName =
      dto.breedId === MIXED_BREED_VIRTUAL_ID
        ? dto.customBreedName?.trim() || null
        : null;

    const dog = new Dog(
      id,
      dto.ownerId,
      dto.name,
      dto.breedId,
      normalizedCustomBreedName,
      dto.birthday,
      dto.gender,
      dto.isNeutered,
      dto.currentWeightKg,
      dto.bcsScore,
      dto.activityLevel,
      dto.lifeStageOverride,
      dto.sizeClassOverride ?? null,
      dto.mealsPerDay ?? 2,
      dto.treatInputMode ?? TreatInputMode.ESTIMATE_LEVEL,
      dto.treatLevel ?? TreatLevel.LOW,
      dto.manualTreatKcal ?? null,
      dto.medicalHistory ?? null,
      dto.allergyFoods ?? null,
      dto.pickyFoods ?? null,
      0, // 下面算完再填
      null, // avatarUrl：建档流程不设置头像
      new Date(), // weightUpdatedAt：建档时的体重就是当下录的
      // 确认状态：只有前端明确说"顾客点过这一项"才记确认时间。
      // 体况评分/活动量/每日餐数都有默认值，不区分确认的话，门槛就永远拦不住人。
      dto.bcsScoreConfirmed ? new Date() : null,
      dto.bcsScoreConfirmed ? dto.currentWeightKg : null,
      dto.activityLevelConfirmed ? new Date() : null,
      dto.mealsPerDayConfirmed ? new Date() : null,
      dto.preferredFoods ?? null,
      // 繁殖期信息（2026-09-29，阶段 A）
      toNullableDate(dto.matingDate),
      toNullableDate(dto.expectedDueDate),
      toNullableDate(dto.deliveryDate),
      dto.litterSize ?? null,
    );

    // 先把「会抛错的部分」全部做完，最后才落库。
    //
    // 2026-09-21 复盘：原实现是先 save 再计算。计算一旦失败（最典型的是混血犬
    // 没有选体型，dog-calc 会直接抛错），用户收到的是「创建失败」，
    // 但那条狗已经写进数据库了 —— 用户重试就会多出一条重复档案。
    // 现在任何校验/计算异常都发生在写库之前，失败就是真的什么都没留下。
    const breed = await this.loadBreedForCalculation(dog.breedId);
    const calcResult = calculateDogEnergy(dog, undefined, breed);
    dog.cachedTargetFoodKcal = Math.round(calcResult.finalFoodKcal);

    return this.dogRepository.save(dog);
  }

  /**
   * 载入品种用于能量计算。
   *
   * 品种必须真实存在 —— 混血犬使用虚拟品种 ID，不查库。
   * 原先品种查不到时会静默按「中型犬」继续算，档案里的体型判断会悄悄失真；
   * 这里改为明确报错，让前端提示用户重新选择品种。
   */
  private async loadBreedForCalculation(breedId: string): Promise<DogBreed | null> {
    const breed = await this.dogBreedRepository.findById(breedId);

    if (!breed && breedId !== MIXED_BREED_VIRTUAL_ID) {
      throw new BadRequestException('品种不存在，请重新选择品种');
    }

    return breed;
  }

  /**
   * Update dog profile
   * Recalculates cachedTargetFoodKcal if relevant fields changed
   */
  async updateDogProfile(
    dogId: string,
    dto: UpdateDogProfileDto,
  ): Promise<Dog> {
    const dog = await this.dogRepository.findById(dogId);
    if (!dog) {
      throw new Error(`Dog not found: ${dogId}`);
    }

    // Fields that require recalculation
    const fieldsRequiringRecalc = [
      'breedId',
      'birthday',
      'currentWeightKg',
      'bcsScore',
      'activityLevel',
      'lifeStageOverride',
      'matingDate',
      'expectedDueDate',
      'deliveryDate',
      'litterSize',
      'sizeClassOverride',
      'isNeutered',
      'treatInputMode',
      'treatLevel',
      'manualTreatKcal',
    ];

    // Check if any relevant field changed
    const needsRecalc = fieldsRequiringRecalc.some(
      (field) => dto[field as keyof UpdateDogProfileDto] !== undefined,
    );

    // 繁殖期日期先在写入实体前转换为 Date | null，避免字符串中间态落进实体字段。
    // 同时保障「标准品种」与「手填品种名」互斥，杜绝脏数据回流。
    const effectiveBreedId = dto.breedId ?? dog.breedId;
    const normalizedCustomBreedUpdate =
      effectiveBreedId !== MIXED_BREED_VIRTUAL_ID
        ? { customBreedName: null }
        : dto.customBreedName !== undefined
          ? { customBreedName: dto.customBreedName?.trim() || null }
          : {};

    const normalizedUpdates: UpdateDogProfileDto = {
      ...dto,
      ...normalizedCustomBreedUpdate,
      ...(dto.matingDate !== undefined
        ? { matingDate: toNullableDate(dto.matingDate) }
        : {}),
      ...(dto.expectedDueDate !== undefined
        ? { expectedDueDate: toNullableDate(dto.expectedDueDate) }
        : {}),
      ...(dto.deliveryDate !== undefined
        ? { deliveryDate: toNullableDate(dto.deliveryDate) }
        : {}),
      ...(dto.litterSize !== undefined
        ? { litterSize: dto.litterSize ?? null }
        : {}),
    };

    // Apply updates
    dog.updateProfile(normalizedUpdates as Partial<Dog>);

    // 确认状态：只有顾客这次真的点了那一项，才刷新确认时间。
    // 只认 true —— 不传或传 false 都不清掉已有确认（改个名字不该让确认状态失效）。
    if (dto.bcsScoreConfirmed) {
      dog.bcsScoreConfirmedAt = new Date();
      // 阶段 C8：同时记下确认时的体重，供「体重变化 ≥5% 提醒重评」使用
      dog.bcsConfirmedWeightKg = dog.currentWeightKg;
    }
    if (dto.activityLevelConfirmed) {
      dog.activityLevelConfirmedAt = new Date();
    }
    if (dto.mealsPerDayConfirmed) {
      dog.mealsPerDayConfirmedAt = new Date();
    }

    // Recalculate if needed (use updated breedId)
    if (needsRecalc) {
      const breed = await this.dogBreedRepository.findById(dog.breedId);
      const calcResult = calculateDogEnergy(dog, undefined, breed);
      dog.cachedTargetFoodKcal = Math.round(calcResult.finalFoodKcal);
    }

    const saved = await this.dogRepository.save(dog);

    // 阶段 A & V3.0 临床护栏闭环：狗狗切为怀孕/哺乳期时，自动暂停进行中的体重管理计划
    if (
      dto.lifeStageOverride === LifeStageOverride.PREGNANCY ||
      dto.lifeStageOverride === LifeStageOverride.LACTATION
    ) {
      const reason =
        dto.lifeStageOverride === LifeStageOverride.PREGNANCY
          ? '怀孕期营养保护自动暂停'
          : '哺乳期营养保护自动暂停';
      await this.weightGoalPlanService
        ?.pauseForReproduction?.(dogId, reason)
        ?.catch((err) =>
          this.logger.warn(
            `孕哺期自动暂停体重计划失败（dogId=${dogId}）：${err?.message || err}`,
          ),
        );
    }

    return saved;
  }

  async deleteDogProfile(customerId: string, dogId: string): Promise<void> {
    const dog = await this.dogRepository.findById(dogId);

    if (!dog) {
      throw new NotFoundException('Dog not found');
    }

    if (dog.ownerId !== customerId) {
      throw new ForbiddenException('Access denied');
    }

    const orderCount = await this.prisma.order.count({
      where: {
        dogId,
      },
    });

    if (orderCount > 0) {
      // 文案与 dogs.controller 里客户可见的删除拦截保持一致（中文），
      // 避免一旦这个方法被接到对外链路就把英文报错弹给用户。
      throw new BadRequestException(
        `当前宠物存在 ${orderCount} 条关联订单，档案需保留用于订单记录，暂不支持删除`,
      );
    }

    await this.dogRepository.delete(dogId);
  }

  /**
   * Calculate energy requirement preview
   * Pure calculation function - no database writes
   */
  async calcPreview(dogId: string): Promise<CalcPreviewResult> {
    const dog = await this.dogRepository.findById(dogId);
    if (!dog) {
      throw new Error(`Dog not found: ${dogId}`);
    }

    // Load breed for calculation
    const breed = await this.dogBreedRepository.findById(dog.breedId);

    // Calculate with detailed breakdown for UI display
    const calcResult = calculateDogEnergy(dog, undefined, breed, true);

    /**
     * 计划生效时改用计划值（阶段 D1/D2）。
     *
     * ⚠️ 口径：计划的 currentKcal 是从 RER 推导的**毛值**，与算法的 gross 同一层，
     * 所以替换的是毛值，**零食仍要照常扣减**。
     * 两版算法都满足 `gross = finalFoodKcal + treatDeduction`。
     */
    const override = await this.weightGoalPlanService.applyActivePlanOverride(
      dogId,
      calcResult.finalFoodKcal + calcResult.treatDeduction,
      calcResult.treatDeduction,
      {
        treatInputMode: dog.treatInputMode,
        treatLevel: dog.treatLevel,
        manualTreatKcal: dog.manualTreatKcal,
      },
    );

    const finalFoodKcal = override.finalFoodKcal;

    /**
     * 克数按同一比例缩放。
     *
     * 原来的 `dailyIntakeG / finalFoodKcal` 就是能量密度的倒数，
     * 所以换了能量之后 `新克数 = 新能量 × 旧克数 ÷ 旧能量`，
     * 不需要把密度再反解出来。
     */
    const dailyIntakeG =
      calcResult.dailyIntakeG === undefined ||
      calcResult.finalFoodKcal <= 0
        ? calcResult.dailyIntakeG
        : (finalFoodKcal * calcResult.dailyIntakeG) /
          calcResult.finalFoodKcal;

    /**
     * 没有食谱时的估算克数（阶段 D2）。
     *
     * 定制页在**还没有食谱**的时候就要给顾客一个「每天约多少克」的概念，
     * 而克数必须要有能量密度。原先这里没有密度，页面显示的是「约 0 克」。
     *
     * 用**已上架食谱的中位数**而不是拍一个常数 —— 菜谱结构变了它跟着变，
     * 不会悄悄失真。明确标成 estimate，页面也带「约」字。
     */
    const estimatedDensity = await this.resolveEstimatedEnergyDensity();
    const estimatedDailyIntakeG =
      estimatedDensity && estimatedDensity > 0
        ? (finalFoodKcal / estimatedDensity) * 1000
        : undefined;

    return {
      rer: calcResult.rer,
      totalDer: override.grossKcal,
      finalFoodKcal,
      baselineFinalFoodKcal: calcResult.finalFoodKcal,
      treatDeduction:
        override.treatDeductionOverride !== undefined
          ? override.treatDeductionOverride
          : calcResult.treatDeduction,
      isTreatCapped:
        override.isTreatCappedOverride !== undefined
          ? override.isTreatCappedOverride
          : override.treatDeductionOverride === 0
            ? false
            : calcResult.isTreatCapped,
      dailyIntakeG,
      energySource: override.source,
      planKcal: override.planKcal,
      planMode: override.planMode ?? 'STANDARD',
      planDirection: override.direction ?? null,
      planStatus: override.status ?? null,
      estimatedEnergyDensityKcalPerKg: estimatedDensity ?? undefined,
      estimatedDailyIntakeG,
      calcDetails: calcResult.calcDetails,
    };
  }

  /** 估算密度的缓存（食谱目录变动不频繁，5 分钟足够，避免每次详情都聚合一遍） */
  private estimatedDensityCache: { value: number | null; at: number } | null =
    null;

  /**
   * 估算用的能量密度：**已上架食谱的中位数**（kcal/kg）。
   *
   * 只用于「还没有食谱时」给顾客一个量级概念，不参与任何计价或制作单。
   * 没有已上架食谱时返回 null，页面就不显示克数（而不是显示 0）。
   */
  private async resolveEstimatedEnergyDensity(): Promise<number | null> {
    const TTL_MS = 5 * 60 * 1000;
    if (
      this.estimatedDensityCache &&
      Date.now() - this.estimatedDensityCache.at < TTL_MS
    ) {
      return this.estimatedDensityCache.value;
    }

    let value: number | null = null;
    try {
      const rows = await this.prisma.recipe.findMany({
        where: { status: 'PUBLIC' },
        select: { energyDensityKcalPerKg: true },
      });
      const values = rows
        .map((r) => r.energyDensityKcalPerKg)
        .filter((v) => typeof v === 'number' && v > 0)
        .sort((a, b) => a - b);

      if (values.length > 0) {
        const mid = Math.floor(values.length / 2);
        value =
          values.length % 2 === 1
            ? values[mid]
            : (values[mid - 1] + values[mid]) / 2;
      }
    } catch {
      // 估算失败不该连累详情接口 —— 克数不显示即可
      value = null;
    }

    this.estimatedDensityCache = { value, at: Date.now() };
    return value;
  }

  /**
   * CalcForRecipe - Calculate dog energy needs for a specific recipe
   * This version includes the recipe's energy density to calculate daily intake in grams
   * Used in cart and checkout flows
   */
  async calcForRecipe(
    dogId: string,
    recipeId: string,
  ): Promise<CalcForRecipeResult> {
    const dog = await this.dogRepository.findById(dogId);
    if (!dog) {
      throw new Error(`Dog not found: ${dogId}`);
    }

    // Load recipe to get energy density
    const recipe = await this.recipeRepository.findById(recipeId);
    if (!recipe) {
      throw new Error(`Recipe not found: ${recipeId}`);
    }

    // Load breed for calculation
    const breed = await this.dogBreedRepository.findById(dog.breedId);

    // Calculate with recipe energy density
    const calcResult = calculateDogEnergy(
      dog,
      recipe.energyDensityKcalPerKg,
      breed,
      true,
    );

    const override = await this.weightGoalPlanService.applyActivePlanOverride(
      dogId,
      calcResult.finalFoodKcal + calcResult.treatDeduction,
      calcResult.treatDeduction,
      {
        treatInputMode: dog.treatInputMode,
        treatLevel: dog.treatLevel,
        manualTreatKcal: dog.manualTreatKcal,
      },
    );
    const finalFoodKcal = override.finalFoodKcal;
    const baselineDailyIntakeG = Math.round(calcResult.dailyIntakeG || 0);
    const dailyIntakeG =
      recipe.energyDensityKcalPerKg > 0
        ? Math.round((finalFoodKcal / recipe.energyDensityKcalPerKg) * 1000)
        : baselineDailyIntakeG;
    const perMealG = dailyIntakeG
      ? Math.round(dailyIntakeG / dog.mealsPerDay)
      : 0;

    return {
      rer: calcResult.rer,
      totalDer: override.grossKcal,
      finalFoodKcal,
      baselineFinalFoodKcal: Math.round(calcResult.finalFoodKcal),
      treatDeduction:
        override.treatDeductionOverride !== undefined
          ? override.treatDeductionOverride
          : calcResult.treatDeduction,
      isTreatCapped:
        override.isTreatCappedOverride !== undefined
          ? override.isTreatCappedOverride
          : override.treatDeductionOverride === 0
            ? false
            : calcResult.isTreatCapped,
      dailyIntakeG,
      baselineDailyIntakeG,
      perMealIntakeG: perMealG,
      mealsPerDay: dog.mealsPerDay,
      energySource: override.source,
      planKcal: override.planKcal,
      planMode: override.planMode ?? 'STANDARD',
      planDirection: override.direction ?? null,
      planStatus: override.status ?? null,
    };
  }

  // ==================== Breed Management Methods ====================

  /**
   * Create new breed
   */
  async createBreed(dto: CreateBreedDto): Promise<DogBreed> {
    const exists = await this.dogBreedRepository.existsByName(dto.name);
    if (exists) {
      throw new Error(`Breed with name "${dto.name}" already exists`);
    }

    const breed = new DogBreed(
      randomUUID(),
      dto.name,
      this.normalizeBreedAliases(dto.name, dto.aliases),
      dto.sizeCategory,
      dto.growthCurveType,
      dto.adultAgeMonths,
      dto.seniorAgeYears,
      dto.averageAdultWeightKg ?? null,
      dto.isCommon ?? false,
      // 体况问卷的选项换算表；不传则用标准分
      dto.bcsScoreMap ?? [],
    );

    return this.dogBreedRepository.save(breed);
  }

  /**
   * Update breed
   */
  async updateBreed(id: string, dto: UpdateBreedDto): Promise<DogBreed> {
    const existing = await this.dogBreedRepository.findById(id);
    if (!existing) {
      throw new Error(`Breed not found: ${id}`);
    }

    if (dto.name) {
      const exists = await this.dogBreedRepository.existsByName(dto.name, id);
      if (exists) {
        throw new Error(`Breed with name "${dto.name}" already exists`);
      }
    }

    const updated = new DogBreed(
      id,
      dto.name ?? existing.name,
      this.normalizeBreedAliases(
        dto.name ?? existing.name,
        dto.aliases ?? existing.aliases,
      ),
      dto.sizeCategory ?? existing.sizeCategory,
      dto.growthCurveType ?? existing.growthCurveType,
      dto.adultAgeMonths ?? existing.adultAgeMonths,
      dto.seniorAgeYears ?? existing.seniorAgeYears,
      dto.averageAdultWeightKg !== undefined
        ? dto.averageAdultWeightKg
        : existing.averageAdultWeightKg,
      dto.isCommon ?? existing.isCommon,
      dto.bcsScoreMap !== undefined ? dto.bcsScoreMap : existing.bcsScoreMap,
    );

    const result = await this.dogBreedRepository.update(id, updated);
    if (!result) {
      throw new Error(`Failed to update breed: ${id}`);
    }
    return result;
  }

  /**
   * Delete breed
   */
  async deleteBreed(id: string): Promise<void> {
    const exists = await this.dogBreedRepository.findById(id);
    if (!exists) {
      throw new Error(`Breed not found: ${id}`);
    }

    await this.dogBreedRepository.delete(id);
  }

  /**
   * Check breed usage
   */
  async checkBreedUsage(id: string): Promise<{
    count: number;
    dogs: Array<{ id: string; name: string; ownerId: string }>;
  }> {
    const count = await this.dogBreedRepository.countUsage(id);
    const dogs = await this.dogBreedRepository.findUsage(id, 10);
    return { count, dogs };
  }

  async recordBreedSearchMiss(rawQuery: string): Promise<void> {
    const trimmed = String(rawQuery ?? '').trim();
    if (!trimmed || trimmed.length > 100) {
      return;
    }

    try {
      await this.searchGovernanceService?.recordSearchEvent({
        domain: 'BREED',
        source: 'MINIAPP_BREED_SEARCH',
        rawQuery: trimmed,
        resultCount: 0,
      });
    } catch {
      this.logger.warn('Breed search miss logging failed');
    }
  }

  /**
   * 辅助方法：把 Prisma dog 行组装成领域实体，供归并预演与缓存热量重算复用。
   */
  private mapRawDogRecordToDomain(
    row: any,
    overrides?: {
      breedId?: string;
      customBreedName?: string | null;
      sizeClassOverride?: DogSizeCategory | null;
    },
  ): Dog {
    return new Dog(
      row.id,
      row.ownerId,
      row.name,
      overrides?.breedId ?? row.breedId,
      overrides && overrides.customBreedName !== undefined
        ? overrides.customBreedName
        : (row.customBreedName ?? null),
      row.birthday instanceof Date ? row.birthday : new Date(row.birthday),
      row.gender as DogGender,
      Boolean(row.isNeutered),
      Number(row.currentWeightKg),
      Number(row.bcsScore),
      row.activityLevel as ActivityLevel,
      row.lifeStageOverride as LifeStageOverride,
      overrides && overrides.sizeClassOverride !== undefined
        ? overrides.sizeClassOverride
        : ((row.sizeClassOverride as DogSizeCategory | null) ?? null),
      Number(row.mealsPerDay ?? 2),
      row.treatInputMode as TreatInputMode,
      row.treatLevel as TreatLevel,
      row.manualTreatKcal ?? null,
      row.medicalHistory ?? null,
      row.allergyFoods ?? null,
      row.pickyFoods ?? null,
      Number(row.cachedTargetFoodKcal ?? 0),
      row.avatarUrl ?? null,
      row.weightUpdatedAt ?? null,
      row.bcsScoreConfirmedAt ?? null,
      row.bcsConfirmedWeightKg ?? null,
      row.activityLevelConfirmedAt ?? null,
      row.mealsPerDayConfirmedAt ?? null,
      row.preferredFoods ?? null,
      row.matingDate ?? null,
      row.expectedDueDate ?? null,
      row.deliveryDate ?? null,
      row.litterSize ?? null,
    );
  }

  /**
   * 评估一批狗狗切换品种前后的生命阶段与每日推荐热量变化，确保运营在后台预览就能看见老客风险，
   * 并在落盘时同步刷新 cachedTargetFoodKcal。
   */
  private evaluateBreedMigrationImpact(params: {
    dogRows: any[];
    orderCountMap: Map<string, number>;
    beforeBreedResolver: (row: any) => DogBreed | null;
    targetBreed: DogBreed;
    nextSizeResolver: (row: any) => DogSizeCategory | null;
    nextCustomBreedName: string | null;
  }) {
    const asOf = new Date();
    let stageFlipCount = 0;
    let kcalDeltaCount = 0;
    let orderedAnomalyCount = 0;
    const updates: Array<{
      id: string;
      nextSizeClassOverride: DogSizeCategory | null;
      nextCachedTargetFoodKcal: number;
    }> = [];

    for (const row of params.dogRows) {
      const beforeBreed = params.beforeBreedResolver(row);
      const nextSize = params.nextSizeResolver(row);
      const beforeDog = this.mapRawDogRecordToDomain(row);
      const afterDog = this.mapRawDogRecordToDomain(row, {
        breedId: params.targetBreed.id,
        customBreedName: params.nextCustomBreedName,
        sizeClassOverride: nextSize,
      });

      const beforeStage = resolveDogProfileStage(
        {
          birthday: beforeDog.birthday,
          gender: beforeDog.gender,
          activityLevel: beforeDog.activityLevel,
          lifeStageOverride: beforeDog.lifeStageOverride,
          sizeClassOverride: beforeDog.sizeClassOverride,
          now: asOf,
        },
        beforeBreed,
      ).effectiveLifeStage;
      const afterStage = resolveDogProfileStage(
        {
          birthday: afterDog.birthday,
          gender: afterDog.gender,
          activityLevel: afterDog.activityLevel,
          lifeStageOverride: afterDog.lifeStageOverride,
          sizeClassOverride: afterDog.sizeClassOverride,
          now: asOf,
        },
        params.targetBreed,
      ).effectiveLifeStage;

      const beforeKcal = Math.round(
        calculateDogEnergy(beforeDog, undefined, beforeBreed).finalFoodKcal,
      );
      const afterKcal = Math.round(
        calculateDogEnergy(afterDog, undefined, params.targetBreed)
          .finalFoodKcal,
      );

      const stageFlipped = beforeStage !== afterStage;
      const kcalChanged = Math.abs(beforeKcal - afterKcal) > 5;
      if (stageFlipped) stageFlipCount += 1;
      if (kcalChanged) kcalDeltaCount += 1;
      if (
        (stageFlipped || kcalChanged) &&
        (params.orderCountMap.get(row.id) ?? 0) > 0
      ) {
        orderedAnomalyCount += 1;
      }

      updates.push({
        id: row.id,
        nextSizeClassOverride: nextSize,
        nextCachedTargetFoodKcal: afterKcal,
      });
    }

    return {
      stageFlipCount,
      kcalDeltaCount,
      orderedAnomalyCount,
      updates,
    };
  }

  /**
   * 将某个自定义品种词归并到目标标准品种：
   * - 可选将该词追加为目标品种别名；
   * - 将该词下的历史狗狗档案迁移到目标标准品种，100% 保留原手动体型与体况分，并同步刷新缓存热量；
   * - 支持 dryRun 预演返回受影响数量、曾下单老客数以及阶段/热量跳变预检结果。
   */
  async mergeCustomBreedToStandard(params: {
    customBreedName: string;
    targetBreedId: string;
    addAsAlias?: boolean;
    dryRun?: boolean;
  }): Promise<{
    customBreedName: string;
    targetBreedId: string;
    targetBreedName: string;
    affectedDogCount: number;
    orderedDogCount: number;
    stageFlipCount: number;
    kcalDeltaCount: number;
    orderedAnomalyCount: number;
    aliasAdded: boolean;
    dryRun: boolean;
    sampleDogs: Array<{
      id: string;
      name: string;
      currentWeightKg: number;
      sizeClassOverride: string | null;
      orderCount: number;
    }>;
  }> {
    const trimmed = String(params.customBreedName ?? '').trim();
    if (!trimmed) {
      throw new BadRequestException('自定义品种名称不能为空');
    }
    if (
      !params.targetBreedId ||
      params.targetBreedId === MIXED_BREED_VIRTUAL_ID
    ) {
      throw new BadRequestException('请选择有效的目标标准品种');
    }

    const targetBreed = await this.dogBreedRepository.findById(
      params.targetBreedId,
    );
    if (!targetBreed) {
      throw new BadRequestException('目标标准品种不存在');
    }

    const matchedDogs = await this.prisma.$queryRaw<
      Array<{
        id: string;
        name: string;
        current_weight_kg: number;
        size_class_override: string | null;
        order_count: bigint;
      }>
    >`
      SELECT
        d.id,
        d.name,
        d.current_weight_kg,
        d.size_class_override::text AS size_class_override,
        (
          (SELECT COUNT(*) FROM "order" o WHERE o.dog_id = d.id) +
          (SELECT COUNT(*) FROM custom_recipe_order c WHERE c.dog_id = d.id)
        ) AS order_count
      FROM dog d
      WHERE d.custom_breed_name IS NOT NULL
        AND BTRIM(d.custom_breed_name) = ${trimmed}
      ORDER BY order_count DESC, d.created_at DESC
    `;

    const affectedDogCount = matchedDogs.length;
    const orderCountMap = new Map(
      matchedDogs.map((item) => [item.id, Number(item.order_count)]),
    );
    const orderedDogCount = matchedDogs.filter(
      (item) => Number(item.order_count) > 0,
    ).length;
    const sampleDogs = matchedDogs.slice(0, 10).map((item) => ({
      id: item.id,
      name: item.name,
      currentWeightKg: Number(item.current_weight_kg),
      sizeClassOverride: item.size_class_override,
      orderCount: Number(item.order_count),
    }));

    const dogIds = matchedDogs.map((item) => item.id);
    const fullDogRows =
      dogIds.length > 0
        ? await this.prisma.dog.findMany({ where: { id: { in: dogIds } } })
        : [];
    const existingBreedIds = Array.from(
      new Set(
        fullDogRows
          .map((r) => r.breedId)
          .filter((id) => id && id !== MIXED_BREED_VIRTUAL_ID),
      ),
    );
    const existingBreedMap = new Map<string, DogBreed>();
    for (const bid of existingBreedIds) {
      const found = await this.dogBreedRepository.findById(bid);
      if (found) existingBreedMap.set(bid, found);
    }

    const impact = this.evaluateBreedMigrationImpact({
      dogRows: fullDogRows,
      orderCountMap,
      beforeBreedResolver: (row) => existingBreedMap.get(row.breedId) ?? null,
      targetBreed,
      nextSizeResolver: (row) => {
        if (row.sizeClassOverride) {
          return row.sizeClassOverride as DogSizeCategory;
        }
        // 万一历史手填档案未写手动体型，此前实际按中型兜底；目标品种非中型时保留原中型防跳变
        const prevBreed = existingBreedMap.get(row.breedId);
        const prevSize = prevBreed?.sizeCategory ?? DogSizeCategory.MEDIUM;
        return prevSize !== targetBreed.sizeCategory ? prevSize : null;
      },
      nextCustomBreedName: null,
    });

    const addAsAlias = params.addAsAlias !== false;
    const nextAliases = addAsAlias
      ? this.normalizeBreedAliases(targetBreed.name, [
          ...targetBreed.aliases,
          trimmed,
        ])
      : targetBreed.aliases;
    const aliasAdded =
      addAsAlias && nextAliases.length > targetBreed.aliases.length;

    if (params.dryRun) {
      return {
        customBreedName: trimmed,
        targetBreedId: targetBreed.id,
        targetBreedName: targetBreed.name,
        affectedDogCount,
        orderedDogCount,
        stageFlipCount: impact.stageFlipCount,
        kcalDeltaCount: impact.kcalDeltaCount,
        orderedAnomalyCount: impact.orderedAnomalyCount,
        aliasAdded,
        dryRun: true,
        sampleDogs,
      };
    }

    await this.prisma.$transaction(async (tx) => {
      for (const item of impact.updates) {
        await tx.dog.update({
          where: { id: item.id },
          data: {
            breedId: targetBreed.id,
            customBreedName: null,
            sizeClassOverride: item.nextSizeClassOverride,
            cachedTargetFoodKcal: item.nextCachedTargetFoodKcal,
          },
        });
      }

      if (aliasAdded) {
        await tx.dogBreed.update({
          where: { id: targetBreed.id },
          data: { aliases: nextAliases },
        });
      }
    });

    return {
      customBreedName: trimmed,
      targetBreedId: targetBreed.id,
      targetBreedName: targetBreed.name,
      affectedDogCount,
      orderedDogCount,
      stageFlipCount: impact.stageFlipCount,
      kcalDeltaCount: impact.kcalDeltaCount,
      orderedAnomalyCount: impact.orderedAnomalyCount,
      aliasAdded,
      dryRun: false,
      sampleDogs,
    };
  }

  /**
   * 安全合并重复标准品种：
   * - 将源品种名下所有狗狗迁入目标主品种（若体型不同且原未手动改体型，则自动写入原体型避免老客跳变，并同步刷新缓存热量）；
   * - 预演返回生命阶段/热量跳变与老客风险计数；
   * - 将源品种名与别名全部合并入目标主品种；
   * - 若目标主品种未配置深胸体况换算表且源品种有配置，则继承之；
   * - 最后删除源品种。
   */
  async mergeDuplicateBreed(params: {
    sourceBreedId: string;
    targetBreedId: string;
    dryRun?: boolean;
  }): Promise<{
    sourceBreedId: string;
    sourceBreedName: string;
    targetBreedId: string;
    targetBreedName: string;
    affectedDogCount: number;
    orderedDogCount: number;
    stageFlipCount: number;
    kcalDeltaCount: number;
    orderedAnomalyCount: number;
    mergedAliases: string[];
    dryRun: boolean;
  }> {
    if (!params.sourceBreedId || !params.targetBreedId) {
      throw new BadRequestException('请同时指定待合并品种和目标主品种');
    }
    if (params.sourceBreedId === params.targetBreedId) {
      throw new BadRequestException('不能将品种合并到自身');
    }

    const [sourceBreed, targetBreed] = await Promise.all([
      this.dogBreedRepository.findById(params.sourceBreedId),
      this.dogBreedRepository.findById(params.targetBreedId),
    ]);
    if (!sourceBreed) {
      throw new BadRequestException('待合并的源品种不存在');
    }
    if (!targetBreed) {
      throw new BadRequestException('目标主品种不存在');
    }

    const usageRows = await this.prisma.$queryRaw<
      Array<{ id: string; order_count: bigint }>
    >`
      SELECT
        d.id,
        (
          (SELECT COUNT(*) FROM "order" o WHERE o.dog_id = d.id) +
          (SELECT COUNT(*) FROM custom_recipe_order c WHERE c.dog_id = d.id)
        ) AS order_count
      FROM dog d
      WHERE d.breed_id = ${sourceBreed.id}
    `;
    const affectedDogCount = usageRows.length;
    const orderCountMap = new Map(
      usageRows.map((item) => [item.id, Number(item.order_count)]),
    );
    const orderedDogCount = usageRows.filter(
      (item) => Number(item.order_count) > 0,
    ).length;

    const sourceDogRows =
      affectedDogCount > 0
        ? await this.prisma.dog.findMany({
            where: { breedId: sourceBreed.id },
          })
        : [];
    const impact = this.evaluateBreedMigrationImpact({
      dogRows: sourceDogRows,
      orderCountMap,
      beforeBreedResolver: () => sourceBreed,
      targetBreed,
      nextSizeResolver: (row) => {
        if (row.sizeClassOverride) {
          return row.sizeClassOverride as DogSizeCategory;
        }
        return sourceBreed.sizeCategory !== targetBreed.sizeCategory
          ? sourceBreed.sizeCategory
          : null;
      },
      nextCustomBreedName: null,
    });

    const mergedAliases = this.normalizeBreedAliases(targetBreed.name, [
      ...targetBreed.aliases,
      sourceBreed.name,
      ...sourceBreed.aliases,
    ]);
    const nextBcsScoreMap =
      targetBreed.bcsScoreMap.length > 0
        ? targetBreed.bcsScoreMap
        : sourceBreed.bcsScoreMap;

    if (params.dryRun) {
      return {
        sourceBreedId: sourceBreed.id,
        sourceBreedName: sourceBreed.name,
        targetBreedId: targetBreed.id,
        targetBreedName: targetBreed.name,
        affectedDogCount,
        orderedDogCount,
        stageFlipCount: impact.stageFlipCount,
        kcalDeltaCount: impact.kcalDeltaCount,
        orderedAnomalyCount: impact.orderedAnomalyCount,
        mergedAliases,
        dryRun: true,
      };
    }

    await this.prisma.$transaction(async (tx) => {
      for (const item of impact.updates) {
        await tx.dog.update({
          where: { id: item.id },
          data: {
            breedId: targetBreed.id,
            customBreedName: null,
            sizeClassOverride: item.nextSizeClassOverride,
            cachedTargetFoodKcal: item.nextCachedTargetFoodKcal,
          },
        });
      }

      await tx.dogBreed.update({
        where: { id: targetBreed.id },
        data: {
          aliases: mergedAliases,
          bcsScoreMap: nextBcsScoreMap,
        },
      });

      await tx.dogBreed.delete({
        where: { id: sourceBreed.id },
      });
    });

    return {
      sourceBreedId: sourceBreed.id,
      sourceBreedName: sourceBreed.name,
      targetBreedId: targetBreed.id,
      targetBreedName: targetBreed.name,
      affectedDogCount,
      orderedDogCount,
      stageFlipCount: impact.stageFlipCount,
      kcalDeltaCount: impact.kcalDeltaCount,
      orderedAnomalyCount: impact.orderedAnomalyCount,
      mergedAliases,
      dryRun: false,
    };
  }

  /**
   * 汇总近 N 天品种搜索无结果关键词排行，供运营补别名或建新库。
   */
  async getBreedSearchMissStats(
    days: number = 90,
    limit: number = 30,
  ): Promise<
    Array<{
      keyword: string;
      searchCount: number;
      lastSearchedAt: Date;
    }>
  > {
    const safeDays = Math.min(Math.max(Math.trunc(days) || 90, 1), 365);
    const safeLimit = Math.min(Math.max(Math.trunc(limit) || 30, 1), 100);
    const since = new Date(Date.now() - safeDays * 86400 * 1000);

    const rows = await this.prisma.$queryRaw<
      Array<{
        keyword: string;
        search_count: bigint;
        last_searched_at: Date;
      }>
    >`
      SELECT
        MIN(raw_query) AS keyword,
        COUNT(*) AS search_count,
        MAX(created_at) AS last_searched_at
      FROM search_query_log
      WHERE domain = 'BREED'
        AND result_count = 0
        AND created_at >= ${since}
      GROUP BY normalized_query
      ORDER BY search_count DESC, last_searched_at DESC
      LIMIT ${safeLimit}
    `;

    return rows.map((row) => ({
      keyword: row.keyword,
      searchCount: Number(row.search_count),
      lastSearchedAt: row.last_searched_at,
    }));
  }

  /**
   * Get custom breed statistics
   */
  async getCustomBreedStats(): Promise<
    Array<{
      breedName: string;
      usageCount: number;
      firstUsedAt: Date;
      avgWeight: number;
      estimatedSizeCategory: DogSizeCategory;
    }>
  > {
    const stats = await this.prisma.$queryRaw<
      Array<{
        breed_name: string;
        usage_count: bigint;
        first_used_at: Date;
        avg_weight: number;
      }>
    >`
      SELECT
        custom_breed_name as "breed_name",
        COUNT(*) as "usage_count",
        MIN(created_at) as "first_used_at",
        AVG(current_weight_kg) as "avg_weight"
      FROM dog
      WHERE custom_breed_name IS NOT NULL
      GROUP BY custom_breed_name
      ORDER BY "usage_count" DESC
    `;

    return stats.map((stat: any) => ({
      breedName: stat.breed_name,
      usageCount: Number(stat.usage_count),
      firstUsedAt: stat.first_used_at,
      avgWeight: stat.avg_weight,
      estimatedSizeCategory: this.estimateSizeCategory(stat.avg_weight),
    }));
  }

  /**
   * 读取狗狗的「每日喂食克数」云端记忆配置（混喂比例、自有狗粮热量、常喂零食类型等）
   */
  async getFeedingPlannerConfig(
    dogId: string,
    ownerId?: string,
  ): Promise<FeedingPlannerConfigData | null> {
    const dog = await this.dogRepository.findById(dogId);
    if (!dog) {
      throw new NotFoundException(`Dog not found: ${dogId}`);
    }
    if (ownerId && dog.ownerId !== ownerId) {
      throw new ForbiddenException('Access denied');
    }
    if (typeof this.prisma?.dog?.findUnique !== 'function') {
      return null;
    }
    const row = await this.prisma.dog.findUnique({
      where: { id: dogId },
      select: { feedingPlannerConfig: true },
    });
    const raw = row?.feedingPlannerConfig;
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      return null;
    }
    return raw as unknown as FeedingPlannerConfigData;
  }

  /**
   * 保存狗狗的「每日喂食克数」云端记忆配置，并按需把零食预算同步到狗狗档案，
   * 确保算克数页、鲜食成品订购页与 DIY 制作单的正餐克重 100% 一致。
   */
  async updateFeedingPlannerConfig(
    dogId: string,
    ownerId: string,
    dto: UpdateFeedingPlannerConfigDto,
  ): Promise<FeedingPlannerConfigData> {
    const dog = await this.dogRepository.findById(dogId);
    if (!dog) {
      throw new NotFoundException(`Dog not found: ${dogId}`);
    }
    if (dog.ownerId !== ownerId) {
      throw new ForbiddenException('Access denied');
    }

    const existing = await this.getFeedingPlannerConfig(dogId, ownerId);
    const nextUnit =
      dto.kibbleEnergyUnit ?? existing?.kibbleEnergyUnit ?? 'kcal/100g';
    const normalizeKibbleToKcalPer100g = (val: number, unit: string): number => {
      if (unit === 'kJ/100g') return val / 4.184;
      if (unit === 'kcal/kg') return val / 10;
      if (unit === 'kJ/kg') return val / 41.84;
      return val;
    };
    const isValidKibbleDensity = (val: unknown, unit: string): val is number => {
      if (typeof val !== 'number' || !Number.isFinite(val) || val <= 0) {
        return false;
      }
      const per100g = normalizeKibbleToKcalPer100g(val, unit);
      return per100g >= 50 && per100g <= 900;
    };

    const merged: FeedingPlannerConfigData = {
      feedingMode: dto.feedingMode ?? existing?.feedingMode ?? 'mixed',
      mixedFreshPct:
        typeof dto.mixedFreshPct === 'number' && Number.isFinite(dto.mixedFreshPct)
          ? Math.min(90, Math.max(10, Math.round(dto.mixedFreshPct)))
          : (existing?.mixedFreshPct ?? 65),
      kibbleEnergyDensity: isValidKibbleDensity(dto.kibbleEnergyDensity, nextUnit)
        ? dto.kibbleEnergyDensity
        : (existing?.kibbleEnergyDensity ?? 360),
      kibbleEnergyUnit: nextUnit,
      selectedStoreRecipeId:
        dto.selectedStoreRecipeId !== undefined
          ? dto.selectedStoreRecipeId || null
          : (existing?.selectedStoreRecipeId ?? null),
      mealsPerDay:
        typeof dto.mealsPerDay === 'number' && Number.isFinite(dto.mealsPerDay)
          ? Math.min(6, Math.max(1, Math.round(dto.mealsPerDay)))
          : (existing?.mealsPerDay ?? dog.mealsPerDay ?? 2),
      treatMode: dto.treatMode ?? existing?.treatMode ?? 'PCT3',
      manualTreatKcal:
        dto.manualTreatKcal !== undefined
          ? dto.manualTreatKcal === null
            ? null
            : Math.min(1500, Math.max(0, Math.round(dto.manualTreatKcal)))
          : (existing?.manualTreatKcal ?? null),
      treatCategory:
        dto.treatCategory ?? existing?.treatCategory ?? 'freeze_dried',
      customTreatKcalPer100g:
        dto.customTreatKcalPer100g !== undefined
          ? dto.customTreatKcalPer100g === null
            ? null
            : Math.min(900, Math.max(1, Math.round(dto.customTreatKcalPer100g)))
          : (existing?.customTreatKcalPer100g ?? null),
      updatedAt: new Date().toISOString(),
    };

    // 检查是否处于幼犬温和控体态模式（幼犬模式下全站强制 0g 零食，不覆盖档案原本的常规零食习惯）
    const breed = await this.dogBreedRepository.findById(dog.breedId);
    const calcResult = calculateDogEnergy(dog, undefined, breed, false);
    const grossAlgorithmKcal = calcResult.finalFoodKcal + calcResult.treatDeduction;
    const planOverride = await this.weightGoalPlanService.applyActivePlanOverride(
      dogId,
      grossAlgorithmKcal,
      calcResult.treatDeduction,
      {
        treatInputMode: dog.treatInputMode,
        treatLevel: dog.treatLevel,
        manualTreatKcal: dog.manualTreatKcal,
      },
    );
    const isPuppyZeroTreatMode =
      planOverride.source === 'PLAN' &&
      planOverride.planMode === 'PUPPY_BODY_CONDITION';

    const shouldSyncTreat =
      dto.syncTreatToProfile !== false &&
      dto.treatMode !== undefined &&
      !isPuppyZeroTreatMode;

    const shouldSyncMeals =
      typeof dto.mealsPerDay === 'number' &&
      Number.isFinite(dto.mealsPerDay) &&
      merged.mealsPerDay !== dog.mealsPerDay;

    if (shouldSyncTreat) {
      if (merged.treatMode === 'NONE') {
        dog.updateProfile({
          treatInputMode: TreatInputMode.ESTIMATE_LEVEL,
          treatLevel: TreatLevel.NONE,
          manualTreatKcal: null,
        });
      } else if (merged.treatMode === 'PCT3') {
        // 对应档案标准「少 (3%)」，按比例动态计算，绝不写死静态千卡污染维持期饭量
        dog.updateProfile({
          treatInputMode: TreatInputMode.ESTIMATE_LEVEL,
          treatLevel: TreatLevel.LOW,
          manualTreatKcal: null,
        });
      } else if (merged.treatMode === 'PCT5') {
        // 兼容旧版客户端 PCT5 传参：映射到比例档 MODERATE，避免写死静态千卡污染档案
        dog.updateProfile({
          treatInputMode: TreatInputMode.ESTIMATE_LEVEL,
          treatLevel: TreatLevel.MODERATE,
          manualTreatKcal: null,
        });
      } else if (merged.treatMode === 'PCT10') {
        dog.updateProfile({
          treatInputMode: TreatInputMode.ESTIMATE_LEVEL,
          treatLevel: TreatLevel.HIGH,
          manualTreatKcal: null,
        });
      } else if (merged.treatMode === 'MANUAL') {
        const manualKcal = Math.max(0, Math.round(merged.manualTreatKcal ?? 0));
        if (manualKcal <= 0) {
          // 手填 0 kcal 映射为 NONE，避免 energy-v2 将 0 误判为缺数据而回退 3%
          dog.updateProfile({
            treatInputMode: TreatInputMode.ESTIMATE_LEVEL,
            treatLevel: TreatLevel.NONE,
            manualTreatKcal: null,
          });
        } else {
          dog.updateProfile({
            treatInputMode: TreatInputMode.EXACT_KCAL,
            manualTreatKcal: manualKcal,
          });
        }
      }
    }

    if (shouldSyncMeals) {
      dog.updateProfile({ mealsPerDay: merged.mealsPerDay });
    }

    if (shouldSyncTreat || shouldSyncMeals) {
      const nextCalc = calculateDogEnergy(dog, undefined, breed, false);
      dog.cachedTargetFoodKcal = Math.round(nextCalc.finalFoodKcal);
      await this.dogRepository.save(dog);
    }

    if (typeof this.prisma?.dog?.update === 'function') {
      await this.prisma.dog.update({
        where: { id: dogId },
        data: { feedingPlannerConfig: merged as any },
      });
    }

    return merged;
  }

  /**
   * Estimate size category from weight
   */
  private estimateSizeCategory(weightKg: number): DogSizeCategory {
    if (weightKg < 10) return DogSizeCategory.SMALL;
    if (weightKg < 25) return DogSizeCategory.MEDIUM;
    if (weightKg < 45) return DogSizeCategory.LARGE;
    return DogSizeCategory.GIANT;
  }

  private normalizeBreedAliases(
    breedName: string,
    aliases: string[] | undefined,
  ): string[] {
    if (!aliases || aliases.length === 0) {
      return [];
    }

    const normalizedBreedName = breedName.trim();
    const seen = new Set<string>();

    return aliases
      .map((alias) => alias.trim())
      .filter((alias) => alias.length > 0 && alias !== normalizedBreedName)
      .filter((alias) => {
        const dedupeKey = alias.toLocaleLowerCase();
        if (seen.has(dedupeKey)) {
          return false;
        }
        seen.add(dedupeKey);
        return true;
      });
  }
}

// DTOs for breed management
export interface CreateBreedDto {
  name: string;
  aliases?: string[];
  sizeCategory: DogSizeCategory;
  growthCurveType: GrowthCurveType;
  adultAgeMonths: number;
  seniorAgeYears: number;
  averageAdultWeightKg?: number;
  isCommon?: boolean;
  /**
   * 体况问卷的选项换算表（按选项顺序 5 个分数）；其余犬种留空数组。
   * 传空数组可清空（例如发现某个犬种不该特殊处理）。
   */
  bcsScoreMap?: number[];
}

export interface UpdateBreedDto {
  name?: string;
  aliases?: string[];
  sizeCategory?: DogSizeCategory;
  growthCurveType?: GrowthCurveType;
  adultAgeMonths?: number;
  seniorAgeYears?: number;
  averageAdultWeightKg?: number;
  isCommon?: boolean;
  /** 体况问卷的选项换算表（按选项顺序）；传空数组可清空、回到标准分 */
  bcsScoreMap?: number[];
}
