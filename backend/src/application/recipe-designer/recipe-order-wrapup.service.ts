import {
  BadRequestException,
  Injectable,
  Optional,
} from '@nestjs/common';

import {
  readProductionSteps,
  type ProductionStep,
} from '../../domain/recipe-designer/production-steps';
import {
  RECIPE_NAME_MAX_LENGTH,
  countRecipeNameLength,
} from '../../domain/recipe-designer/series-name';
import { OrderDesignSubmitService } from '../custom-recipe/order-design-submit.service';
import { DesignRecipeCoverImageService } from './design-recipe-cover-image.service';
import { OrderRecipeDesignService } from './order-recipe-design.service';
import { RecipeDesignRationaleService } from './recipe-design-rationale.service';
import { RecipeDesignerService } from './recipe-designer.service';
import {
  RecipeNamingService,
  groupOrderNamingIngredients,
  isLowFatRecipeForNaming,
  toCommonNamingFoodName,
  type RecipeNamingFoodItem,
} from './recipe-naming.service';
import {
  RecipeProductionStepsService,
  buildDeterministicProductionSteps,
} from './recipe-production-steps.service';

export type OrderWrapupField =
  | 'name'
  | 'productionSteps'
  | 'designRationale'
  | 'coverImage';

const VALID_WRAPUP_FIELDS = new Set<OrderWrapupField>([
  'name',
  'productionSteps',
  'designRationale',
  'coverImage',
]);

export interface AutofillOrderWrapupOptions {
  /** 为 true 时按最新草稿原料覆盖重写所选字段；默认 false 只补空缺项 */
  overwrite?: boolean;
  /** 指定要处理的字段集合；不传时默认全部可用收尾项 */
  fields?: OrderWrapupField[];
}

export interface AutofillOrderWrapupResult {
  draftId: string;
  name: string;
  productionSteps: ProductionStep[];
  designRationale: string | null;
  coverImageUrl: string | null;
  filledFields: OrderWrapupField[];
  skippedFields: OrderWrapupField[];
  errors: Array<{
    field: OrderWrapupField;
    message: string;
  }>;
  contentRevision: number;
}

export interface StageAndDeliverOrderDesignResult {
  staged: {
    status: string;
    recipeId: string;
    readyCount: number;
  };
  delivered: boolean;
  readyCount?: number;
  requiredCount?: number;
  message?: string;
  delivery?: unknown;
}

/**
 * 判断定制草谱当前名称是否为「未命名 / 模板占位 / 超长」名称。
 *
 * 已填且 ≤ 12 字的真实定制命名（如「三文鱼南瓜藜麦餐」）直接跳过，不被覆盖。
 */
export function isOrderPlaceholderName(
  name: string | null | undefined,
  dogName?: string | null,
): boolean {
  const trimmed = String(name ?? '').trim();
  if (!trimmed) return true;
  if (countRecipeNameLength(trimmed) > RECIPE_NAME_MAX_LENGTH) return true;
  if (/^未命名/.test(trimmed)) return true;
  if (/定制\s*[·・]/.test(trimmed)) return true;
  const cleanDog = String(dogName ?? '').trim();
  if (cleanDog && trimmed.startsWith(`${cleanDog}定制`)) return true;
  return false;
}

/**
 * AI 命名未配置或异常时的确定性定制食谱命名（≤12 字通俗自然短语，无竖线，不强加「餐/饭」后缀）。
 */
export function buildFallbackOrderRecipeName(
  foodItems: RecipeNamingFoodItem[],
  existingNames: string[] = [],
  options?: { isLowFat?: boolean },
): string {
  const taken = new Set(existingNames.map((item) => item.trim()));
  const groups = groupOrderNamingIngredients(foodItems);
  const protein = groups.mainProteins[0] || '';
  const secondProtein = groups.mainProteins[1] || '';
  const carb = groups.mainCarbs[0] || '';
  const veg =
    groups.vegetablesAndFruits.find((item) => item !== carb) ||
    groups.vegetablesAndFruits[0] ||
    '';

  const fallbackPool: string[] = [];
  const pushCandidate = (candidate: string) => {
    const trimmed = candidate.trim();
    if (
      trimmed &&
      countRecipeNameLength(trimmed) <= RECIPE_NAME_MAX_LENGTH &&
      !fallbackPool.includes(trimmed)
    ) {
      fallbackPool.push(trimmed);
    }
  };

  if (options?.isLowFat) {
    if (protein && carb && veg) pushCandidate(`低脂${protein}${carb}${veg}`);
    if (protein && carb) pushCandidate(`低脂${protein}${carb}`);
    if (protein && veg) pushCandidate(`低脂${protein}${veg}`);
  }
  if (protein && carb && veg) pushCandidate(`${protein}${carb}${veg}`);
  if (protein && carb) pushCandidate(`${protein}${carb}`);
  if (protein && secondProtein && carb) {
    pushCandidate(`${protein}${secondProtein}${carb}`);
  }
  if (protein && veg) pushCandidate(`${protein}${veg}`);
  if (protein && secondProtein) pushCandidate(`${protein}${secondProtein}`);

  // 极端情况（仅识别到单个食材或未分组食材）
  const rawNames = foodItems
    .map((item) => toCommonNamingFoodName(item.name, item.category))
    .filter((item) => item.length > 0);
  const first = (protein || rawNames[0] || '鲜肉').slice(0, 4);
  const second = (carb || veg || rawNames[1] || '').slice(0, 4);
  if (first && second && second !== first) pushCandidate(`${first}${second}`);
  pushCandidate(`${first}鲜食`);

  for (const candidate of fallbackPool) {
    if (!taken.has(candidate)) {
      return candidate;
    }
  }

  for (let idx = 2; idx <= 9; idx += 1) {
    const candidate = `${first.slice(0, 7)}配方${idx}`.slice(
      0,
      RECIPE_NAME_MAX_LENGTH,
    );
    if (!taken.has(candidate)) {
      return candidate;
    }
  }
  return '定制鲜食';
}

function isSupplementDraftItem(item: any): boolean {
  return (
    String(item?.itemType ?? '').toUpperCase() === 'SUPPLEMENT' ||
    String(item?.ingredient?.type ?? '').toUpperCase() === 'SUPPLEMENT' ||
    String(item?.nutritionFood?.category ?? '').toUpperCase() === 'SUPPLEMENT'
  );
}

function toFoodNamingItems(items: any[]): RecipeNamingFoodItem[] {
  const all = Array.isArray(items) ? items : [];
  const foods = all.filter((item) => !isSupplementDraftItem(item));
  const pool = foods.length > 0 ? foods : all;
  const sorted = [...pool].sort(
    (left, right) => Number(right?.weightG ?? 0) - Number(left?.weightG ?? 0),
  );
  const totalWeight = sorted.reduce(
    (sum, item) => sum + Math.max(0, Number(item?.weightG ?? 0)),
    0,
  );
  return sorted
    .slice(0, 8)
    .map((item) => {
      const weight = Math.max(0, Number(item?.weightG ?? 0));
      const rawName =
        item?.ingredient?.name ||
        item?.nutritionFood?.displayNameZh ||
        item?.nutritionFood?.displayName ||
        item?.nutritionFood?.name ||
        item?.nutritionFood?.foodName ||
        item?.name ||
        '';
      return {
        name: String(rawName).trim(),
        ratio: totalWeight > 0 ? weight / totalWeight : null,
      };
    })
    .filter((item) => item.name.length > 0);
}

/**
 * 定制食谱收尾与交付编排服务（M4）。
 *
 * - `autofillOrderWrapup`：支持补齐空项（默认）与按最新配方覆盖重新生成（`overwrite: true`），
 *   涵盖定制命名、制作步骤、设计思路与 AI 封面图（生成 1 张直填保存），彼此独立容错；
 * - `stageAndDeliverOrderDesign`：先走入仓（含临床加严规则与非合规人工审核备注硬校验），
 *   齐备后一步完成本单整批交付。
 */
@Injectable()
export class RecipeOrderWrapupService {
  constructor(
    private readonly designer: RecipeDesignerService,
    private readonly designRationaleService: RecipeDesignRationaleService,
    private readonly orderRecipeDesignService: OrderRecipeDesignService,
    @Optional()
    private readonly productionStepsService?: RecipeProductionStepsService,
    @Optional()
    private readonly recipeNamingService?: RecipeNamingService,
    @Optional()
    private readonly orderDesignSubmitService?: OrderDesignSubmitService,
    @Optional()
    private readonly coverImageService?: DesignRecipeCoverImageService,
  ) {}

  async autofillOrderWrapup(
    draftId: string,
    access: Parameters<RecipeDesignerService['getDraft']>[1],
    options?: AutofillOrderWrapupOptions,
  ): Promise<AutofillOrderWrapupResult> {
    const draft = (await this.designer.getDraft(draftId, access)) as any;
    const designMode = String(draft?.series?.designMode ?? '').toUpperCase();
    if (designMode !== 'ORDER') {
      throw new BadRequestException('只有订单定制食谱支持一键收尾补齐');
    }

    const overwrite = options?.overwrite === true;
    const requestedList: OrderWrapupField[] =
      Array.isArray(options?.fields) && options.fields.length > 0
        ? options.fields.filter((f): f is OrderWrapupField =>
            VALID_WRAPUP_FIELDS.has(f),
          )
        : this.coverImageService
          ? ['name', 'productionSteps', 'designRationale', 'coverImage']
          : ['name', 'productionSteps', 'designRationale'];
    const requestedFields = new Set<OrderWrapupField>(requestedList);

    const filledFields: OrderWrapupField[] = [];
    const skippedFields: OrderWrapupField[] = [];
    const errors: AutofillOrderWrapupResult['errors'] = [];

    let currentName = String(draft?.name ?? '').trim();
    let productionSteps = readProductionSteps(draft?.productionStepsJson);
    let designRationale: string | null =
      String(draft?.designRationale ?? '').trim() || null;
    let coverImageUrl: string | null =
      String(draft?.coverImageUrl ?? '').trim() || null;
    let contentRevision = Number(draft?.contentRevision ?? 0);

    const dogName = String(draft?.customerDog?.name ?? '').trim() || null;
    const foodItems = toFoodNamingItems(draft?.items ?? []);

    // 1. 名称生成/补齐（先执行，使后续封面图与设计思路能看到最新名称）
    if (requestedFields.has('name')) {
      if (!overwrite && !isOrderPlaceholderName(currentName, dogName)) {
        skippedFields.push('name');
      } else {
        try {
          let existingNames: string[] = [];
          try {
            if (
              draft?.series?.id &&
              typeof this.designer.resolveOrderAvoidDuplicateNames === 'function'
            ) {
              existingNames =
                await this.designer.resolveOrderAvoidDuplicateNames(
                  draft.series.id,
                );
            } else {
              const orderRecipes = await this.designer.getOrderRecipesForAgent(
                draftId,
                access,
              );
              existingNames = (orderRecipes?.recipes ?? [])
                .map((entry) => String(entry?.name ?? '').trim())
                .filter(Boolean);
            }
          } catch {
            existingNames = [];
          }

          let namingFacts: {
            foodItems: RecipeNamingFoodItem[];
            energyDensityKcalPerKg: number | null;
            moisturePercent: number | null;
            proteinPercentDm: number | null;
            fatPercentDm: number | null;
            lifeStageLabels: string[];
          } | null = null;
          if (
            draft?.series?.id &&
            typeof this.designer.resolveDesignDraftNamingFacts === 'function'
          ) {
            try {
              namingFacts = await this.designer.resolveDesignDraftNamingFacts(
                draft.series.id,
              );
            } catch {
              namingFacts = null;
            }
          }

          const nutrition = draft?.calculatedNutrition ?? {};
          const effectiveFoodItems =
            namingFacts?.foodItems?.length ? namingFacts.foodItems : foodItems;
          const moisturePercent =
            namingFacts?.moisturePercent ?? nutrition?.moisturePercent ?? null;
          const fatPercentDm =
            namingFacts?.fatPercentDm ?? nutrition?.fatPercentDm ?? null;
          const isLowFat = isLowFatRecipeForNaming({
            moisturePercent,
            fatPercentDm,
          });

          let nextName: string | null = null;
          if (this.recipeNamingService && effectiveFoodItems.length > 0) {
            try {
              const namingResult = await this.recipeNamingService.generate({
                designMode: 'ORDER',
                dogName,
                foodItems: effectiveFoodItems,
                energyDensityKcalPerKg:
                  namingFacts?.energyDensityKcalPerKg ??
                  (typeof draft?.energyDensityKcalPerKg === 'number'
                    ? draft.energyDensityKcalPerKg
                    : (nutrition?.energyDensityKcalPerKg ?? null)),
                moisturePercent,
                proteinPercentDm:
                  namingFacts?.proteinPercentDm ??
                  nutrition?.proteinPercentDm ??
                  null,
                fatPercentDm,
                lifeStageLabels: namingFacts?.lifeStageLabels?.length
                  ? namingFacts.lifeStageLabels
                  : Array.isArray(draft?.applicableLifeStages)
                    ? draft.applicableLifeStages.map((s: unknown) => String(s))
                    : [],
                currentName,
                existingNames,
              });
              const preferred = namingResult.candidates.find(
                (candidate) =>
                  !candidate.duplicate &&
                  !candidate.complianceWarning &&
                  countRecipeNameLength(candidate.name) <=
                    RECIPE_NAME_MAX_LENGTH &&
                  !/[|｜]/.test(candidate.name),
              );
              nextName =
                preferred?.name ??
                namingResult.candidates.find(
                  (candidate) =>
                    !candidate.complianceWarning &&
                    countRecipeNameLength(candidate.name) <=
                      RECIPE_NAME_MAX_LENGTH &&
                    !/[|｜]/.test(candidate.name),
                )?.name ??
                null;
            } catch {
              nextName = null;
            }
          }

          if (!nextName) {
            nextName = buildFallbackOrderRecipeName(
              effectiveFoodItems,
              existingNames,
              { isLowFat },
            );
          }

          if (draft?.series?.id) {
            await this.designer.renameSeries(
              draft.series.id,
              { name: nextName } as any,
              access,
            );
          } else {
            await this.designer.updateDraft(
              draftId,
              { name: nextName } as any,
              access,
            );
          }
          currentName = nextName;
          filledFields.push('name');
        } catch (error) {
          errors.push({
            field: 'name',
            message: error instanceof Error ? error.message : '名称生成失败',
          });
        }
      }
    }

    // 2. 制作步骤、设计思路、AI 封面图（1 张直填）并行生成，完成后顺序落库避免版本竞态
    const shouldGenerateSteps =
      requestedFields.has('productionSteps') &&
      (overwrite || productionSteps.length === 0);
    if (requestedFields.has('productionSteps') && !shouldGenerateSteps) {
      skippedFields.push('productionSteps');
    }

    const shouldGenerateRationale =
      requestedFields.has('designRationale') && (overwrite || !designRationale);
    if (requestedFields.has('designRationale') && !shouldGenerateRationale) {
      skippedFields.push('designRationale');
    }

    const shouldGenerateCover =
      requestedFields.has('coverImage') && (overwrite || !coverImageUrl);
    if (requestedFields.has('coverImage') && !shouldGenerateCover) {
      skippedFields.push('coverImage');
    }

    const [stepsGenResult, rationaleGenResult, coverGenResult] =
      await Promise.all([
        shouldGenerateSteps
          ? (async (): Promise<
              | { ok: true; steps: ProductionStep[] }
              | { ok: false; message: string }
            > => {
              try {
                let generatedSteps: ProductionStep[];
                if (this.productionStepsService) {
                  const generated =
                    await this.productionStepsService.generateForDraft(draftId);
                  generatedSteps = generated.productionSteps;
                } else {
                  const fallbackItems = (
                    Array.isArray(draft?.items) ? draft.items : []
                  ).map((item: any) => ({
                    id: String(item?.id ?? ''),
                    name: String(
                      item?.ingredient?.name ||
                        item?.nutritionFood?.displayNameZh ||
                        item?.nutritionFood?.displayName ||
                        item?.nutritionFood?.name ||
                        item?.nutritionFood?.foodName ||
                        '未知原料',
                    ).trim(),
                    itemType: isSupplementDraftItem(item)
                      ? 'SUPPLEMENT'
                      : 'FOOD',
                    weightG: Number(item?.weightG ?? 0),
                    preparationState:
                      item?.nutritionFood?.preparationState ?? null,
                    preparationStateLabel:
                      item?.nutritionFood?.preparationStateLabel ?? null,
                    category: item?.nutritionFood?.category ?? null,
                    preparationMethod: item?.preparationMethod ?? null,
                    physicalForm: item?.ingredient?.physicalForm ?? null,
                    isOilBased: Boolean(item?.ingredient?.isOilBased),
                  }));
                  if (fallbackItems.length === 0) {
                    throw new BadRequestException(
                      '草稿中还没有任何原料，无法生成制作步骤',
                    );
                  }
                  generatedSteps =
                    buildDeterministicProductionSteps(fallbackItems);
                }
                return { ok: true, steps: generatedSteps };
              } catch (error) {
                return {
                  ok: false,
                  message:
                    error instanceof Error ? error.message : '制作步骤生成失败',
                };
              }
            })()
          : Promise.resolve(null),

        shouldGenerateRationale
          ? (async (): Promise<
              { ok: true; text: string } | { ok: false; message: string }
            > => {
              try {
                const generated =
                  await this.designRationaleService.generateForDraft(
                    draftId,
                    access,
                  );
                return { ok: true, text: generated.designRationale };
              } catch (error) {
                return {
                  ok: false,
                  message:
                    error instanceof Error ? error.message : '设计思路生成失败',
                };
              }
            })()
          : Promise.resolve(null),

        shouldGenerateCover
          ? (async (): Promise<
              { ok: true; url: string } | { ok: false; message: string }
            > => {
              if (!this.coverImageService) {
                return { ok: false, message: 'AI 封面生成服务暂未就绪' };
              }
              try {
                const generated =
                  await this.coverImageService.generateForDraft(
                    draftId,
                    access,
                    { variants: 1 },
                  );
                const url = String(
                  generated?.url ?? generated?.candidates?.[0]?.url ?? '',
                ).trim();
                if (!url) {
                  throw new Error('AI 封面未返回有效图片地址');
                }
                return { ok: true, url };
              } catch (error) {
                return {
                  ok: false,
                  message:
                    error instanceof Error ? error.message : 'AI 封面生成失败',
                };
              }
            })()
          : Promise.resolve(null),
      ]);

    // 顺序落库制作步骤
    if (stepsGenResult) {
      if (!stepsGenResult.ok) {
        errors.push({
          field: 'productionSteps',
          message: stepsGenResult.message,
        });
      } else {
        try {
          const savedSteps = await this.designer.updateDraftProductionSteps(
            draftId,
            { steps: stepsGenResult.steps } as any,
            access,
          );
          productionSteps = savedSteps.productionSteps;
          contentRevision += 1;
          filledFields.push('productionSteps');
        } catch (error) {
          errors.push({
            field: 'productionSteps',
            message:
              error instanceof Error ? error.message : '制作步骤保存失败',
          });
        }
      }
    }

    // 顺序落库展示资料（设计思路与 AI 封面图合并保存；不碰未请求的字段）
    const presentationPatch: Record<string, string> = {};
    if (rationaleGenResult) {
      if (!rationaleGenResult.ok) {
        errors.push({
          field: 'designRationale',
          message: rationaleGenResult.message,
        });
      } else {
        presentationPatch.designRationale = rationaleGenResult.text;
      }
    }
    if (coverGenResult) {
      if (!coverGenResult.ok) {
        errors.push({
          field: 'coverImage',
          message: coverGenResult.message,
        });
      } else {
        presentationPatch.coverImageUrl = coverGenResult.url;
      }
    }

    if (Object.keys(presentationPatch).length > 0) {
      try {
        const saved = await this.designer.updateDraftPresentation(
          draftId,
          presentationPatch as any,
          access,
        );
        if (presentationPatch.designRationale !== undefined) {
          designRationale =
            String(
              (saved as any)?.designRationale ??
                presentationPatch.designRationale,
            ).trim() || null;
          filledFields.push('designRationale');
        }
        if (presentationPatch.coverImageUrl !== undefined) {
          coverImageUrl =
            String(
              (saved as any)?.coverImageUrl ?? presentationPatch.coverImageUrl,
            ).trim() || null;
          filledFields.push('coverImage');
        }
        if (typeof (saved as any)?.contentRevision === 'number') {
          contentRevision = (saved as any).contentRevision;
        }
      } catch (error) {
        const message =
          error instanceof Error ? error.message : '展示资料保存失败';
        if (presentationPatch.designRationale !== undefined) {
          errors.push({ field: 'designRationale', message });
        }
        if (presentationPatch.coverImageUrl !== undefined) {
          errors.push({ field: 'coverImage', message });
        }
      }
    }

    try {
      const refreshed = (await this.designer.getDraft(draftId, access)) as any;
      if (typeof refreshed?.contentRevision === 'number') {
        contentRevision = refreshed.contentRevision;
      }
      if (refreshed?.name) {
        currentName = String(refreshed.name).trim();
      }
      if (refreshed?.coverImageUrl) {
        coverImageUrl = String(refreshed.coverImageUrl).trim() || coverImageUrl;
      }
      if (errors.length === 0) {
        await this.designer.syncWrapupIngredientsRevision(draftId);
      }
    } catch {
      // ignore refresh read failures when partial fields already returned
    }

    return {
      draftId,
      name: currentName,
      productionSteps,
      designRationale,
      coverImageUrl,
      filledFields,
      skippedFields,
      errors,
      contentRevision,
    };
  }

  async stageAndDeliverOrderDesign(
    orderId: string,
    designId: string,
    operatorId: string,
    options?: { reviewNote?: string; deliver?: boolean },
  ): Promise<StageAndDeliverOrderDesignResult> {
    const staged = await this.orderRecipeDesignService.stageDraft(
      orderId,
      designId,
      operatorId,
      options?.reviewNote,
    );

    if (options?.deliver === false || !this.orderDesignSubmitService) {
      return {
        staged,
        delivered: false,
        readyCount: staged.readyCount,
        message: '已加入本单待提交仓库',
      };
    }

    const workspace = await this.orderRecipeDesignService.getWorkspace(orderId);
    if (workspace.orderStatus === 'DELIVERED') {
      return {
        staged,
        delivered: false,
        readyCount: workspace.readyCount,
        requiredCount: workspace.quantity,
        message: '已重新加入待提交（原订单已交付，请在售后单内完成重新交付）',
      };
    }

    const hasPendingOrStale =
      workspace.readyCount < workspace.quantity ||
      workspace.slots.some((slot) => slot.status !== 'READY' || slot.stale);

    if (hasPendingOrStale) {
      return {
        staged,
        delivered: false,
        readyCount: workspace.readyCount,
        requiredCount: workspace.quantity,
        message: `已加入待提交；本单共 ${workspace.quantity} 份，当前已有 ${workspace.readyCount} 份就绪，请补齐其余份数后再整批交付。`,
      };
    }

    const delivery = await this.orderDesignSubmitService.submitOrderDesigns(
      orderId,
      operatorId,
    );
    return {
      staged,
      delivered: true,
      readyCount: workspace.readyCount,
      requiredCount: workspace.quantity,
      delivery,
    };
  }
}
