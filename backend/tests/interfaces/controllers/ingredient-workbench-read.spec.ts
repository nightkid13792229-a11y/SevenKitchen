jest.mock('uuid', () => ({ v4: () => 'mock-uuid' }));
import * as fs from 'fs';
import * as path from 'path';
import { GUARDS_METADATA } from '@nestjs/common/constants';
import { AdminController } from '../../../src/interfaces/controllers/admin.controller';
import { NutritionFoodController } from '../../../src/interfaces/controllers/nutrition-food.controller';
import { IngredientCatalogController } from '../../../src/interfaces/controllers/ingredient-catalog.controller';
import { IngredientWorkbenchReadController } from '../../../src/interfaces/controllers/ingredient-workbench-read.controller';
import { IngredientToolsController } from '../../../src/interfaces/controllers/ingredient-tools.controller';
import { AdminGuard, StaffGuard } from '../../../src/interfaces/guards/role.guard';
import { IngredientHealthAuditService } from '../../../src/application/ingredient/ingredient-health-audit.service';
import { IngredientFullProfileService } from '../../../src/application/ingredient/ingredient-full-profile.service';

describe('Stage 1 RBAC, route ordering, health-audit & full-profile', () => {
  it('app.module.ts 中 IngredientWorkbenchReadController 注册顺序严格在 AdminController 之前', () => {
    const appModuleSource = fs.readFileSync(
      path.join(__dirname, '../../../src/app.module.ts'),
      'utf8',
    );
    const controllersBlock = appModuleSource.match(
      /controllers:\s*\[([\s\S]*?)\],\s*providers:/,
    )?.[1];
    expect(controllersBlock).toBeDefined();
    const withoutComments = controllersBlock!
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/\/\/.*$/gm, '');
    const readIdx = withoutComments.search(/^\s*IngredientWorkbenchReadController\s*,/m);
    const adminIdx = withoutComments.search(/^\s*AdminController\s*,/m);
    expect(readIdx).toBeGreaterThan(-1);
    expect(adminIdx).toBeGreaterThan(-1);
    expect(readIdx).toBeLessThan(adminIdx);
  });

  it('AdminController 全部正式原料写接口都挂有 AdminGuard', () => {
    for (const method of [
      'createIngredient',
      'updateIngredient',
      'updateIngredientPrice',
      'deleteIngredient',
    ] as const) {
      const guards = Reflect.getMetadata(
        GUARDS_METADATA,
        AdminController.prototype[method],
      );
      expect(guards).toContain(AdminGuard);
    }
  });

  it('NutritionFoodController 类级别挂 StaffGuard，全部写接口挂 AdminGuard', () => {
    const classGuards = Reflect.getMetadata(
      GUARDS_METADATA,
      NutritionFoodController,
    );
    expect(classGuards).toContain(StaffGuard);

    for (const method of [
      'create',
      'update',
      'remove',
      'verify',
      'deprecate',
      'importFromUSDA',
      'createMapping',
      'updateMapping',
      'removeMapping',
    ] as const) {
      const guards = Reflect.getMetadata(
        GUARDS_METADATA,
        NutritionFoodController.prototype[method],
      );
      expect(guards).toContain(AdminGuard);
    }
  });

  it('IngredientCatalogController / IngredientToolsController / IngredientWorkbenchReadController 均挂 StaffGuard，allergens 写挂 AdminGuard', () => {
    expect(
      Reflect.getMetadata(GUARDS_METADATA, IngredientCatalogController),
    ).toContain(StaffGuard);
    expect(
      Reflect.getMetadata(GUARDS_METADATA, IngredientToolsController),
    ).toContain(StaffGuard);
    expect(
      Reflect.getMetadata(GUARDS_METADATA, IngredientWorkbenchReadController),
    ).toContain(StaffGuard);
    expect(
      Reflect.getMetadata(
        GUARDS_METADATA,
        IngredientWorkbenchReadController.prototype.setIngredientAllergens,
      ),
    ).toContain(AdminGuard);
  });

  it('health-audit 响应紧凑且不包含原始 nutritionData 大对象', async () => {
    const bigBlob = { macros: { protein_g: 23 }, hugePadding: 'x'.repeat(5000) };
    const prisma: any = {
      ingredient: {
        findMany: jest.fn().mockResolvedValue([
          {
            id: 'food-1',
            name: '鸡胸肉',
            type: 'FOOD',
            brand: null,
            productModel: null,
            baseUnit: 'G',
            unitDisplayLabel: 'g',
            purchaseUnit: 'g',
            purchaseToBaseRatio: 1,
            currentPricePerPurchaseUnit: 0,
            procurementEnabled: true,
            diyEnabled: false,
            supplementRetailEnabled: false,
            inventoryTracked: true,
            weightG: null,
            maxCapacityG: null,
            safetyStock: null,
            physicalForm: null,
            isOilBased: false,
            shelfLifeMonths: null,
            storageCondition: null,
            openedShelfLifeDays: null,
            properties: {},
            nutritionProfile: bigBlob,
            equivalenceGroupId: null,
            equivalenceGroup: null,
            procurementSkus: [],
            recommendedProducts: [],
            allergenTags: [],
            nutritionFoodMappings: [
              {
                id: 'm1',
                isPrimary: true,
                nutritionFood: {
                  id: 'nf-1',
                  status: 'PENDING',
                  preparationState: 'RAW',
                  nutritionData: bigBlob,
                  defaultSupplementTargets: null,
                },
              },
            ],
          },
        ]),
      },
      globalConfig: { findFirst: jest.fn().mockResolvedValue(null) },
      supplementPackagingRule: { findMany: jest.fn().mockResolvedValue([]) },
      supplementLabelEvidence: { findMany: jest.fn().mockResolvedValue([]) },
    };

    const auditSvc = new IngredientHealthAuditService(prisma);
    const res = await auditSvc.auditAll({ pageSize: 20 });

    expect(res.summary.total).toBe(1);
    expect(res.summary.errorCount).toBe(1);
    const serialized = JSON.stringify(res);
    expect(serialized).not.toContain('nutritionData');
    expect(serialized).not.toContain('hugePadding');
    expect(res.items[0].issues.map((i) => i.code)).toEqual(
      expect.arrayContaining([
        'SAFETY_STOCK_MISSING',
        'FOOD_SKU_MISSING',
        'FOOD_ZERO_COST',
        'PRIMARY_NUTRITION_PENDING',
      ]),
    );
  });

  it('full-profile 正确聚合 FOOD / SUPPLEMENT / PACKAGING 三类关联', async () => {
    const baseRow = {
      brand: null,
      productModel: null,
      purchaseChannel: null,
      notes: null,
      procurementStrategy: 'INVENTORY_STOCK',
      diyEnabled: false,
      procurementEnabled: true,
      supplementRetailEnabled: false,
      inventoryTracked: true,
      consumptionFactor: 1,
      calibrationCount: 0,
      netOrderingEnabled: false,
      lastCalibratedAt: null,
      baseUnit: 'PCS',
      unitDisplayLabel: '个',
      purchaseUnit: '个',
      purchaseToBaseRatio: 1,
      currentPricePerPurchaseUnit: 2,
      weightG: 10,
      maxCapacityG: null,
      safetyStock: 100,
      reorderPoint: null,
      targetStock: null,
      physicalForm: null,
      isOilBased: false,
      shelfLifeMonths: null,
      storageCondition: null,
      openedShelfLifeDays: null,
      equivalenceGroupId: null,
      equivalencePriority: 0,
      properties: { is_consumable: true },
      nutritionProfile: null,
      createdAt: new Date(),
      updatedAt: new Date(),
      tags: [],
      allergenTags: [],
      nutritionFoodMappings: [],
      procurementSkus: [],
      recommendedProducts: [],
      supplementPackagingRules: [],
      equivalenceGroup: null,
    };

    const prisma: any = {
      ingredient: {
        findUnique: jest
          .fn()
          .mockResolvedValue({ ...baseRow, id: 'pkg-1', name: '真空袋', type: 'PACKAGING' }),
        count: jest.fn().mockResolvedValue(1),
      },
      inventoryLedgerEntry: {
        aggregate: jest.fn().mockResolvedValue({ _sum: { deltaG: 50 } }),
        count: jest.fn().mockResolvedValue(2),
      },
      ingredientCreationAudit: { findFirst: jest.fn().mockResolvedValue(null) },
      recipeItem: { findMany: jest.fn().mockResolvedValue([]) },
      designRecipeItem: { findMany: jest.fn().mockResolvedValue([]) },
      supplementLabelEvidence: { findFirst: jest.fn().mockResolvedValue(null) },
      globalConfig: {
        findFirst: jest.fn().mockResolvedValue({
          defaultProductLabelId: null,
          defaultIcePackId: null,
          packagingDeductionConfig: { freshZipBagIngredientId: 'pkg-1' },
        }),
      },
    };
    const healthAuditSvc = {
      auditSingle: jest.fn().mockResolvedValue({
        ingredientId: 'pkg-1',
        severity: 'OK',
        issues: [],
      }),
    };
    const fullSvc = new IngredientFullProfileService(
      prisma,
      healthAuditSvc as any,
    );

    const res = await fullSvc.getFullProfile('pkg-1');
    expect(res.ingredient.type).toBe('PACKAGING');
    expect(res.nutritionProfiles.primarySyncStatus).toBe('NOT_APPLICABLE');
    expect(res.associations.packagingReferences).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ slot: 'freshZipBagIngredientId' }),
      ]),
    );
    expect(res.inventorySummary.currentOnHandG).toBe(50);
  });
});
