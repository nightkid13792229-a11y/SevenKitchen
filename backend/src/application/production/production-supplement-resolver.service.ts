/**
 * 生产排产补剂自动切换引擎（2026-12-27 老板定稿）。
 *
 * 核心规则：
 * 1. 以「同一排产批次合锅的同一道食谱总量」为最小原子单位，绝不在同一锅/同组内混用新老款；
 * 2. 优先清老款尾货：若原配方补剂开启生产排单且可用余量 >= 整组总用量，继续用原款并预占本批次虚拟库存；
 * 3. 原款已停生产排单或库存不足整组时，在所属「已审核通过(APPROVED)」等价组里，
 *    按 `equivalencePriority ASC` 筛选「开启生产排单 + 不触发狗狗过敏原 + 换算后库存够整组」的候选款；
 * 4. 合锅过敏原自动拆锅：同一道食谱合锅的多只狗中，若部分狗对首选替代款过敏、部分不过敏，
 *    自动拆出过敏狗独立成组，分别匹配安全替代款；
 * 5. 双轨精准换算：
 *    - 轨道 1（有 supplement_targets）：按原营养目标（含复方多目标）用新款营养档案重算；
 *    - 轨道 2（早期无 supplement_targets 的老配方，或目标缺项）：按等价组主营养素浓度等比折算并写入标准目标；
 * 6. 全组无足够库存时（非强制排产）直接报错拦截，不再让缺货补剂流进制作单；
 * 7. 同时支持待制作/制作中锅次在车间发现实物空瓶时一键重算换款（不改写原食谱）。
 */

import {
  BadRequestException,
  Injectable,
  Logger,
  Optional,
} from '@nestjs/common';
import { IngredientType } from '@prisma/client';
import { PrismaService } from '../../infrastructure/prisma.service';
import { calculateSupplementDose } from '../../domain/ingredient/supplement-targets';
import type { SupplementTarget } from '../../domain/ingredient/types';
import { normalizeNutritionProfile } from '../../domain/ingredient/nutrition-profile.utils';
import {
  extractCleanAllergenTerm,
  isAllergyPlaceholder,
  splitAllergyKeywords,
} from '../../domain/dog/allergy-keywords';
import { scrubFalsePositiveTerms } from '../../domain/dog/allergen-vocabulary';
import { AllergenVocabularyService } from '../health/allergen-vocabulary.service';
import { SupplementDosageService } from '../supplement-shop/supplement-dosage.service';
import { calculateProductionUsage } from './production-ingredient-usage';
import {
  formatSupplementUnitConcentration,
  resolveSupplementDisplayUnit,
  resolveSupplementPhysicalFormLabel,
} from './supplement-concentration.util';

export interface ProductionOrderItemForResolution {
  orderItemId: string;
  orderId?: string | null;
  dogId?: string | null;
  dogName?: string | null;
  recipeSnapshotId: string;
  productionGroupKey: string;
  recipeSnapshot: any;
  dailyIntakeG: number;
  quantityG: number;
}

export interface ResolvedProductionGroup {
  productionGroupKey: string;
  recipeSnapshotId: string;
  recipeSnapshot: any;
  hasSupplementSwitch: boolean;
  switchedDetails: SupplementSwitchRecord[];
  items: ProductionOrderItemForResolution[];
}

export interface SupplementSwitchRecord {
  fromIngredientId: string;
  fromName: string;
  toIngredientId: string;
  toName: string;
  toBrand: string | null;
  toUnitConcentration: string;
  toPhysicalFormLabel: string;
  reason: string;
}

interface LoadedSupplement {
  id: string;
  name: string;
  brand: string | null;
  productModel: string | null;
  type: string;
  baseUnit: string;
  unitDisplayLabel: string | null;
  physicalForm: string | null;
  procurementEnabled: boolean;
  inventoryTracked: boolean;
  equivalenceGroupId: string | null;
  equivalencePriority: number;
  properties: Record<string, any> | null;
  nutritionProfile: any;
  allergenTerms: string[];
  unitConcentration: string;
}

interface LoadedEquivalenceGroup {
  id: string;
  code: string;
  name: string;
  status: string;
  isActive: boolean;
  nutrientKey: string;
  nutrientLabel: string;
  nutrientUnit: string;
  members: LoadedSupplement[];
}

const STOCK_EPSILON = 1e-4;

@Injectable()
export class ProductionSupplementResolverService {
  private readonly logger = new Logger(
    ProductionSupplementResolverService.name,
  );

  constructor(
    private readonly prisma: PrismaService,
    private readonly dosageService: SupplementDosageService,
    @Optional()
    private readonly allergenVocabulary?: AllergenVocabularyService,
  ) {}

  /**
   * 排产前按合锅组批量解析与自动切换补剂。
   */
  async resolveForProductionItems(params: {
    items: ProductionOrderItemForResolution[];
    force?: boolean;
    excludeIngredientIds?: Set<string>;
  }): Promise<{
    groups: ResolvedProductionGroup[];
    warnings: string[];
  }> {
    if (params.items.length === 0) {
      return { groups: [], warnings: [] };
    }

    // 1. 先按原始 productionGroupKey 分组
    const initialGroupMap = new Map<string, ProductionOrderItemForResolution[]>();
    for (const item of params.items) {
      const list = initialGroupMap.get(item.productionGroupKey) ?? [];
      list.push(item);
      initialGroupMap.set(item.productionGroupKey, list);
    }

    // 2. 收集全部补剂 ID 与狗狗 ID
    const referencedSupplementIds = new Set<string>();
    const dogIds = new Set<string>();
    for (const item of params.items) {
      if (item.dogId) dogIds.add(item.dogId);
      const snapItems = Array.isArray(item.recipeSnapshot?.items)
        ? item.recipeSnapshot.items
        : [];
      for (const row of snapItems) {
        const type = String(
          row?.ingredient_type || row?.ingredientType || '',
        ).toUpperCase();
        const id = row?.ingredient_id || row?.ingredientId;
        if (type === 'SUPPLEMENT' && typeof id === 'string' && id) {
          referencedSupplementIds.add(id);
        }
      }
    }

    if (referencedSupplementIds.size === 0) {
      return {
        groups: Array.from(initialGroupMap.entries()).map(([key, items]) => ({
          productionGroupKey: key,
          recipeSnapshotId: items[0].recipeSnapshotId,
          recipeSnapshot: items[0].recipeSnapshot,
          hasSupplementSwitch: false,
          switchedDetails: [],
          items,
        })),
        warnings: [],
      };
    }

    // 3. 批量加载补剂、等价组、虚拟库存池与狗狗过敏原词条
    const { supplementById, groupById, availableStockById } =
      await this.loadCatalogAndStock(Array.from(referencedSupplementIds));
    const dogAllergensByDogId = await this.loadDogAllergens(Array.from(dogIds));

    // 4. 逐组解析（支持过敏原自动拆锅 + 同批次虚拟库存预扣）
    const resolvedGroups: ResolvedProductionGroup[] = [];
    const allergenBlockers: string[] = [];
    const shortages: string[] = [];
    const warnings: string[] = [];

    const workQueue: Array<{
      groupKey: string;
      items: ProductionOrderItemForResolution[];
    }> = Array.from(initialGroupMap.entries()).map(([groupKey, items]) => ({
      groupKey,
      items,
    }));

    while (workQueue.length > 0) {
      const current = workQueue.shift()!;
      const baseSnapshot = current.items[0].recipeSnapshot;
      const lossRate = Number(baseSnapshot?.production_loss_rate) || 1.07;
      const totalNetG = current.items.reduce(
        (sum, item) => sum + Number(item.quantityG || 0),
        0,
      );
      const totalRawWeightG = totalNetG * lossRate;

      const snapItems: any[] = Array.isArray(baseSnapshot?.items)
        ? baseSnapshot.items
        : [];

      // 计算原配方中所有原料的理论需求量（用于老配方无 targets 时提取原需求量，同时保证拆锅判定与执行口径一致）
      const originalUsage = calculateProductionUsage({
        recipeSnapshot: baseSnapshot,
        totalProductionG: totalNetG,
      });
      const originalRequiredById = new Map<string, number>();
      for (const u of originalUsage.items) {
        if (u.type === 'SUPPLEMENT') {
          originalRequiredById.set(
            u.ingredientId,
            (originalRequiredById.get(u.ingredientId) ?? 0) + u.requiredAmount,
          );
        }
      }

      // 检查是否需要因过敏原拆分合锅（只有多个不同 dogId 且存在部分狗过敏候选款时才拆）
      const splitCheck = await this.checkAllergenSplitNeeded({
        groupKey: current.groupKey,
        items: current.items,
        snapItems,
        totalRawWeightG,
        originalRequiredById,
        supplementById,
        groupById,
        availableStockById,
        dogAllergensByDogId,
        excludeIngredientIds: params.excludeIngredientIds,
      });

      if (splitCheck.shouldSplit && splitCheck.subgroups.length > 1) {
        workQueue.unshift(...splitCheck.subgroups);
        continue;
      }

      // 合并本组所有狗狗过敏原（同一合锅里必须满足所有狗都安全）
      const groupDogAllergens = Array.from(
        new Set(
          current.items.flatMap((it) =>
            it.dogId ? dogAllergensByDogId.get(it.dogId) ?? [] : [],
          ),
        ),
      );

      let hasSupplementSwitch = false;
      const switchedDetails: SupplementSwitchRecord[] = [];
      const nextSnapItems: any[] = [];

      for (const row of snapItems) {
        const type = String(
          row?.ingredient_type || row?.ingredientType || '',
        ).toUpperCase();
        const origId = String(row?.ingredient_id || row?.ingredientId || '');
        if (type !== 'SUPPLEMENT' || !origId) {
          nextSnapItems.push(row);
          continue;
        }

        const origSupp = supplementById.get(origId);
        if (!origSupp) {
          nextSnapItems.push(row);
          continue;
        }

        const origRequired = this.computeSingleItemRequiredAmount({
          row,
          totalRawWeightG,
          fallbackRequired: originalRequiredById.get(origId) ?? 0,
        });

        const origExcluded = Boolean(params.excludeIngredientIds?.has(origId));
        const origAllergenConflict = await this.hasAllergenConflict(
          origSupp,
          groupDogAllergens,
        );
        const origAvail = origSupp.inventoryTracked
          ? Number(availableStockById.get(origId) ?? 0)
          : Number.POSITIVE_INFINITY;

        // Step 1: 优先用原配方补剂（清尾货）—— 但过敏安全绝对优先于清尾货！
        // 若原补剂命中本组任一狗狗的过敏原（如鸡蛋壳粉命中鸡肉/鸡蛋过敏），必须跳过原款进入 Step 2 自动换款。
        if (
          !origAllergenConflict &&
          !origExcluded &&
          origSupp.procurementEnabled &&
          (!origSupp.inventoryTracked ||
            origAvail + STOCK_EPSILON >= origRequired)
        ) {
          if (origSupp.inventoryTracked && origRequired > 0) {
            availableStockById.set(origId, origAvail - origRequired);
          }
          nextSnapItems.push(this.enrichOriginalItem(row, origSupp));
          continue;
        }

        // Step 2: 原款命中过敏原 / 已停产采 / 库存不够整组 → 在已审核等价组按优先级挑替代
        const eqGroup = origSupp.equivalenceGroupId
          ? groupById.get(origSupp.equivalenceGroupId) ?? null
          : null;

        const switchReason = origAllergenConflict
          ? `原补剂【${origSupp.name}】触发狗狗过敏原，自动切换安全替代款`
          : origExcluded
            ? '现场标记尾货不足'
            : !origSupp.procurementEnabled
              ? '原补剂已关闭生产排单'
              : `原补剂余量不足（需 ${this.round3(origRequired)}${resolveSupplementDisplayUnit(origSupp)}，可用 ${this.round3(Math.max(0, origAvail))}${resolveSupplementDisplayUnit(origSupp)}）`;

        const candidatePick = await this.pickEquivalentReplacement({
          row,
          origSupp,
          origRequired,
          totalRawWeightG,
          eqGroup,
          availableStockById,
          groupDogAllergens,
          excludeIngredientIds: params.excludeIngredientIds,
          allowInsufficientForForce: Boolean(params.force),
        });

        if (candidatePick.picked) {
          const { candidate, convertedRow, convertedRequired, insufficient } =
            candidatePick.picked;
          if (candidate.inventoryTracked && convertedRequired > 0) {
            const prevAvail = Number(availableStockById.get(candidate.id) ?? 0);
            availableStockById.set(candidate.id, prevAvail - convertedRequired);
          }
          hasSupplementSwitch = true;
          switchedDetails.push({
            fromIngredientId: origSupp.id,
            fromName: origSupp.name,
            toIngredientId: candidate.id,
            toName: candidate.name,
            toBrand: candidate.brand,
            toUnitConcentration: candidate.unitConcentration,
            toPhysicalFormLabel: resolveSupplementPhysicalFormLabel(
              candidate.physicalForm,
              resolveSupplementDisplayUnit(candidate),
            ),
            reason: switchReason,
          });
          nextSnapItems.push(convertedRow);
          if (insufficient) {
            warnings.push(
              `食谱「${baseSnapshot?.name || ''}」补剂【${origSupp.name}】已强制切至【${candidate.name}】，但库存仍不足`,
            );
          }
          continue;
        }

        // Step 3: 同组无可用替代款
        const recipeName = String(baseSnapshot?.name || current.items[0].recipeSnapshotId);
        const detailReason = candidatePick.failureReason || switchReason;
        const msg = `食谱「${recipeName}」补剂【${origSupp.name}】无法排产：${detailReason}`;
        if (origAllergenConflict) {
          // B-1 食品安全红线：原补剂命中狗狗过敏原且无安全替代款时，
          // 即使传了 force=true（强制排产）也绝对不允许回退投喂致敏补剂！
          allergenBlockers.push(msg);
          continue;
        }
        if (params.force) {
          warnings.push(`${msg}（已因强制排产跳过拦截）`);
          nextSnapItems.push(this.enrichOriginalItem(row, origSupp));
        } else {
          shortages.push(msg);
          nextSnapItems.push(this.enrichOriginalItem(row, origSupp));
        }
      }

      const resolvedSnapshot = hasSupplementSwitch
        ? {
            ...baseSnapshot,
            _productionSupplementResolved: true,
            _productionSupplementSwitches: switchedDetails,
            items: nextSnapItems,
          }
        : {
            ...baseSnapshot,
            items: nextSnapItems,
          };

      resolvedGroups.push({
        productionGroupKey: current.groupKey,
        recipeSnapshotId: current.items[0].recipeSnapshotId,
        recipeSnapshot: resolvedSnapshot,
        hasSupplementSwitch,
        switchedDetails,
        items: current.items,
      });
    }

    if (allergenBlockers.length > 0) {
      throw new BadRequestException(
        `排产拦截（过敏安全红线）：以下补剂触发狗狗过敏原且同等价组无可用安全替代款，严禁强制排产，请先调整配方或补齐安全替代补剂：\n${allergenBlockers.join('\n')}`,
      );
    }

    if (shortages.length > 0 && !params.force) {
      throw new BadRequestException(
        `排产拦截：以下补剂库存不足且同等价组无可用替代，请先补货或盘点：\n${shortages.join('\n')}`,
      );
    }

    return { groups: resolvedGroups, warnings };
  }

  /**
   * 备货批次（如试吃装）单份配方快照解析补剂。
   */
  async resolveForSingleSnapshot(params: {
    recipeSnapshot: any;
    totalNetWeightG: number;
    dogIds?: string[];
    force?: boolean;
    excludeIngredientIds?: Set<string>;
    /** 试吃装现货备货开关：禁止把无敏补剂自动切换成含常见过敏原的替代款 */
    disallowAllergenicSwitch?: boolean;
  }): Promise<{
    recipeSnapshot: any;
    hasSupplementSwitch: boolean;
    switchedDetails: SupplementSwitchRecord[];
    warnings: string[];
  }> {
    // 单个/兄弟锅整体切换不拆锅，合并所有狗过敏原一起判定
    const { supplementById, groupById, availableStockById } =
      await this.loadCatalogAndStockFromSnapshot(params.recipeSnapshot);

    if (supplementById.size === 0) {
      return {
        recipeSnapshot: params.recipeSnapshot,
        hasSupplementSwitch: false,
        switchedDetails: [],
        warnings: [],
      };
    }

    const dogAllergensByDogId = await this.loadDogAllergens(
      (params.dogIds ?? []).filter(Boolean),
    );
    const groupDogAllergens = Array.from(
      new Set(
        Array.from(dogAllergensByDogId.values()).flat(),
      ),
    );

    const lossRate = Number(params.recipeSnapshot?.production_loss_rate) || 1.07;
    const totalRawWeightG = params.totalNetWeightG * lossRate;
    const originalUsage = calculateProductionUsage({
      recipeSnapshot: params.recipeSnapshot,
      totalProductionG: params.totalNetWeightG,
    });
    const originalRequiredById = new Map<string, number>();
    for (const u of originalUsage.items) {
      if (u.type === 'SUPPLEMENT') {
        originalRequiredById.set(
          u.ingredientId,
          (originalRequiredById.get(u.ingredientId) ?? 0) + u.requiredAmount,
        );
      }
    }

    const snapItems: any[] = Array.isArray(params.recipeSnapshot?.items)
      ? params.recipeSnapshot.items
      : [];
    let hasSupplementSwitch = false;
    const switchedDetails: SupplementSwitchRecord[] = [];
    const warnings: string[] = [];
    const allergenBlockers: string[] = [];
    const shortages: string[] = [];
    const nextSnapItems: any[] = [];

    for (const row of snapItems) {
      const type = String(
        row?.ingredient_type || row?.ingredientType || '',
      ).toUpperCase();
      const origId = String(row?.ingredient_id || row?.ingredientId || '');
      if (type !== 'SUPPLEMENT' || !origId) {
        nextSnapItems.push(row);
        continue;
      }

      const origSupp = supplementById.get(origId);
      if (!origSupp) {
        nextSnapItems.push(row);
        continue;
      }

      const origRequired = this.computeSingleItemRequiredAmount({
        row,
        totalRawWeightG,
        fallbackRequired: originalRequiredById.get(origId) ?? 0,
      });

      const origExcluded = Boolean(params.excludeIngredientIds?.has(origId));
      const origAllergenConflict = await this.hasAllergenConflict(
        origSupp,
        groupDogAllergens,
      );
      const origAvail = origSupp.inventoryTracked
        ? Number(availableStockById.get(origId) ?? 0)
        : Number.POSITIVE_INFINITY;

      if (
        !origAllergenConflict &&
        !origExcluded &&
        origSupp.procurementEnabled &&
        (!origSupp.inventoryTracked || origAvail + STOCK_EPSILON >= origRequired)
      ) {
        if (origSupp.inventoryTracked && origRequired > 0) {
          availableStockById.set(origId, origAvail - origRequired);
        }
        nextSnapItems.push(this.enrichOriginalItem(row, origSupp));
        continue;
      }

      const eqGroup = origSupp.equivalenceGroupId
        ? groupById.get(origSupp.equivalenceGroupId) ?? null
        : null;
      const switchReason = origAllergenConflict
        ? `原补剂【${origSupp.name}】触发狗狗过敏原，自动切换安全替代款`
        : origExcluded
          ? '现场确认老款空瓶/不足'
          : !origSupp.procurementEnabled
            ? '原补剂已关闭生产排单'
            : `原补剂余量不足（需 ${this.round3(origRequired)}${resolveSupplementDisplayUnit(origSupp)}，可用 ${this.round3(Math.max(0, origAvail))}${resolveSupplementDisplayUnit(origSupp)}）`;

      const pick = await this.pickEquivalentReplacement({
        row,
        origSupp,
        origRequired,
        totalRawWeightG,
        eqGroup,
        availableStockById,
        groupDogAllergens,
        excludeIngredientIds: params.excludeIngredientIds,
        allowInsufficientForForce: Boolean(params.force),
        disallowAllergenicSwitch: Boolean(params.disallowAllergenicSwitch),
      });

      if (pick.picked) {
        const { candidate, convertedRow, convertedRequired, insufficient } =
          pick.picked;
        if (candidate.inventoryTracked && convertedRequired > 0) {
          const prevAvail = Number(availableStockById.get(candidate.id) ?? 0);
          availableStockById.set(candidate.id, prevAvail - convertedRequired);
        }
        hasSupplementSwitch = true;
        switchedDetails.push({
          fromIngredientId: origSupp.id,
          fromName: origSupp.name,
          toIngredientId: candidate.id,
          toName: candidate.name,
          toBrand: candidate.brand,
          toUnitConcentration: candidate.unitConcentration,
          toPhysicalFormLabel: resolveSupplementPhysicalFormLabel(
            candidate.physicalForm,
            resolveSupplementDisplayUnit(candidate),
          ),
          reason: switchReason,
        });
        nextSnapItems.push(convertedRow);
        if (insufficient) {
          warnings.push(`补剂【${origSupp.name}】切至【${candidate.name}】后库存仍偏低`);
        }
      } else {
        const msg = `补剂【${origSupp.name}】无法切换：${pick.failureReason || switchReason}`;
        if (origAllergenConflict) {
          allergenBlockers.push(msg);
          continue;
        }
        if (params.force) {
          warnings.push(msg);
          nextSnapItems.push(this.enrichOriginalItem(row, origSupp));
        } else {
          shortages.push(msg);
          nextSnapItems.push(this.enrichOriginalItem(row, origSupp));
        }
      }
    }

    if (allergenBlockers.length > 0) {
      throw new BadRequestException(
        `排产拦截（过敏安全红线）：${allergenBlockers.join('；')}`,
      );
    }

    if (shortages.length > 0 && !params.force) {
      throw new BadRequestException(shortages.join('；'));
    }

    const existingSwitches = Array.isArray(
      params.recipeSnapshot?._productionSupplementSwitches,
    )
      ? params.recipeSnapshot._productionSupplementSwitches
      : [];

    return {
      recipeSnapshot: {
        ...params.recipeSnapshot,
        ...(hasSupplementSwitch
          ? {
              _productionSupplementResolved: true,
              _productionSupplementSwitches: [
                ...existingSwitches,
                ...switchedDetails,
              ],
            }
          : {}),
        items: nextSnapItems,
      },
      hasSupplementSwitch,
      switchedDetails,
      warnings,
    };
  }

  private async loadCatalogAndStockFromSnapshot(recipeSnapshot: any) {
    const ids = new Set<string>();
    const items = Array.isArray(recipeSnapshot?.items)
      ? recipeSnapshot.items
      : [];
    for (const row of items) {
      const type = String(
        row?.ingredient_type || row?.ingredientType || '',
      ).toUpperCase();
      const id = row?.ingredient_id || row?.ingredientId;
      if (type === 'SUPPLEMENT' && typeof id === 'string' && id) {
        ids.add(id);
      }
    }
    return this.loadCatalogAndStock(Array.from(ids));
  }

  private async loadCatalogAndStock(referencedIds: string[]): Promise<{
    supplementById: Map<string, LoadedSupplement>;
    groupById: Map<string, LoadedEquivalenceGroup>;
    availableStockById: Map<string, number>;
  }> {
    const supplementById = new Map<string, LoadedSupplement>();
    const groupById = new Map<string, LoadedEquivalenceGroup>();
    const availableStockById = new Map<string, number>();

    if (
      referencedIds.length === 0 ||
      typeof this.prisma?.ingredient?.findMany !== 'function'
    ) {
      return { supplementById, groupById, availableStockById };
    }

    const baseRows = await this.prisma.ingredient.findMany({
      where: { id: { in: referencedIds } },
      include: {
        allergenTags: {
          include: {
            allergenTag: {
              select: { name: true, code: true, aliases: true },
            },
          },
        },
        equivalenceGroup: {
          select: {
            id: true,
            code: true,
            name: true,
            status: true,
            isActive: true,
            nutrientKey: true,
            nutrientLabel: true,
            nutrientUnit: true,
          },
        },
      },
    });

    const approvedGroupIds = Array.from(
      new Set(
        baseRows
          .map((r) => r.equivalenceGroup)
          .filter((g): g is NonNullable<typeof g> =>
            Boolean(g && g.status === 'APPROVED' && g.isActive),
          )
          .map((g) => g.id),
      ),
    );

    const groupMemberRows =
      approvedGroupIds.length > 0
        ? await this.prisma.ingredient.findMany({
            where: {
              equivalenceGroupId: { in: approvedGroupIds },
              type: IngredientType.SUPPLEMENT,
            },
            orderBy: [{ equivalencePriority: 'asc' }, { name: 'asc' }],
            include: {
              allergenTags: {
                include: {
                  allergenTag: {
                    select: { name: true, code: true, aliases: true },
                  },
                },
              },
              equivalenceGroup: {
                select: {
                  id: true,
                  code: true,
                  name: true,
                  status: true,
                  isActive: true,
                  nutrientKey: true,
                  nutrientLabel: true,
                  nutrientUnit: true,
                },
              },
            },
          })
        : [];

    const toLoaded = (row: any): LoadedSupplement => {
      const props =
        row.properties && typeof row.properties === 'object'
          ? (row.properties as Record<string, any>)
          : null;
      const allergenTerms = Array.from(
        new Set(
          (row.allergenTags || []).flatMap((link: any) => {
            const tag = link?.allergenTag;
            if (!tag) return [];
            return [tag.name, ...(Array.isArray(tag.aliases) ? tag.aliases : [])]
              .map((s: any) => String(s || '').trim())
              .filter(Boolean);
          }),
        ),
      ) as string[];

      const unitConcentration = formatSupplementUnitConcentration(
        {
          name: row.name,
          type: row.type,
          baseUnit: row.baseUnit,
          unitDisplayLabel: row.unitDisplayLabel,
          physicalForm: row.physicalForm,
          productModel: row.productModel,
          properties: props,
          nutritionProfile: row.nutritionProfile,
          equivalenceGroup: row.equivalenceGroup,
        },
        this.dosageService,
      );

      return {
        id: row.id,
        name: row.name,
        brand: row.brand ?? null,
        productModel: row.productModel ?? null,
        type: String(row.type),
        baseUnit: String(row.baseUnit),
        unitDisplayLabel: row.unitDisplayLabel ?? null,
        physicalForm: row.physicalForm ?? null,
        procurementEnabled: Boolean(row.procurementEnabled),
        inventoryTracked: row.inventoryTracked !== false,
        equivalenceGroupId: row.equivalenceGroupId ?? null,
        equivalencePriority: Number(row.equivalencePriority ?? 0),
        properties: props,
        nutritionProfile: row.nutritionProfile ?? null,
        allergenTerms,
        unitConcentration,
      };
    };

    for (const row of baseRows) {
      supplementById.set(row.id, toLoaded(row));
      if (
        row.equivalenceGroup &&
        row.equivalenceGroup.status === 'APPROVED' &&
        row.equivalenceGroup.isActive &&
        !groupById.has(row.equivalenceGroup.id)
      ) {
        groupById.set(row.equivalenceGroup.id, {
          ...row.equivalenceGroup,
          members: [],
        });
      }
    }

    for (const row of groupMemberRows) {
      const loaded = toLoaded(row);
      supplementById.set(row.id, loaded);
      if (row.equivalenceGroupId && groupById.has(row.equivalenceGroupId)) {
        groupById.get(row.equivalenceGroupId)!.members.push(loaded);
      }
    }

    // 排序每个等价组成员
    for (const g of groupById.values()) {
      g.members.sort(
        (a, b) =>
          a.equivalencePriority - b.equivalencePriority ||
          a.name.localeCompare(b.name, 'zh-CN'),
      );
    }

    const allIds = Array.from(supplementById.keys());
    if (
      allIds.length > 0 &&
      typeof this.prisma?.inventoryLedgerEntry?.groupBy === 'function'
    ) {
      const sums = await this.prisma.inventoryLedgerEntry.groupBy({
        by: ['ingredientId'],
        where: { ingredientId: { in: allIds } },
        _sum: { deltaG: true },
      });
      for (const row of sums) {
        availableStockById.set(row.ingredientId, Number(row._sum.deltaG ?? 0));
      }
    }

    return { supplementById, groupById, availableStockById };
  }

  private async loadDogAllergens(
    dogIds: string[],
  ): Promise<Map<string, string[]>> {
    const map = new Map<string, string[]>();
    const unique = Array.from(new Set(dogIds.filter(Boolean)));
    if (
      unique.length === 0 ||
      typeof this.prisma?.dog?.findMany !== 'function'
    ) {
      return map;
    }

    const dogs = await this.prisma.dog.findMany({
      where: { id: { in: unique } },
      select: {
        id: true,
        allergyFoods: true,
        allergyRecords: {
          select: { allergen: true, certainty: true },
        },
      },
    });

    for (const dog of dogs) {
      const terms = new Set<string>();
      for (const rec of dog.allergyRecords || []) {
        // P1-4：已排除（验证不过敏）的记录不再触发换补剂或拆锅
        if (String(rec.certainty || '').toUpperCase() === 'RULED_OUT') {
          continue;
        }
        // H-3 修复：按分隔符拆词（支持单条记录写“牛肉、海鲜”）并过滤无效占位词
        for (const part of splitAllergyKeywords(rec.allergen)) {
          terms.add(part);
        }
      }
      for (const part of splitAllergyKeywords(dog.allergyFoods)) {
        terms.add(part);
      }
      if (terms.size > 0) {
        map.set(dog.id, Array.from(terms));
      }
    }
    return map;
  }

  /**
   * 判定补剂是否含有常见致敏成分（用于试吃装现货备货时禁止无敏补剂自动切向致敏补剂）
   */
  private getSupplementCommonAllergenKeys(supp: LoadedSupplement): Set<string> {
    const keys = new Set<string>();
    for (const term of supp.allergenTerms) {
      const clean = String(term || '').trim().toLowerCase();
      if (clean) keys.add(clean);
    }
    const labelNames = Array.isArray(supp.properties?.label_names)
      ? supp.properties!.label_names.map((v: any) => String(v || '').trim())
      : [];
    const baseText = scrubFalsePositiveTerms(
      [supp.name, ...labelNames].join(' ').toLowerCase(),
    );
    if (/鱼油|鱼肝油|深海鱼|沙丁鱼|三文鱼|凤尾鱼|鳕鱼|鱼/.test(baseText)) {
      keys.add('fish');
    }
    if (/磷虾|绿唇贻贝|贻贝|牡蛎|生蚝|贝壳|贝类|虾|蟹/.test(baseText)) {
      keys.add('shellfish');
    }
    if (/蛋壳|鸡蛋|蛋黄|蛋清|鸭蛋|鹌鹑蛋/.test(baseText)) {
      keys.add('egg');
    }
    if (/乳清|牛奶|羊奶|奶粉|乳制品/.test(baseText)) {
      keys.add('dairy');
    }
    if (/牛骨|牛肉|牛肝|牛心/.test(baseText)) {
      keys.add('beef');
    }
    if (/鸡肉|鸡肝|鸡心|鸡胸|鸡架/.test(baseText)) {
      keys.add('chicken');
    }
    if (/大豆|黄豆|豆粕|小麦|麸质|花生/.test(baseText)) {
      keys.add('grain_legume_nut');
    }
    return keys;
  }

  private async hasAllergenConflict(
    candidate: LoadedSupplement,
    dogAllergens: string[],
  ): Promise<boolean> {
    if (dogAllergens.length === 0) return false;

    const labelNames = Array.isArray(candidate.properties?.label_names)
      ? candidate.properties!.label_names.map((v: any) => String(v || '').trim())
      : [];
    const baseText = [candidate.name, ...labelNames].join(' ');
    const impliedStems: string[] = [];
    if (/鱼油|鱼肝油|深海鱼|沙丁鱼|三文鱼|凤尾鱼/.test(baseText)) {
      impliedStems.push('鱼', '鱼类', '海鲜', '水产');
    }
    // 方案 B + 决议 3：蛋壳粉/蛋类补剂同时对鸡蛋过敏与鸡肉过敏生效
    if (/蛋壳|鸡蛋|蛋黄|蛋清/.test(baseText)) {
      impliedStems.push('蛋', '鸡蛋', '蛋类', '鸡', '鸡肉');
    }
    const candidateNames = Array.from(
      new Set(
        [
          candidate.name,
          ...candidate.allergenTerms,
          ...labelNames,
          ...impliedStems,
        ].filter(Boolean),
      ),
    );

    if (this.allergenVocabulary) {
      const hits = await this.allergenVocabulary.matchIngredients({
        dogAllergens,
        ingredientNames: candidateNames,
      });
      if (hits.length > 0) return true;
    }

    // 兜底直接比对：
    // 1) 剔除蛋氨酸/牛磺酸/鸡毛菜/鱼腥草等非致敏专有名词（若过敏词本身就是该词则保留，防真忌口失灵）；
    // 2) 对狗狗过敏词同样剔除防误伤词，防止“鸡毛菜”误触发蛋壳粉的“鸡”词干、“鱼腥草”误触发鱼油的“鱼”词干。
    const impliedSet = new Set(impliedStems.map((s) => s.toLowerCase()));
    for (const rawAllergen of dogAllergens) {
      if (isAllergyPlaceholder(rawAllergen)) continue;
      const cleaned = (
        extractCleanAllergenTerm(rawAllergen) || rawAllergen
      ).toLowerCase();
      if (!cleaned) continue;
      const scrubbedAllergenForStem = scrubFalsePositiveTerms(cleaned);
      for (const name of candidateNames) {
        const lowerName = scrubFalsePositiveTerms(name.toLowerCase(), cleaned);
        if (!lowerName) continue;
        if (
          impliedSet.has(lowerName) &&
          scrubbedAllergenForStem &&
          (scrubbedAllergenForStem === lowerName ||
            scrubbedAllergenForStem.includes(lowerName))
        ) {
          return true;
        }
        if (cleaned.length >= 2 && lowerName.includes(cleaned)) {
          return true;
        }
      }
    }
    return false;
  }

  private async checkAllergenSplitNeeded(params: {
    groupKey: string;
    items: ProductionOrderItemForResolution[];
    snapItems: any[];
    totalRawWeightG: number;
    originalRequiredById: Map<string, number>;
    supplementById: Map<string, LoadedSupplement>;
    groupById: Map<string, LoadedEquivalenceGroup>;
    availableStockById: Map<string, number>;
    dogAllergensByDogId: Map<string, string[]>;
    excludeIngredientIds?: Set<string>;
  }): Promise<{
    shouldSplit: boolean;
    subgroups: Array<{
      groupKey: string;
      items: ProductionOrderItemForResolution[];
    }>;
  }> {
    if (params.items.length <= 1) {
      return { shouldSplit: false, subgroups: [] };
    }

    // 检查合锅内是否至少有一只狗有过敏记录
    const dogKeysWithAllergies = params.items.filter(
      (it) =>
        it.dogId && (params.dogAllergensByDogId.get(it.dogId)?.length ?? 0) > 0,
    );
    if (dogKeysWithAllergies.length === 0) {
      return { shouldSplit: false, subgroups: [] };
    }

    // 按每条订单项对「全部待切换补剂的所有候选款」的安全位掩码分桶，支持多候选、多狗不同过敏原精准拆锅
    const candidateSetsToEvaluate: LoadedSupplement[][] = [];
    for (const row of params.snapItems) {
      const type = String(
        row?.ingredient_type || row?.ingredientType || '',
      ).toUpperCase();
      const origId = String(row?.ingredient_id || row?.ingredientId || '');
      if (type !== 'SUPPLEMENT' || !origId) continue;

      const origSupp = params.supplementById.get(origId);
      if (!origSupp) continue;
      const origExcluded = Boolean(params.excludeIngredientIds?.has(origId));
      const origAvail = origSupp.inventoryTracked
        ? Number(params.availableStockById.get(origId) ?? 0)
        : Number.POSITIVE_INFINITY;
      const origReq = this.computeSingleItemRequiredAmount({
        row,
        totalRawWeightG: params.totalRawWeightG,
        fallbackRequired: params.originalRequiredById.get(origId) ?? 0,
      });

      // 检查本合锅内是否有任意狗狗对原补剂过敏（即使原补剂库存充足也需拆锅）
      let anyDogConflictsWithOrig = false;
      for (const item of params.items) {
        const dogAllergens = item.dogId
          ? params.dogAllergensByDogId.get(item.dogId) ?? []
          : [];
        if (
          dogAllergens.length > 0 &&
          (await this.hasAllergenConflict(origSupp, dogAllergens))
        ) {
          anyDogConflictsWithOrig = true;
          break;
        }
      }

      if (
        !anyDogConflictsWithOrig &&
        !origExcluded &&
        origSupp.procurementEnabled &&
        (!origSupp.inventoryTracked || origAvail + STOCK_EPSILON >= origReq)
      ) {
        continue;
      }

      const eqGroup = origSupp.equivalenceGroupId
        ? params.groupById.get(origSupp.equivalenceGroupId) ?? null
        : null;
      const activeCandidates = eqGroup
        ? eqGroup.members.filter(
            (m) =>
              m.id !== origId &&
              m.procurementEnabled &&
              !params.excludeIngredientIds?.has(m.id),
          )
        : [];
      const evalList = anyDogConflictsWithOrig
        ? [origSupp, ...activeCandidates]
        : activeCandidates;
      if (evalList.length > 0) {
        candidateSetsToEvaluate.push(evalList);
      }
    }

    if (candidateSetsToEvaluate.length === 0) {
      return { shouldSplit: false, subgroups: [] };
    }

    const buckets = new Map<string, ProductionOrderItemForResolution[]>();
    for (const item of params.items) {
      const allergens = item.dogId
        ? params.dogAllergensByDogId.get(item.dogId) ?? []
        : [];
      const sigParts: string[] = [];
      for (const candidates of candidateSetsToEvaluate) {
        let mask = '';
        for (const cand of candidates) {
          const conflict = await this.hasAllergenConflict(cand, allergens);
          mask += conflict ? '0' : '1';
        }
        sigParts.push(mask);
      }
      const sig = sigParts.join('|');
      const list = buckets.get(sig) ?? [];
      list.push(item);
      buckets.set(sig, list);
    }

    if (buckets.size > 1) {
      // H-4 修复：按“可用安全候选数最少（过敏受限最严）”优先排序，
      // 保证重度过敏狗狗优先拿到稀缺无敏替代款库存，不被无过敏订单抢光。
      const sortedEntries = Array.from(buckets.entries()).sort(([sigA], [sigB]) => {
        const safeCountA = (sigA.match(/1/g) || []).length;
        const safeCountB = (sigB.match(/1/g) || []).length;
        return safeCountA - safeCountB;
      });
      let idx = 0;
      const subgroups = sortedEntries.map(([sig, items]) => {
        idx += 1;
        return {
          groupKey: `${params.groupKey}::allergy-${idx}-${sig}`,
          items,
        };
      });
      return { shouldSplit: true, subgroups };
    }

    return { shouldSplit: false, subgroups: [] };
  }

  private async pickEquivalentReplacement(params: {
    row: any;
    origSupp: LoadedSupplement;
    origRequired: number;
    totalRawWeightG: number;
    eqGroup: LoadedEquivalenceGroup | null;
    availableStockById: Map<string, number>;
    groupDogAllergens: string[];
    excludeIngredientIds?: Set<string>;
    allowInsufficientForForce: boolean;
    disallowAllergenicSwitch?: boolean;
  }): Promise<{
    picked?: {
      candidate: LoadedSupplement;
      convertedRow: any;
      convertedRequired: number;
      insufficient: boolean;
    };
    failureReason?: string;
  }> {
    const {
      row,
      origSupp,
      origRequired,
      totalRawWeightG,
      eqGroup,
      availableStockById,
      groupDogAllergens,
      excludeIngredientIds,
      allowInsufficientForForce,
      disallowAllergenicSwitch,
    } = params;

    if (!eqGroup) {
      return { failureReason: '该补剂尚未加入已审核通过的等价组，无法自动切换' };
    }

    const activeCandidates = eqGroup.members.filter(
      (m) =>
        m.id !== origSupp.id &&
        m.procurementEnabled &&
        !excludeIngredientIds?.has(m.id),
    );

    if (activeCandidates.length === 0) {
      return {
        failureReason: `等价组「${eqGroup.name}」内没有其他开启生产排单的替代补剂`,
      };
    }

    const origAllergenKeys = disallowAllergenicSwitch
      ? this.getSupplementCommonAllergenKeys(origSupp)
      : null;

    const rejectionReasons: string[] = [];
    let forceFallback: {
      candidate: LoadedSupplement;
      convertedRow: any;
      convertedRequired: number;
    } | null = null;

    for (const candidate of activeCandidates) {
      if (disallowAllergenicSwitch && origAllergenKeys) {
        const candAllergenKeys = this.getSupplementCommonAllergenKeys(candidate);
        const introducesNewAllergen = Array.from(candAllergenKeys).some(
          (k) => !origAllergenKeys.has(k),
        );
        if (introducesNewAllergen) {
          rejectionReasons.push(
            `${candidate.name}（含常见过敏原，试吃装现货备货禁止自动切换至致敏补剂）`,
          );
          continue;
        }
      }

      if (await this.hasAllergenConflict(candidate, groupDogAllergens)) {
        rejectionReasons.push(`${candidate.name}（触发狗狗过敏原已跳过）`);
        continue;
      }

      const converted = this.convertSnapshotItemToCandidate({
        row,
        origSupp,
        candidate,
        origRequired,
        totalRawWeightG,
        eqGroup,
      });

      if (!converted) {
        rejectionReasons.push(`${candidate.name}（缺少有效浓度，无法换算用量）`);
        continue;
      }

      const candAvail = candidate.inventoryTracked
        ? Number(availableStockById.get(candidate.id) ?? 0)
        : Number.POSITIVE_INFINITY;

      if (!forceFallback) {
        forceFallback = {
          candidate,
          convertedRow: converted.convertedRow,
          convertedRequired: converted.convertedRequired,
        };
      }

      if (
        !candidate.inventoryTracked ||
        candAvail + STOCK_EPSILON >= converted.convertedRequired
      ) {
        return {
          picked: {
            candidate,
            convertedRow: converted.convertedRow,
            convertedRequired: converted.convertedRequired,
            insufficient: false,
          },
        };
      }

      const candUnit = resolveSupplementDisplayUnit(candidate);
      rejectionReasons.push(
        `${candidate.name}（需 ${this.round3(converted.convertedRequired)}${candUnit}，可用 ${this.round3(Math.max(0, candAvail))}${candUnit}）`,
      );
    }

    if (allowInsufficientForForce && forceFallback) {
      return {
        picked: {
          ...forceFallback,
          insufficient: true,
        },
      };
    }

    return {
      failureReason: `等价组「${eqGroup.name}」候选补剂均不可用：${rejectionReasons.join('；')}`,
    };
  }

  /**
   * 双轨精准换算：
   * - 轨道 1：原食谱项带有 supplement_targets → 直接用新款营养档案调用 calculateSupplementDose；
   * - 轨道 2：无 supplement_targets 的早期老食谱（或新款缺少某项非主目标）→ 按等价组主营养素浓度等比折算并写入标准 supplement_targets。
   */
  private convertSnapshotItemToCandidate(params: {
    row: any;
    origSupp: LoadedSupplement;
    candidate: LoadedSupplement;
    origRequired: number;
    totalRawWeightG: number;
    eqGroup: LoadedEquivalenceGroup;
  }): { convertedRow: any; convertedRequired: number } | null {
    const { row, origSupp, candidate, origRequired, totalRawWeightG, eqGroup } =
      params;

    const candUnit = resolveSupplementDisplayUnit(candidate);
    const candProfile = normalizeNutritionProfile(candidate.nutritionProfile);
    const rawTargets: SupplementTarget[] = Array.isArray(row?.supplement_targets)
      ? row.supplement_targets.filter(
          (t: any) => t?.fieldPath && Number(t?.targetValuePerKg) > 0,
        )
      : [];

    let nextTargets: SupplementTarget[] | null = null;
    let convertedRequired = 0;

    // 轨道 1：沿用原营养目标重算
    if (rawTargets.length > 0 && candProfile) {
      try {
        const dose = calculateSupplementDose({
          nutritionProfile: candProfile,
          targets: rawTargets,
          basisWeightG: totalRawWeightG,
          baseUnit: candidate.baseUnit,
          lossRate: 1,
        });
        if (Number.isFinite(dose.amount) && dose.amount > 0) {
          convertedRequired = Math.round(dose.amount * 10000) / 10000;
          nextTargets = rawTargets;
        }
      } catch {
        // 回退到轨道 2
      }
    }

    // 轨道 2：按等价组主营养素单单位浓度等比折算（覆盖 308 处无 targets 的早期定制食谱）
    if (convertedRequired <= 0) {
      const targetSpec = {
        fieldPath: eqGroup.nutrientKey,
        label: eqGroup.nutrientLabel || eqGroup.nutrientKey,
        unit: eqGroup.nutrientUnit,
        targetValuePerKg: 1,
      };
      const origConc = this.dosageService.resolveConcentration(
        origSupp,
        targetSpec,
      );
      const candConc = this.dosageService.resolveConcentration(
        candidate,
        targetSpec,
      );

      if (
        origConc.status !== 'OK' ||
        candConc.status !== 'OK' ||
        origConc.value <= 0 ||
        candConc.value <= 0
      ) {
        return null;
      }

      if (origRequired <= 0 || totalRawWeightG <= 0) {
        return null;
      }

      const totalNutrientNeeded = origRequired * origConc.value;
      convertedRequired =
        Math.round((totalNutrientNeeded / candConc.value) * 10000) / 10000;
      const targetValuePerKg =
        Math.round((totalNutrientNeeded / (totalRawWeightG / 1000)) * 10000) /
        10000;
      nextTargets = [
        {
          fieldPath: eqGroup.nutrientKey,
          label: eqGroup.nutrientLabel || eqGroup.nutrientKey,
          unit: eqGroup.nutrientUnit,
          targetValuePerKg,
        },
      ];
    }

    if (convertedRequired <= 0) {
      return null;
    }

    const candProps = candidate.properties ?? {};
    const nextRatio =
      totalRawWeightG > 0
        ? Math.round((convertedRequired / totalRawWeightG) * 100 * 1000000) /
          1000000
        : Number(row?.ratio || 0);

    const existingFrom = row?.auto_switched_from;
    const autoSwitchedFrom = {
      ingredientId: existingFrom?.ingredientId || origSupp.id,
      name: existingFrom?.name || origSupp.name,
      brand: existingFrom?.brand ?? origSupp.brand,
      productModel: existingFrom?.productModel ?? origSupp.productModel,
      switchedAt: new Date().toISOString(),
    };

    const convertedRow = {
      ...row,
      ingredient_id: candidate.id,
      ingredientId: candidate.id,
      name: candidate.name,
      standardIngredientName: candidate.name,
      brand: candidate.brand ?? undefined,
      productModel: candidate.productModel ?? undefined,
      base_unit: candidate.baseUnit,
      baseUnit: candidate.baseUnit,
      unit: candUnit,
      unit_display_label: candUnit,
      unitDisplayLabel: candUnit,
      physical_form: candidate.physicalForm ?? undefined,
      physicalForm: candidate.physicalForm ?? undefined,
      unit_concentration: candidate.unitConcentration || undefined,
      unitConcentration: candidate.unitConcentration || undefined,
      ratio: nextRatio,
      supplement_targets: nextTargets,
      nutrition_profile_snapshot: candProfile ?? candidate.nutritionProfile ?? null,
      properties: {
        ...(row?.properties && typeof row.properties === 'object'
          ? row.properties
          : {}),
        ...(candProps.label_category
          ? { label_category: candProps.label_category }
          : {}),
        ...(Array.isArray(candProps.label_names) &&
        candProps.label_names.length > 0
          ? { label_names: candProps.label_names }
          : {}),
        ...(candProps.display_unit ? { display_unit: candProps.display_unit } : {}),
        ...(candProps.serving_unit_label
          ? { serving_unit_label: candProps.serving_unit_label }
          : {}),
      },
      auto_switched_from: autoSwitchedFrom,
      autoSwitchedFromName: autoSwitchedFrom.name,
    };

    return { convertedRow, convertedRequired };
  }

  private enrichOriginalItem(row: any, supp: LoadedSupplement): any {
    const unit = resolveSupplementDisplayUnit(supp);
    return {
      ...row,
      brand: row?.brand || supp.brand || undefined,
      productModel: row?.productModel || supp.productModel || undefined,
      physical_form: row?.physical_form || supp.physicalForm || undefined,
      physicalForm: row?.physicalForm || supp.physicalForm || undefined,
      unit_display_label: row?.unit_display_label || unit,
      unitDisplayLabel: row?.unitDisplayLabel || unit,
      unit_concentration:
        row?.unit_concentration || supp.unitConcentration || undefined,
      unitConcentration:
        row?.unitConcentration || supp.unitConcentration || undefined,
    };
  }

  private computeSingleItemRequiredAmount(params: {
    row: any;
    totalRawWeightG: number;
    fallbackRequired: number;
  }): number {
    const { row, totalRawWeightG, fallbackRequired } = params;
    const rawTargets: SupplementTarget[] = Array.isArray(row?.supplement_targets)
      ? row.supplement_targets.filter(
          (t: any) => t?.fieldPath && Number(t?.targetValuePerKg) > 0,
        )
      : [];
    if (rawTargets.length > 0 && row?.nutrition_profile_snapshot) {
      try {
        const dose = calculateSupplementDose({
          nutritionProfile: row.nutrition_profile_snapshot,
          targets: rawTargets,
          basisWeightG: totalRawWeightG,
          baseUnit: row?.base_unit ?? row?.baseUnit ?? null,
          lossRate: 1,
        });
        if (Number.isFinite(dose.amount) && dose.amount > 0) {
          return Math.round(dose.amount * 10000) / 10000;
        }
      } catch {
        // fallback below
      }
    }
    if (fallbackRequired > 0) return fallbackRequired;
    const ratio = Number(row?.ratio);
    if (Number.isFinite(ratio) && ratio > 0 && totalRawWeightG > 0) {
      return Math.round(totalRawWeightG * (ratio / 100) * 10000) / 10000;
    }
    return 0;
  }

  private round3(n: number): number {
    return Math.round(n * 1000) / 1000;
  }
}
