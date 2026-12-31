import { Injectable, NotFoundException, Optional } from '@nestjs/common';
import { PrismaService } from '../../infrastructure/prisma.service';
import { AllergenVocabularyService } from '../health/allergen-vocabulary.service';
import { IngredientReadinessService } from '../nutrition-calculation/ingredient-readiness.service';
import { SupplementDosageService } from '../supplement-shop/supplement-dosage.service';
import {
  evaluateSupplementIssues,
  resolveSupplementDisplayUnit,
  type SupplementIssueConcentration,
  type SupplementIssueEquivalenceGroup,
  type SupplementIssuePhysicalForm,
} from '../supplement-shop/supplement-catalog-issues';
import { FeedAdditiveCatalogService } from '../../domain/ingredient/feed-additive-catalog.service';
import { FeedMaterialCatalogService } from '../../domain/ingredient/feed-material-catalog.service';
import {
  getNutritionProfileFieldValue,
} from '../../domain/ingredient/nutrition-field-catalog';
import {
  areNutritionProfilesSemanticallyEqual,
  normalizeNutritionProfile,
} from '../../domain/ingredient/nutrition-profile.utils';
import { requiresIngredientSafetyStock } from './ingredient.service';
import { findPackagingReferences } from './packaging-config-references';

export type HealthAuditSeverity = 'ERROR' | 'WARN' | 'INFO';
export type HealthAuditDomain =
  | 'COMMON'
  | 'NUTRITION'
  | 'FOOD'
  | 'SUPPLEMENT'
  | 'PACKAGING';

export interface HealthAuditIssue {
  code: string;
  severity: HealthAuditSeverity;
  domain: HealthAuditDomain;
  message: string;
  field?: string;
}

export interface HealthAuditItem {
  ingredientId: string;
  name: string;
  type: string;
  brand: string | null;
  productModel: string | null;
  severity: 'OK' | 'WARN' | 'ERROR';
  activeFlags: {
    procurementEnabled: boolean;
    diyEnabled: boolean;
    supplementRetailEnabled: boolean;
    inventoryTracked: boolean;
  };
  readinessLevel: string | null;
  issues: HealthAuditIssue[];
}

export interface HealthAuditFilters {
  type?: string;
  severity?: string;
  issueCode?: string;
  onlyActive?: boolean;
  keyword?: string;
  page?: number;
  pageSize?: number;
}

export interface HealthAuditSummary {
  total: number;
  errorCount: number;
  warnCount: number;
  okCount: number;
  byDomain: Record<HealthAuditDomain, number>;
  topIssueCodes: Array<{ code: string; count: number }>;
}

const VALID_BASE_UNITS = new Set(['G', 'ML', 'PCS']);

function hasPurchaseLinkUrl(purchaseLink: unknown): boolean {
  if (typeof purchaseLink === 'string') {
    return purchaseLink.trim().length > 0;
  }
  if (!purchaseLink || typeof purchaseLink !== 'object') {
    return false;
  }
  const obj = purchaseLink as Record<string, unknown>;
  for (const key of ['url', 'link', 'taobao', 'jd', 'pdd', 'tmall', 'href']) {
    const val = obj[key];
    if (typeof val === 'string' && val.trim().length > 0) {
      return true;
    }
  }
  return Object.values(obj).some(
    (val) => typeof val === 'string' && /^https?:\/\//i.test(val.trim()),
  );
}

export interface HealthAuditPreloaded {
  ingredient?: any;
  globalConfig?: any;
  enabledAllergens?: any[];
  sameNameCount?: number;
}

@Injectable()
export class IngredientHealthAuditService {
  constructor(
    private readonly prisma: PrismaService,
    @Optional()
    private readonly allergenVocabularyService?: AllergenVocabularyService,
    @Optional()
    private readonly readinessService?: IngredientReadinessService,
    @Optional()
    private readonly supplementDosageService?: SupplementDosageService,
    @Optional()
    private readonly feedAdditiveCatalog?: FeedAdditiveCatalogService,
    @Optional()
    private readonly feedMaterialCatalog?: FeedMaterialCatalogService,
  ) {}

  async auditSingle(
    ingredientId: string,
    preloaded?: HealthAuditPreloaded,
  ): Promise<HealthAuditItem> {
    const context = await this.loadContext(ingredientId, preloaded);
    const ingredient = context.ingredients[0];
    if (!ingredient) {
      throw new NotFoundException(`Ingredient not found: ${ingredientId}`);
    }
    return this.evaluateOne(ingredient, context);
  }

  async auditAll(filters: HealthAuditFilters = {}): Promise<{
    summary: HealthAuditSummary;
    items: HealthAuditItem[];
    total: number;
    page: number;
    pageSize: number;
  }> {
    const page = Math.max(1, Number(filters.page) || 1);
    const pageSize = Math.min(200, Math.max(1, Number(filters.pageSize) || 50));
    const context = await this.loadContext();
    let allItems = context.ingredients.map((ing) =>
      this.evaluateOne(ing, context),
    );

    if (filters.type) {
      const targetType = String(filters.type).trim().toUpperCase();
      allItems = allItems.filter((item) => item.type === targetType);
    }
    if (filters.onlyActive) {
      allItems = allItems.filter(
        (item) =>
          item.activeFlags.procurementEnabled ||
          item.activeFlags.diyEnabled ||
          item.activeFlags.supplementRetailEnabled,
      );
    }
    if (filters.keyword?.trim()) {
      const kw = filters.keyword.trim().toLowerCase();
      allItems = allItems.filter(
        (item) =>
          item.name.toLowerCase().includes(kw) ||
          (item.brand ?? '').toLowerCase().includes(kw) ||
          (item.productModel ?? '').toLowerCase().includes(kw),
      );
    }

    const summary = this.buildSummary(allItems);

    let filtered = allItems;
    if (filters.severity) {
      const sev = String(filters.severity).trim().toUpperCase();
      filtered = filtered.filter((item) => item.severity === sev);
    }
    if (filters.issueCode?.trim()) {
      const code = filters.issueCode.trim().toUpperCase();
      filtered = filtered.filter((item) =>
        item.issues.some((issue) => issue.code === code),
      );
    }

    filtered.sort((a, b) => {
      const rank = (s: HealthAuditItem['severity']) =>
        s === 'ERROR' ? 0 : s === 'WARN' ? 1 : 2;
      const diff = rank(a.severity) - rank(b.severity);
      if (diff !== 0) return diff;
      if (b.issues.length !== a.issues.length) {
        return b.issues.length - a.issues.length;
      }
      return a.name.localeCompare(b.name, 'zh-Hans-CN');
    });

    const total = filtered.length;
    const offset = (page - 1) * pageSize;
    const items = filtered.slice(offset, offset + pageSize);

    return { summary, items, total, page, pageSize };
  }

  private async loadContext(
    singleIngredientId?: string,
    preloaded?: HealthAuditPreloaded,
  ) {
    const where = singleIngredientId ? { id: singleIngredientId } : undefined;
    const ingredientsPromise = preloaded?.ingredient
      ? Promise.resolve([preloaded.ingredient])
      : this.prisma.ingredient.findMany({
          where,
          select: {
            id: true,
            name: true,
            type: true,
            brand: true,
            productModel: true,
            baseUnit: true,
            unitDisplayLabel: true,
            purchaseUnit: true,
            purchaseToBaseRatio: true,
            currentPricePerPurchaseUnit: true,
            procurementEnabled: true,
            diyEnabled: true,
            supplementRetailEnabled: true,
            inventoryTracked: true,
            weightG: true,
            maxCapacityG: true,
            safetyStock: true,
            physicalForm: true,
            isOilBased: true,
            shelfLifeMonths: true,
            storageCondition: true,
            openedShelfLifeDays: true,
            properties: true,
            nutritionProfile: true,
            equivalenceGroupId: true,
            equivalenceGroup: {
              select: {
                id: true,
                name: true,
                status: true,
                isActive: true,
                nutrientKey: true,
                nutrientLabel: true,
                nutrientUnit: true,
                _count: { select: { ingredients: true } },
              },
            },
            procurementSkus: {
              select: { id: true, isActive: true },
            },
            recommendedProducts: {
              select: { id: true, isActive: true, imageUrl: true, purchaseLink: true },
            },
            allergenTags: {
              select: {
                allergenTagId: true,
                allergenTag: { select: { code: true, name: true } },
              },
            },
            nutritionFoodMappings: {
              select: {
                id: true,
                isPrimary: true,
                nutritionFood: {
                  select: {
                    id: true,
                    status: true,
                    preparationState: true,
                    nutritionData: true,
                    defaultSupplementTargets: true,
                  },
                },
              },
            },
          },
          orderBy: [{ name: 'asc' }, { id: 'asc' }],
        });

    const globalConfigPromise =
      preloaded && 'globalConfig' in preloaded
        ? Promise.resolve(preloaded.globalConfig ?? null)
        : typeof this.prisma.globalConfig?.findFirst === 'function'
          ? this.prisma.globalConfig.findFirst({
              select: {
                defaultProductLabelId: true,
                defaultIcePackId: true,
                packagingDeductionConfig: true,
              },
            })
          : Promise.resolve(null);

    const packagingRulesPromise =
      singleIngredientId && preloaded?.ingredient?.supplementPackagingRules
        ? Promise.resolve(preloaded.ingredient.supplementPackagingRules)
        : typeof this.prisma.supplementPackagingRule?.findMany === 'function'
          ? this.prisma.supplementPackagingRule.findMany({
              ...(singleIngredientId
                ? { where: { ingredientId: singleIngredientId } }
                : {}),
              select: {
                id: true,
                role: true,
                ingredientId: true,
                physicalForm: true,
                unitPattern: true,
                enabled: true,
              },
            })
          : Promise.resolve([]);

    const enabledAllergensPromise =
      preloaded?.enabledAllergens
        ? Promise.resolve(preloaded.enabledAllergens)
        : this.allergenVocabularyService
          ? this.allergenVocabularyService.listEnabledTags().catch(() => [])
          : Promise.resolve([]);

    const evidencePromise =
      singleIngredientId &&
      preloaded?.ingredient &&
      preloaded.ingredient.type !== 'SUPPLEMENT'
        ? Promise.resolve([])
        : typeof this.prisma.supplementLabelEvidence?.findMany === 'function'
          ? this.prisma.supplementLabelEvidence.findMany({
              where: singleIngredientId
                ? { ingredientId: singleIngredientId }
                : { ingredientId: { not: null } },
              select: {
                ingredientId: true,
                frontImageUrl: true,
                labelImageUrl: true,
              },
              orderBy: { createdAt: 'desc' },
            })
          : Promise.resolve([]);

    const readinessPromise = !singleIngredientId
      ? this.readinessService
        ? this.readinessService.listIngredientReadiness().catch(() => null)
        : Promise.resolve(null)
      : Promise.resolve(null);

    const [
      ingredients,
      globalConfig,
      packagingRules,
      enabledAllergens,
      evidenceRows,
      readinessResult,
    ] = await Promise.all([
      ingredientsPromise,
      globalConfigPromise,
      packagingRulesPromise,
      enabledAllergensPromise,
      evidencePromise,
      readinessPromise,
    ]);

    const nameCountMap = new Map<string, number>();
    const groupProcurementCountMap = new Map<string, number>();
    const readinessMap = new Map<string, any>();
    for (const item of readinessResult?.items ?? []) {
      readinessMap.set(item.ingredientId, item);
    }

    if (!singleIngredientId) {
      for (const ing of ingredients) {
        const key = `${ing.type}::${ing.name.trim().toLowerCase()}`;
        nameCountMap.set(key, (nameCountMap.get(key) ?? 0) + 1);
        if (ing.equivalenceGroupId && ing.procurementEnabled) {
          groupProcurementCountMap.set(
            ing.equivalenceGroupId,
            (groupProcurementCountMap.get(ing.equivalenceGroupId) ?? 0) + 1,
          );
        }
      }
    } else if (ingredients[0]) {
      const target = ingredients[0];
      const normalizedKey = `${target.type}::${target.name.trim().toLowerCase()}`;
      if (preloaded?.sameNameCount !== undefined) {
        nameCountMap.set(normalizedKey, preloaded.sameNameCount || 1);
      } else {
        const sameTypeNameCount = await this.prisma.ingredient.count({
          where: {
            type: target.type,
            name: { equals: target.name.trim(), mode: 'insensitive' },
          },
        });
        nameCountMap.set(normalizedKey, sameTypeNameCount || 1);
      }
      if (target.equivalenceGroupId) {
        const groupCount = await this.prisma.ingredient.count({
          where: {
            equivalenceGroupId: target.equivalenceGroupId,
            procurementEnabled: true,
          },
        });
        groupProcurementCountMap.set(target.equivalenceGroupId, groupCount);
      }
      if (target.type === 'FOOD' && this.readinessService) {
        const singleReadiness =
          typeof this.readinessService.evaluateSingleIngredientReadiness ===
          'function'
            ? await this.readinessService
                .evaluateSingleIngredientReadiness(target)
                .catch(() => null)
            : null;
        if (singleReadiness) {
          readinessMap.set(target.id, singleReadiness);
        }
      }
    }

    const evidenceByIngredient = new Map<
      string,
      { hasFront: boolean; hasLabel: boolean }
    >();
    for (const row of evidenceRows) {
      if (!row.ingredientId) continue;
      const cur = evidenceByIngredient.get(row.ingredientId) ?? {
        hasFront: false,
        hasLabel: false,
      };
      if (row.frontImageUrl) cur.hasFront = true;
      if (row.labelImageUrl) cur.hasLabel = true;
      evidenceByIngredient.set(row.ingredientId, cur);
    }

    const rulesByIngredient = new Map<string, any[]>();
    for (const rule of packagingRules) {
      const list = rulesByIngredient.get(rule.ingredientId) ?? [];
      list.push(rule);
      rulesByIngredient.set(rule.ingredientId, list);
    }

    // 预先计算每条原料的过敏原名称匹配建议（复用 AllergenVocabularyService 的 NFKC 归一化规则）
    const suggestedAllergensByIngredient = new Map<
      string,
      Array<{ id: string; code: string; name: string; matchedTerm: string }>
    >();
    if (this.allergenVocabularyService && enabledAllergens.length > 0) {
      await Promise.all(
        ingredients
          .filter((ing: any) => ing.type === 'FOOD')
          .map(async (ing: any) => {
            const hits = await this.allergenVocabularyService!
              .suggestAllergensForName(ing.name, enabledAllergens)
              .catch(() => []);
            suggestedAllergensByIngredient.set(ing.id, hits);
          }),
      );
    }

    return {
      ingredients,
      globalConfig,
      rulesByIngredient,
      enabledAllergens,
      suggestedAllergensByIngredient,
      nameCountMap,
      groupProcurementCountMap,
      evidenceByIngredient,
      readinessMap,
    };
  }

  private evaluateOne(
    ing: any,
    ctx: Awaited<ReturnType<IngredientHealthAuditService['loadContext']>>,
  ): HealthAuditItem {
    const issues: HealthAuditIssue[] = [];
    const properties = (ing.properties ?? {}) as Record<string, any>;
    const price = Number(ing.currentPricePerPurchaseUnit ?? 0);
    const ratio = Number(ing.purchaseToBaseRatio ?? 0);
    const sameNameCount =
      ctx.nameCountMap.get(`${ing.type}::${ing.name.trim().toLowerCase()}`) ?? 1;

    // 1. 通用维度
    if (!VALID_BASE_UNITS.has(String(ing.baseUnit)) || !(ratio > 0)) {
      issues.push({
        code: 'UNIT_INVALID',
        severity: 'ERROR',
        domain: 'COMMON',
        field: 'baseUnit',
        message: '计量单位非法或采购换算倍数必须大于 0',
      });
    }

    if (
      requiresIngredientSafetyStock({
        type: ing.type,
        procurementEnabled: ing.procurementEnabled,
        supplementRetailEnabled: ing.supplementRetailEnabled,
        inventoryTracked: ing.inventoryTracked,
      }) &&
      (ing.safetyStock === null || ing.safetyStock === undefined)
    ) {
      issues.push({
        code: 'SAFETY_STOCK_MISSING',
        severity: 'ERROR',
        domain: 'COMMON',
        field: 'safetyStock',
        message: '已启用采购或商城上架且需要入库，必须填写安全库存（可填 0）',
      });
    }

    if (sameNameCount > 1) {
      issues.push({
        code: 'DUPLICATE_NAME',
        severity: 'WARN',
        domain: 'COMMON',
        field: 'name',
        message: `同类型下存在 ${sameNameCount} 条同名原料「${ing.name}」，请核对是否重复建档`,
      });
    }

    if (ing.type === 'FOOD' || ing.type === 'SUPPLEMENT') {
      const labelNames: string[] = [];
      if (Array.isArray(properties.label_names)) {
        for (const item of properties.label_names) {
          const clean = String(item ?? '').trim();
          if (clean) labelNames.push(clean);
        }
      }
      const legacyCatalogName = String(
        properties.catalog_name ||
          properties.feed_catalog_name ||
          properties.standard_name ||
          '',
      ).trim();
      if (legacyCatalogName && !labelNames.includes(legacyCatalogName)) {
        labelNames.push(legacyCatalogName);
      }
      if (labelNames.length > 0) {
        const missed = labelNames.filter((name) => {
          const hitAdditive =
            this.feedAdditiveCatalog?.lookup(name, 1)?.[0]?.exact ?? false;
          const hitMaterial =
            this.feedMaterialCatalog?.lookup(name, 1)?.[0]?.exact ?? false;
          return !hitAdditive && !hitMaterial;
        });
        if (missed.length > 0) {
          issues.push({
            code: 'COMPLIANCE_NAME_NOT_IN_CATALOG',
            severity: 'WARN',
            domain: 'COMMON',
            field: Array.isArray(properties.label_names)
              ? 'properties.label_names'
              : 'properties.catalog_name',
            message: `合规目录名「${missed.join('、')}」未精确命中饲料原料或饲料添加剂目录`,
          });
        }
      }
    }

    // 2. 营养维度（FOOD / SUPPLEMENT）
    let readinessLevel: string | null = null;
    if (ing.type === 'FOOD' || ing.type === 'SUPPLEMENT') {
      const mappings: any[] = ing.nutritionFoodMappings ?? [];
      const primaryMapping = mappings.find((m) => m.isPrimary);
      const readiness = ctx.readinessMap.get(ing.id);
      readinessLevel = readiness?.readinessLevel ?? null;

      if (!primaryMapping) {
        issues.push({
          code: 'PRIMARY_NUTRITION_MISSING',
          severity: 'ERROR',
          domain: 'NUTRITION',
          field: 'nutritionFoodMappings',
          message: '缺少主营养档案映射（isPrimary）',
        });
      } else {
        const primaryFood = primaryMapping.nutritionFood;
        if (primaryFood?.status === 'PENDING') {
          issues.push({
            code: 'PRIMARY_NUTRITION_PENDING',
            severity: 'WARN',
            domain: 'NUTRITION',
            field: 'nutritionFoodMappings',
            message: '主营养档案仍为待验证（PENDING）状态',
          });
        }
        if (primaryFood?.status === 'DEPRECATED') {
          issues.push({
            code: 'PRIMARY_NUTRITION_DEPRECATED',
            severity: 'ERROR',
            domain: 'NUTRITION',
            field: 'nutritionFoodMappings',
            message: '主营养档案已被废弃（DEPRECATED）',
          });
        }

        if (
          !areNutritionProfilesSemanticallyEqual(
            ing.nutritionProfile,
            primaryFood?.nutritionData,
          )
        ) {
          issues.push({
            code: 'NUTRITION_SYNC_DRIFT',
            severity: 'ERROR',
            domain: 'NUTRITION',
            field: 'nutritionProfile',
            message: '原料本体 nutritionProfile 与主 NutritionFood 数值不一致',
          });
        }

        if (
          ing.type === 'SUPPLEMENT' &&
          !primaryFood?.defaultSupplementTargets
        ) {
          issues.push({
            code: 'SUPPLEMENT_DEFAULT_TARGETS_MISSING',
            severity: 'INFO',
            domain: 'NUTRITION',
            message: '主营养档案未设置补剂默认目标营养素（defaultSupplementTargets）',
          });
        }
      }

      if (ing.type === 'FOOD') {
        const normalizedProfile = normalizeNutritionProfile(ing.nutritionProfile);
        if (normalizedProfile) {
          const protein = Number(
            getNutritionProfileFieldValue(normalizedProfile, 'macros.crudeProtein') ??
              NaN,
          );
          const fat = Number(
            getNutritionProfileFieldValue(normalizedProfile, 'macros.crudeFat') ?? NaN,
          );
          const rawCarbs = getNutritionProfileFieldValue(
            normalizedProfile,
            'macros.carbohydrate',
          );
          const carbs = rawCarbs === undefined ? 0 : Number(rawCarbs);
          const energy = Number(
            getNutritionProfileFieldValue(
              normalizedProfile,
              'macros.energyKcal',
            ) ?? NaN,
          );
          if (
            Number.isFinite(protein) &&
            Number.isFinite(fat) &&
            Number.isFinite(carbs) &&
            Number.isFinite(energy) &&
            energy > 0
          ) {
            const expected = protein * 4 + fat * 9 + carbs * 4;
            const deviation = Math.abs(energy - expected) / Math.max(expected, 1);
            if (deviation > 0.25 && expected > 20) {
              issues.push({
                code: 'ENERGY_ATWATER_DEVIATION',
                severity: 'WARN',
                domain: 'NUTRITION',
                message: `能量标称 ${energy.toFixed(1)} kcal 与 4/9/4 反算 ${expected.toFixed(1)} kcal 偏差超过 25%`,
              });
            }
          }
        }

        if (readiness && readiness.readinessLevel === 'NOT_READY') {
          issues.push({
            code: 'FEDIAF_NOT_READY',
            severity: 'WARN',
            domain: 'NUTRITION',
            message: 'FEDIAF 2025 关键营养素覆盖不足（NOT_READY）',
          });
        }

        const states = new Set(
          mappings
            .map((m) => String(m.nutritionFood?.preparationState ?? '').toUpperCase())
            .filter(Boolean),
        );
        if (states.size === 1 && (states.has('RAW') || states.has('COOKED'))) {
          issues.push({
            code: 'PREP_STATE_PAIR_INCOMPLETE',
            severity: 'INFO',
            domain: 'NUTRITION',
            message: `当前仅映射了「${Array.from(states)[0]}」状态营养档案，生熟档案未配齐`,
          });
        }
      }
    }

    // 3. 食材专属维度
    if (ing.type === 'FOOD') {
      const activeSkuCount = (ing.procurementSkus ?? []).filter(
        (sku: any) => sku.isActive,
      ).length;
      if (ing.procurementEnabled && activeSkuCount === 0) {
        issues.push({
          code: 'FOOD_SKU_MISSING',
          severity: 'WARN',
          domain: 'FOOD',
          field: 'procurementSkus',
          message: '食材已启用采购但尚未关联启用中的采购 SKU',
        });
      }
      if (ing.procurementEnabled && !(price > 0)) {
        issues.push({
          code: 'FOOD_ZERO_COST',
          severity: 'ERROR',
          domain: 'FOOD',
          field: 'currentPricePerPurchaseUnit',
          message: '已启用采购的食材成本价为 0，会影响食谱计价',
        });
      }
      if (ctx.enabledAllergens.length > 0) {
        const linkedIds = new Set(
          (ing.allergenTags ?? []).map((t: any) => t.allergenTagId),
        );
        const suggestedHits = ctx.suggestedAllergensByIngredient.get(ing.id) ?? [];
        const missingHits = suggestedHits.filter((tag) => !linkedIds.has(tag.id));
        if (missingHits.length > 0) {
          issues.push({
            code: 'ALLERGEN_SUSPECTED_MISSING',
            severity: 'WARN',
            domain: 'FOOD',
            field: 'allergenTags',
            message: `名称疑似命中过敏原「${missingHits.map((t) => t.name).join('、')}」，但尚未显式标注`,
          });
        }
      }
    }

    // 4. 补剂专属维度
    if (ing.type === 'SUPPLEMENT') {
      const { displayUnit, propertiesDisplayUnit } = resolveSupplementDisplayUnit({
        unitDisplayLabel: ing.unitDisplayLabel,
        purchaseUnit: ing.purchaseUnit,
        baseUnit: ing.baseUnit,
        properties,
      });
      const group = ing.equivalenceGroup;
      const eqInfo: SupplementIssueEquivalenceGroup | null = group
        ? {
            name: group.name,
            status: group.status,
            isActive: group.isActive,
            memberCount: group._count?.ingredients ?? 1,
            nutrientLabel: group.nutrientLabel,
            nutrientUnit: group.nutrientUnit,
          }
        : null;
      let concentration: SupplementIssueConcentration | null = null;
      if (group && this.supplementDosageService) {
        const resolved = this.supplementDosageService.resolveConcentration(
          {
            baseUnit: ing.baseUnit,
            unitDisplayLabel: ing.unitDisplayLabel,
            properties,
            nutritionProfile: ing.nutritionProfile,
          },
          {
            fieldPath: group.nutrientKey,
            label: group.nutrientLabel,
            unit: group.nutrientUnit,
            targetValuePerKg: 1,
          },
        );
        concentration =
          resolved.status === 'OK'
            ? { status: 'OK' }
            : resolved.status === 'UNIT_MISMATCH'
              ? { status: 'UNIT_MISMATCH', actualUnit: resolved.actualUnit }
              : { status: 'MISSING' };
      }

      const catalogIssues = evaluateSupplementIssues({
        price,
        purchaseToBaseRatio: ratio,
        physicalForm: (ing.physicalForm as SupplementIssuePhysicalForm) || null,
        baseUnit: ing.baseUnit,
        unitDisplayLabel: ing.unitDisplayLabel,
        displayUnit,
        propertiesDisplayUnit,
        shelfLifeMonths: ing.shelfLifeMonths,
        storageCondition: ing.storageCondition,
        sameNameCount,
        equivalenceGroup: eqInfo,
        concentration,
      });

      const retailRelevant =
        ing.supplementRetailEnabled || ing.procurementEnabled;
      for (const issue of catalogIssues) {
        // 避免与通用维度重复报 DUPLICATE_NAME
        if (issue.code === 'DUPLICATE_NAME') continue;
        // 非商城在售且未启用采购的补剂，ERROR 与 WARN 均降级为 INFO，避免倒挂与误扰
        const severity: HealthAuditSeverity = !retailRelevant
          ? 'INFO'
          : issue.level === 'ERROR'
            ? ing.supplementRetailEnabled
              ? 'ERROR'
              : 'WARN'
            : 'WARN';
        issues.push({
          code: `SUPPLEMENT_${issue.code}`,
          severity,
          domain: 'SUPPLEMENT',
          message: issue.message,
        });
      }

      if (
        ing.supplementRetailEnabled &&
        (!ing.storageCondition || !String(ing.storageCondition).trim())
      ) {
        issues.push({
          code: 'SUPPLEMENT_STORAGE_MISSING',
          severity: 'ERROR',
          domain: 'SUPPLEMENT',
          field: 'storageCondition',
          message: '商城在售补剂未填写储存条件',
        });
      }

      if (
        ing.equivalenceGroupId &&
        (ctx.groupProcurementCountMap.get(ing.equivalenceGroupId) ?? 0) > 2
      ) {
        issues.push({
          code: 'SUPPLEMENT_EQUIV_PROCUREMENT_OVER_LIMIT',
          severity: 'ERROR',
          domain: 'SUPPLEMENT',
          message: `所在等价组同时启用生产的补剂超过 2 个`,
        });
      }

      const evidence = ctx.evidenceByIngredient.get(ing.id);
      if (
        (ing.supplementRetailEnabled || ing.procurementEnabled) &&
        (!evidence?.hasFront || !evidence?.hasLabel)
      ) {
        issues.push({
          code: 'SUPPLEMENT_EVIDENCE_IMAGE_MISSING',
          severity: 'WARN',
          domain: 'SUPPLEMENT',
          message: '缺少正面图或营养标签证据图',
        });
      }

      if (ing.diyEnabled) {
        const hasUrl =
          hasPurchaseLinkUrl(properties.purchase_link) ||
          (ing.recommendedProducts ?? []).some(
            (p: any) => p.isActive && hasPurchaseLinkUrl(p.purchaseLink),
          );
        const hasImage = Boolean(
          properties.image_url ||
            (ing.recommendedProducts ?? []).some(
              (p: any) => p.isActive && p.imageUrl,
            ),
        );
        if (!hasUrl || !hasImage) {
          issues.push({
            code: 'SUPPLEMENT_DIY_ASSET_INCOMPLETE',
            severity: 'WARN',
            domain: 'SUPPLEMENT',
            message: '已开启 DIY 推荐，但缺少购买链接或商品主图',
          });
        }

        const purchaseLinkObj =
          properties.purchase_link &&
          typeof properties.purchase_link === 'object'
            ? (properties.purchase_link as Record<string, unknown>)
            : null;
        if (purchaseLinkObj) {
          const plPlatform = String(purchaseLinkObj.platform || '')
            .trim()
            .toUpperCase();
          const healthStatus = String(purchaseLinkObj.healthStatus || '')
            .trim()
            .toUpperCase();
          const healthMessage =
            typeof purchaseLinkObj.healthMessage === 'string' &&
            purchaseLinkObj.healthMessage.trim()
              ? purchaseLinkObj.healthMessage.trim()
              : '';

          if (plPlatform === 'JD') {
            if (healthStatus === 'OFF_SHELF') {
              issues.push({
                code: 'SUPPLEMENT_DIY_LINK_OFF_SHELF',
                severity: 'WARN',
                domain: 'SUPPLEMENT',
                field: 'properties.purchase_link',
                message: healthMessage
                  ? `DIY 推荐京东商品已下架或退出推广：${healthMessage}`
                  : 'DIY 推荐京东商品已下架或退出推广，请更换在售商品链接',
              });
            } else if (healthStatus === 'LEGACY_JKL') {
              issues.push({
                code: 'SUPPLEMENT_DIY_LINK_LEGACY_JKL',
                severity: 'INFO',
                domain: 'SUPPLEMENT',
                field: 'properties.purchase_link',
                message:
                  '当前为旧版京口令（约30天会失效），建议在后台转为长期京东推广链接',
              });
            }
          } else if (
            plPlatform === 'TAOBAO' &&
            (healthStatus === 'EXPIRING_SOON' || healthStatus === 'EXPIRED')
          ) {
            issues.push({
              code: 'SUPPLEMENT_DIY_TAOBAO_EXPIRING',
              severity: 'WARN',
              domain: 'SUPPLEMENT',
              field: 'properties.purchase_link',
              message:
                healthMessage ||
                'DIY 推荐淘宝口令即将到期或已失效，请在淘宝联盟刷新淘口令',
            });
          } else if (plPlatform === 'IHERB' && healthStatus === 'OFF_SHELF') {
            issues.push({
              code: 'SUPPLEMENT_DIY_IHERB_OFF_SHELF',
              severity: 'WARN',
              domain: 'SUPPLEMENT',
              field: 'properties.purchase_link',
              message:
                healthMessage ||
                'DIY 推荐 iHerb 商品页返回不存在/已下架，请核实链接',
            });
          }
        }
      }
    }

    // 5. 包材专属维度
    if (ing.type === 'PACKAGING') {
      const isConsumable = properties.is_consumable === true;
      if (isConsumable && !(Number(ing.weightG ?? 0) > 0)) {
        issues.push({
          code: 'PACKAGING_WEIGHT_MISSING',
          severity: 'ERROR',
          domain: 'PACKAGING',
          field: 'weightG',
          message: '耗材包材缺少单件自重（weightG）',
        });
      }
      if (
        ing.name.includes('泡沫箱') &&
        !(Number(ing.maxCapacityG ?? 0) > 0)
      ) {
        issues.push({
          code: 'PACKAGING_CAPACITY_MISSING',
          severity: 'WARN',
          domain: 'PACKAGING',
          field: 'maxCapacityG',
          message: '泡沫箱建议填写最大承重（maxCapacityG）',
        });
      }
      if (ing.procurementEnabled && !(price > 0)) {
        issues.push({
          code: 'PACKAGING_ZERO_PRICE',
          severity: 'WARN',
          domain: 'PACKAGING',
          field: 'currentPricePerPurchaseUnit',
          message: '已启用采购的包材单价为 0',
        });
      }
      const refs = findPackagingReferences(
        ing.id,
        ctx.globalConfig,
        ctx.rulesByIngredient.get(ing.id) ?? [],
      );
      if (ing.procurementEnabled && refs.length === 0) {
        issues.push({
          code: 'PACKAGING_UNMOUNTED',
          severity: 'WARN',
          domain: 'PACKAGING',
          message: '已启用采购的包材尚未挂载到任何全局扣减槽位或补剂包材规则',
        });
      }
    }

    const severity: HealthAuditItem['severity'] = issues.some(
      (i) => i.severity === 'ERROR',
    )
      ? 'ERROR'
      : issues.some((i) => i.severity === 'WARN')
        ? 'WARN'
        : 'OK';

    return {
      ingredientId: ing.id,
      name: ing.name,
      type: ing.type,
      brand: ing.brand ?? null,
      productModel: ing.productModel ?? null,
      severity,
      activeFlags: {
        procurementEnabled: Boolean(ing.procurementEnabled),
        diyEnabled: Boolean(ing.diyEnabled),
        supplementRetailEnabled: Boolean(ing.supplementRetailEnabled),
        inventoryTracked: ing.inventoryTracked !== false,
      },
      readinessLevel,
      issues,
    };
  }

  private buildSummary(items: HealthAuditItem[]): HealthAuditSummary {
    const byDomain: Record<HealthAuditDomain, number> = {
      COMMON: 0,
      NUTRITION: 0,
      FOOD: 0,
      SUPPLEMENT: 0,
      PACKAGING: 0,
    };
    const issueCodeCounts = new Map<string, number>();

    let errorCount = 0;
    let warnCount = 0;
    let okCount = 0;

    for (const item of items) {
      if (item.severity === 'ERROR') errorCount += 1;
      else if (item.severity === 'WARN') warnCount += 1;
      else okCount += 1;

      for (const issue of item.issues) {
        byDomain[issue.domain] += 1;
        issueCodeCounts.set(
          issue.code,
          (issueCodeCounts.get(issue.code) ?? 0) + 1,
        );
      }
    }

    const topIssueCodes = Array.from(issueCodeCounts.entries())
      .map(([code, count]) => ({ code, count }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 15);

    return {
      total: items.length,
      errorCount,
      warnCount,
      okCount,
      byDomain,
      topIssueCodes,
    };
  }
}
