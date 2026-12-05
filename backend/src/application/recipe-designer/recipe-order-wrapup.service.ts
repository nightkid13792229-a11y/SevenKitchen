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
import { OrderRecipeDesignService } from './order-recipe-design.service';
import { RecipeDesignRationaleService } from './recipe-design-rationale.service';
import { RecipeDesignerService } from './recipe-designer.service';
import {
  RecipeNamingService,
  type RecipeNamingFoodItem,
} from './recipe-naming.service';
import {
  RecipeProductionStepsService,
  buildDeterministicProductionSteps,
} from './recipe-production-steps.service';

export interface AutofillOrderWrapupResult {
  draftId: string;
  name: string;
  productionSteps: ProductionStep[];
  designRationale: string | null;
  filledFields: Array<'name' | 'productionSteps' | 'designRationale'>;
  skippedFields: Array<'name' | 'productionSteps' | 'designRationale'>;
  errors: Array<{
    field: 'name' | 'productionSteps' | 'designRationale';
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

function cleanIngredientShortName(name: string): string {
  return String(name ?? '')
    .replace(/（.*?）|\(.*?\)/g, '')
    .replace(/生鲜|熟制|去皮|去骨|鲜肉|冷冻|冷藏/g, '')
    .trim();
}

/**
 * AI 命名未配置或异常时的确定性定制食谱命名（≤12 字自然短语，无竖线）。
 */
export function buildFallbackOrderRecipeName(
  foodItems: RecipeNamingFoodItem[],
  existingNames: string[] = [],
): string {
  const taken = new Set(existingNames.map((item) => item.trim()));
  const names = foodItems
    .map((item) => cleanIngredientShortName(item.name))
    .filter((item) => item.length > 0);
  const first = (names[0] ?? '鲜肉').slice(0, 4);
  const second = (names[1] ?? '').slice(0, 4);
  const suffixes = ['鲜食餐', '营养餐', '手造餐', '均衡餐', '膳食餐', '食谱'];

  for (const suffix of suffixes) {
    const base =
      second && second !== first
        ? `${first}${second}${suffix}`
        : `${first}${suffix}`;
    const candidate =
      countRecipeNameLength(base) <= RECIPE_NAME_MAX_LENGTH
        ? base
        : `${first}${suffix}`.slice(0, RECIPE_NAME_MAX_LENGTH);
    if (
      candidate &&
      countRecipeNameLength(candidate) <= RECIPE_NAME_MAX_LENGTH &&
      !taken.has(candidate)
    ) {
      return candidate;
    }
  }

  for (let idx = 2; idx <= 9; idx += 1) {
    const candidate = `${first.slice(0, 7)}鲜食${idx}`.slice(
      0,
      RECIPE_NAME_MAX_LENGTH,
    );
    if (!taken.has(candidate)) {
      return candidate;
    }
  }
  return '定制鲜食餐';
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
 * - `autofillOrderWrapup`：只补空项与占位名称，彼此独立容错，不碰封面图；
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
  ) {}

  async autofillOrderWrapup(
    draftId: string,
    access: Parameters<RecipeDesignerService['getDraft']>[1],
  ): Promise<AutofillOrderWrapupResult> {
    const draft = (await this.designer.getDraft(draftId, access)) as any;
    const designMode = String(draft?.series?.designMode ?? '').toUpperCase();
    if (designMode !== 'ORDER') {
      throw new BadRequestException('只有订单定制食谱支持一键收尾补齐');
    }

    const filledFields: AutofillOrderWrapupResult['filledFields'] = [];
    const skippedFields: AutofillOrderWrapupResult['skippedFields'] = [];
    const errors: AutofillOrderWrapupResult['errors'] = [];

    let currentName = String(draft?.name ?? '').trim();
    let productionSteps = readProductionSteps(draft?.productionStepsJson);
    let designRationale: string | null =
      String(draft?.designRationale ?? '').trim() || null;
    let contentRevision = Number(draft?.contentRevision ?? 0);

    const dogName = String(draft?.customerDog?.name ?? '').trim() || null;
    const foodItems = toFoodNamingItems(draft?.items ?? []);

    // 1. 名称补齐（仅针对空名 / 占位名 / 超 12 字）
    if (!isOrderPlaceholderName(currentName, dogName)) {
      skippedFields.push('name');
    } else {
      try {
        let existingNames: string[] = [];
        try {
          const orderRecipes = await this.designer.getOrderRecipesForAgent(
            draftId,
            access,
          );
          existingNames = (orderRecipes?.recipes ?? [])
            .map((entry) => String(entry?.name ?? '').trim())
            .filter(Boolean);
        } catch {
          existingNames = [];
        }

        let nextName: string | null = null;
        if (this.recipeNamingService && foodItems.length > 0) {
          try {
            const nutrition = draft?.calculatedNutrition ?? {};
            const namingResult = await this.recipeNamingService.generate({
              designMode: 'ORDER',
              dogName,
              foodItems,
              energyDensityKcalPerKg:
                typeof draft?.energyDensityKcalPerKg === 'number'
                  ? draft.energyDensityKcalPerKg
                  : (nutrition?.energyDensityKcalPerKg ?? null),
              moisturePercent: nutrition?.moisturePercent ?? null,
              proteinPercentDm: nutrition?.proteinPercentDm ?? null,
              fatPercentDm: nutrition?.fatPercentDm ?? null,
              lifeStageLabels: Array.isArray(draft?.applicableLifeStages)
                ? draft.applicableLifeStages.map((s: unknown) => String(s))
                : [],
              currentName,
              existingNames,
            });
            const preferred = namingResult.candidates.find(
              (candidate) =>
                !candidate.duplicate &&
                countRecipeNameLength(candidate.name) <=
                  RECIPE_NAME_MAX_LENGTH &&
                !/[|｜]/.test(candidate.name),
            );
            nextName =
              preferred?.name ??
              namingResult.candidates.find(
                (candidate) =>
                  countRecipeNameLength(candidate.name) <=
                    RECIPE_NAME_MAX_LENGTH && !/[|｜]/.test(candidate.name),
              )?.name ??
              null;
          } catch {
            nextName = null;
          }
        }

        if (!nextName) {
          nextName = buildFallbackOrderRecipeName(foodItems, existingNames);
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

    // 2. 制作步骤补齐（仅当前步骤为空时生成，SSOT 只读真实落库原料）
    if (productionSteps.length > 0) {
      skippedFields.push('productionSteps');
    } else {
      try {
        let generatedSteps: ProductionStep[];
        if (this.productionStepsService) {
          const generated =
            await this.productionStepsService.generateForDraft(draftId);
          generatedSteps = generated.productionSteps;
        } else {
          const fallbackItems = (Array.isArray(draft?.items) ? draft.items : [])
            .map((item: any) => ({
              id: String(item?.id ?? ''),
              name: String(
                item?.ingredient?.name ||
                  item?.nutritionFood?.displayNameZh ||
                  item?.nutritionFood?.displayName ||
                  item?.nutritionFood?.name ||
                  item?.nutritionFood?.foodName ||
                  '未知原料',
              ).trim(),
              itemType: isSupplementDraftItem(item) ? 'SUPPLEMENT' : 'FOOD',
              weightG: Number(item?.weightG ?? 0),
              preparationState: item?.nutritionFood?.preparationState ?? null,
              category: item?.nutritionFood?.category ?? null,
              preparationMethod: item?.preparationMethod ?? null,
            }));
          if (fallbackItems.length === 0) {
            throw new BadRequestException(
              '草稿中还没有任何原料，无法生成制作步骤',
            );
          }
          generatedSteps = buildDeterministicProductionSteps(fallbackItems);
        }

        const savedSteps = await this.designer.updateDraftProductionSteps(
          draftId,
          { steps: generatedSteps } as any,
          access,
        );
        productionSteps = savedSteps.productionSteps;
        contentRevision += 1;
        filledFields.push('productionSteps');
      } catch (error) {
        errors.push({
          field: 'productionSteps',
          message: error instanceof Error ? error.message : '制作步骤生成失败',
        });
      }
    }

    // 3. 设计思路补齐（仅当前为空时生成并落库）
    if (designRationale) {
      skippedFields.push('designRationale');
    } else {
      try {
        const generated = await this.designRationaleService.generateForDraft(
          draftId,
          access,
        );
        const saved = await this.designer.updateDraftPresentation(
          draftId,
          { designRationale: generated.designRationale } as any,
          access,
        );
        designRationale =
          String(
            (saved as any)?.designRationale ?? generated.designRationale,
          ).trim() || null;
        if (typeof (saved as any)?.contentRevision === 'number') {
          contentRevision = (saved as any).contentRevision;
        }
        filledFields.push('designRationale');
      } catch (error) {
        errors.push({
          field: 'designRationale',
          message: error instanceof Error ? error.message : '设计思路生成失败',
        });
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
    } catch {
      // ignore refresh read failures when partial fields already returned
    }

    return {
      draftId,
      name: currentName,
      productionSteps,
      designRationale,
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
