import {
  BadRequestException,
  NotFoundException,
  ValidationPipe,
} from '@nestjs/common';
import { DIYSheetStorageService } from '../../src/application/diy-sheet/diy-sheet-storage.service';
import { CreateDIYSheetDto } from '../../src/interfaces/dto/diy-sheets.dto';

describe('DIYSheetStorageService package plans', () => {
  const packagePlan = [
    { packageSpecG: 80, packageCount: 10 },
    { packageSpecG: 160, packageCount: 4 },
  ];
  const baseDto = {
    recipeId: 'recipe-1',
    recipeName: '牛肉南瓜鲜食',
    dogId: 'dog-1',
    cycleDays: 7,
    perMealG: 80,
    dailyIntakeG: 160,
    packagePlan,
    purchaseList: [],
    productionSteps: '分装后冷冻保存',
  } as any;

  function createPrismaMock(existingSheet: any = null, recipeExists = true) {
    const now = new Date('2026-06-13T00:00:00.000Z');
    return {
      recipe: {
        findFirst: jest
          .fn()
          .mockResolvedValue(recipeExists ? { recipeId: baseDto.recipeId } : null),
      },
      user: {
        findUnique: jest.fn().mockResolvedValue({
          dogs: [{ id: 'dog-1', name: '七七' }],
        }),
      },
      dIYSheet: {
        findFirst: jest.fn().mockResolvedValue(existingSheet),
        create: jest.fn().mockImplementation(async ({ data }) => ({
          id: 'sheet-1',
          ...data,
          createdAt: now,
          updatedAt: now,
        })),
        update: jest.fn().mockImplementation(async ({ data }) => ({
          id: 'sheet-1',
          userId: 'user-1',
          recipeId: baseDto.recipeId,
          dogId: baseDto.dogId,
          ...data,
          createdAt: now,
          updatedAt: now,
        })),
      },
    } as any;
  }

  it('食谱不存在时拒绝保存，不存出空制作单', async () => {
    const prisma = createPrismaMock(null, false);
    const service = new DIYSheetStorageService(prisma);

    await expect(
      service.create('user-1', { ...baseDto, recipeId: 'deleted-recipe' }),
    ).rejects.toThrow('食谱不存在或已下架');
    expect(prisma.dIYSheet.create).not.toHaveBeenCalled();
  });

  it('食谱存在时照常保存（校验不误伤正常流程）', async () => {
    const prisma = createPrismaMock();
    const service = new DIYSheetStorageService(prisma);

    await service.create('user-1', baseDto);

    expect(prisma.recipe.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { recipeId: baseDto.recipeId },
      }),
    );
    expect(prisma.dIYSheet.create).toHaveBeenCalled();
  });

  it('persists packagePlan when creating a DIY sheet and returns it to the client', async () => {
    const prisma = createPrismaMock();
    const service = new DIYSheetStorageService(prisma);

    const result = await service.create('user-1', baseDto);

    expect(prisma.dIYSheet.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        packagePlan,
      }),
    });
    expect(result.packagePlan).toEqual(packagePlan);
  });

  it('冻结后内容没变：复用旧单，不覆盖快照', async () => {
    const prisma = createPrismaMock({
      id: 'sheet-frozen',
      recipeName: baseDto.recipeName,
      dogName: '七七',
      cycleDays: baseDto.cycleDays,
      perMealG: baseDto.perMealG,
      dailyIntakeG: baseDto.dailyIntakeG,
      packagePlan: baseDto.packagePlan,
      purchaseList: baseDto.purchaseList,
      productionSteps: baseDto.productionSteps,
      snapshot: { version: 1 },
      snapshotAt: new Date('2026-10-19T00:00:00Z'),
      recipeVersion: 3,
      createdAt: new Date('2026-10-18T00:00:00Z'),
      updatedAt: new Date('2026-10-18T00:00:00Z'),
    });
    const service = new DIYSheetStorageService(prisma);

    const result = await service.create('user-1', baseDto);

    expect(result.id).toBe('sheet-frozen');
    expect(prisma.dIYSheet.update).not.toHaveBeenCalled();
    expect(prisma.dIYSheet.create).not.toHaveBeenCalled();
  });

  it('冻结后内容变化：新建一张，不覆盖旧单', async () => {
    const prisma = createPrismaMock({
      id: 'sheet-frozen',
      recipeName: baseDto.recipeName,
      dogName: '七七',
      cycleDays: 3,
      perMealG: baseDto.perMealG,
      dailyIntakeG: baseDto.dailyIntakeG,
      packagePlan: baseDto.packagePlan,
      purchaseList: baseDto.purchaseList,
      productionSteps: baseDto.productionSteps,
      snapshot: { version: 1 },
      snapshotAt: new Date('2026-10-19T00:00:00Z'),
      recipeVersion: 3,
      createdAt: new Date('2026-10-18T00:00:00Z'),
      updatedAt: new Date('2026-10-18T00:00:00Z'),
    });
    const service = new DIYSheetStorageService(prisma);

    await service.create('user-1', baseDto);

    expect(prisma.dIYSheet.create).toHaveBeenCalled();
    expect(prisma.dIYSheet.update).not.toHaveBeenCalled();
  });

  it('updates packagePlan on the idempotent user recipe dog record', async () => {
    const prisma = createPrismaMock({ id: 'sheet-1' });
    const service = new DIYSheetStorageService(prisma);

    const result = await service.create('user-1', baseDto);

    expect(prisma.dIYSheet.update).toHaveBeenCalledWith({
      where: { id: 'sheet-1' },
      data: expect.objectContaining({
        packagePlan,
      }),
    });
    expect(result.packagePlan).toEqual(packagePlan);
  });

  it('★ 不传 cycleDays 也能建单：落库 null（制作单不再有天数）', async () => {
    const prisma = createPrismaMock();
    const service = new DIYSheetStorageService(prisma);
    const { cycleDays: _omit, ...dto } = baseDto;

    const result = await service.create('user-1', dto as any);

    expect(prisma.dIYSheet.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ cycleDays: null }),
    });
    expect(result.cycleDays).toBeNull();
  });

  it('★ 冻结后两次都不传天数：仍视为同一张单（null/undefined 不能造成误判）', async () => {
    const prisma = createPrismaMock({
      id: 'sheet-frozen',
      recipeName: baseDto.recipeName,
      dogName: '七七',
      cycleDays: null,
      perMealG: baseDto.perMealG,
      dailyIntakeG: baseDto.dailyIntakeG,
      packagePlan: baseDto.packagePlan,
      purchaseList: baseDto.purchaseList,
      productionSteps: baseDto.productionSteps,
      snapshot: { version: 1 },
      snapshotAt: new Date('2026-10-19T00:00:00Z'),
      createdAt: new Date('2026-10-18T00:00:00Z'),
      updatedAt: new Date('2026-10-18T00:00:00Z'),
    });
    const service = new DIYSheetStorageService(prisma);
    const { cycleDays: _omit, ...dto } = baseDto;

    const result = await service.create('user-1', dto as any);

    expect(result.id).toBe('sheet-frozen');
    expect(prisma.dIYSheet.create).not.toHaveBeenCalled();
  });

  describe('updatePlan（补剂下单页快速改分装）', () => {
    function sheetRow(overrides: any = {}) {
      return {
        id: 'sheet-1',
        userId: 'user-1',
        recipeId: 'recipe-1',
        recipeName: '牛肉南瓜鲜食',
        dogId: 'dog-1',
        dogName: '七七',
        cycleDays: null,
        perMealG: 80,
        dailyIntakeG: 160,
        packagePlan: [{ packageSpecG: 100, packageCount: 10 }],
        // 客户端存的采购清单形状：netAmount + netAmountStr
        purchaseList: [
          { name: '牛肉', type: 'FOOD', netAmount: 600, netAmountStr: '600g' },
          { name: '钙粉', type: 'SUPPLEMENT', netAmount: 12.5, netAmountStr: '12.5g' },
        ],
        productionSteps: '冷冻',
        recipeVersion: 3,
        supplementSelections: [{ recipeItemId: 'r1', ingredientId: 'i1' }],
        snapshot: null,
        snapshotAt: null,
        createdAt: new Date('2026-10-18T00:00:00Z'),
        updatedAt: new Date('2026-10-18T00:00:00Z'),
        ...overrides,
      };
    }

    function prismaMock(sheet: any) {
      return {
        dIYSheet: {
          findFirst: jest.fn().mockResolvedValue(sheet),
          update: jest.fn().mockImplementation(async ({ data }: any) => ({
            ...sheet,
            ...data,
          })),
          create: jest.fn().mockImplementation(async ({ data }: any) => ({
            ...sheet,
            ...data,
            id: 'sheet-new',
            snapshot: null,
            snapshotAt: null,
          })),
        },
      } as any;
    }

    it('未冻结：就地更新包规，并按总重比例缩放采购清单', async () => {
      const sheet = sheetRow();
      const prisma = prismaMock(sheet);
      const service = new DIYSheetStorageService(prisma);

      // 100g×10 = 1000g → 200g×10 = 2000g，比例 2
      const result = await service.updatePlan('user-1', 'sheet-1', [
        { packageSpecG: 200, packageCount: 10 },
      ]);

      expect(result.id).toBe('sheet-1');
      const data = prisma.dIYSheet.update.mock.calls[0][0].data;
      expect(data.packagePlan).toEqual([{ packageSpecG: 200, packageCount: 10 }]);
      expect(data.purchaseList[0].netAmount).toBe(1200);
      expect(data.purchaseList[1].netAmount).toBe(25);
      // 补剂不按食材取整
      expect(data.purchaseList[1].netAmountStr).toBe('25.0g');
    });

    it('缩放采购清单时保留补剂与液体的原始展示单位（片/粒/ml/平勺）并正确缩放跨量级单位（mg/L）与千分位/约数', async () => {
      const sheet = sheetRow({
        purchaseList: [
          { name: '亚麻籽油', type: 'FOOD', netAmount: 15, netAmountStr: '15ml' },
          { name: '碘化钾', type: 'SUPPLEMENT', netAmount: 7, netAmountStr: '7片' },
          { name: '维生素E', type: 'SUPPLEMENT', netAmount: 2.5, netAmountStr: '2.5粒' },
          { name: '海藻粉', type: 'SUPPLEMENT', netAmount: 1.5, netAmountStr: '1.5平勺' },
          // 小程序存库跨量级场景：基数按 g（0.25g），展示已换算为 mg（250.0mg）
          { name: '维生素B1', type: 'SUPPLEMENT', netAmount: 0.25, displayUnit: 'mg', netAmountStr: '250.0mg' },
          // 小程序存库跨量级场景：基数按 ml（1200ml），展示已换算为 L（1.20L）
          { name: '饮用水', type: 'FOOD', netAmount: 1200, displayUnit: 'ml', netAmountStr: '1.20L' },
          // 千分位逗号与「约」前缀
          { name: '鸡胸肉', type: 'FOOD', netAmount: 1200, netAmountStr: '1,200g' },
          { name: '锌片', type: 'SUPPLEMENT', netAmount: 14, netAmountStr: '约14片' },
        ],
      });
      const prisma = prismaMock(sheet);
      const service = new DIYSheetStorageService(prisma);

      // 1000g → 2000g（2 倍）
      await service.updatePlan('user-1', 'sheet-1', [
        { packageSpecG: 200, packageCount: 10 },
      ]);

      const scaled = prisma.dIYSheet.update.mock.calls[0][0].data.purchaseList;
      expect(scaled[0].netAmountStr).toBe('30ml');
      expect(scaled[1].netAmountStr).toBe('14片');
      expect(scaled[2].netAmountStr).toBe('5粒');
      expect(scaled[3].netAmountStr).toBe('3.0平勺');
      expect(scaled[4].netAmount).toBe(0.5);
      expect(scaled[4].netAmountStr).toBe('500.0mg');
      expect(scaled[5].netAmountStr).toBe('2.40L');
      expect(scaled[6].netAmountStr).toBe('2400g');
      expect(scaled[7].netAmountStr).toBe('约28片');
    });

    it('微量补剂缩小不归零、从历史 0.0g 可恢复、多次来回改分装不漂移，且同步缩放无同名数字字段的 theoreticalAmountStr 与区间/分数文本', async () => {
      const sheet = sheetRow({
        purchaseList: [
          // 缩小到 0.4 倍：0.08 * 0.4 = 0.032g，不得显示 0.0g
          {
            name: '微量硒粉',
            type: 'SUPPLEMENT',
            netAmount: 0.08,
            displayUnit: 'g',
            netAmountStr: '0.1g',
            theoreticalAmountStr: '0.1g',
          },
          // 历史已被旧版抹成 '0.0g'，底层仍保留 0.032，再放大应能恢复而非永久锁死 0g
          {
            name: '历史微量补剂',
            type: 'SUPPLEMENT',
            netAmount: 0.032,
            displayUnit: 'g',
            netAmountStr: '0.0g',
          },
          // 粒/片来回缩放（1.25粒 → 0.5x → 2x）无累计漂移
          {
            name: '维生素E',
            type: 'SUPPLEMENT',
            netAmount: 1.25,
            displayUnit: '粒',
            netAmountStr: '1.25粒',
            theoreticalAmountStr: '1.25粒',
          },
          // 食材无 theoreticalAmount 数字字段，仅存 theoreticalAmountStr（小程序真实结构）
          {
            name: '鸡胸肉',
            type: 'FOOD',
            netAmount: 500,
            displayUnit: 'g',
            netAmountStr: '500g',
            theoreticalAmountStr: '500g',
          },
          // 区间与分数文本
          {
            name: '益生菌',
            type: 'SUPPLEMENT',
            netAmount: 1.5,
            displayUnit: '片',
            netAmountStr: '1-2片',
          },
          {
            name: '钙片',
            type: 'SUPPLEMENT',
            netAmount: 0.5,
            displayUnit: '片',
            netAmountStr: '1/2片',
          },
        ],
      });
      const prisma1 = prismaMock(sheet);
      const service1 = new DIYSheetStorageService(prisma1);

      // Step 1: 1000g → 400g（0.4 倍）
      await service1.updatePlan('user-1', 'sheet-1', [
        { packageSpecG: 100, packageCount: 4 },
      ]);
      const shrunk = prisma1.dIYSheet.update.mock.calls[0][0].data.purchaseList;
      expect(shrunk[0].netAmount).toBe(0.032);
      expect(shrunk[0].netAmountStr).toBe('0.032g');
      expect(shrunk[0].theoreticalAmountStr).toBe('0.032g');
      expect(shrunk[3].netAmountStr).toBe('200g');
      expect(shrunk[3].theoreticalAmountStr).toBe('200g');

      // Step 2: 400g → 4000g（10 倍），历史 '0.0g' 与微量补剂均正确恢复
      const sheetAfterShrink = sheetRow({
        packagePlan: [{ packageSpecG: 100, packageCount: 4 }],
        purchaseList: shrunk,
      });
      // 人为把第 2 项重置为旧版残留的 '0.0g' + netAmount 0.032，验证恢复能力
      sheetAfterShrink.purchaseList[1] = {
        name: '历史微量补剂',
        type: 'SUPPLEMENT',
        netAmount: 0.032,
        displayUnit: 'g',
        netAmountStr: '0.0g',
      };
      const prisma2 = prismaMock(sheetAfterShrink);
      const service2 = new DIYSheetStorageService(prisma2);
      await service2.updatePlan('user-1', 'sheet-1', [
        { packageSpecG: 200, packageCount: 20 },
      ]);
      const expanded = prisma2.dIYSheet.update.mock.calls[0][0].data.purchaseList;
      expect(expanded[0].netAmount).toBe(0.32);
      expect(expanded[0].netAmountStr).toBe('0.32g');
      expect(expanded[1].netAmount).toBe(0.32);
      expect(expanded[1].netAmountStr).toBe('0.32g');

      // 单独验证 1.25粒 来回切换（1000g → 500g → 1000g）零漂移，以及 1-2片 / 1/2片 翻倍
      const roundTripSheet = sheetRow({
        purchaseList: [
          {
            name: '维生素E',
            type: 'SUPPLEMENT',
            netAmount: 1.25,
            displayUnit: '粒',
            netAmountStr: '1.25粒',
            theoreticalAmountStr: '1.25粒',
          },
          {
            name: '益生菌',
            type: 'SUPPLEMENT',
            netAmount: 1.5,
            displayUnit: '片',
            netAmountStr: '1-2片',
          },
          {
            name: '钙片',
            type: 'SUPPLEMENT',
            netAmount: 0.5,
            displayUnit: '片',
            netAmountStr: '1/2片',
          },
        ],
      });
      const prismaHalf = prismaMock(roundTripSheet);
      const serviceHalf = new DIYSheetStorageService(prismaHalf);
      await serviceHalf.updatePlan('user-1', 'sheet-1', [
        { packageSpecG: 100, packageCount: 5 },
      ]);
      const halved = prismaHalf.dIYSheet.update.mock.calls[0][0].data.purchaseList;
      expect(halved[0].netAmount).toBe(0.625);
      expect(halved[0].netAmountStr).toBe('0.63粒');

      const prismaBack = prismaMock(
        sheetRow({
          packagePlan: [{ packageSpecG: 100, packageCount: 5 }],
          purchaseList: halved,
        }),
      );
      const serviceBack = new DIYSheetStorageService(prismaBack);
      await serviceBack.updatePlan('user-1', 'sheet-1', [
        { packageSpecG: 100, packageCount: 10 },
      ]);
      const restored = prismaBack.dIYSheet.update.mock.calls[0][0].data.purchaseList;
      expect(restored[0].netAmount).toBe(1.25);
      expect(restored[0].netAmountStr).toBe('1.25粒');
      expect(restored[0].theoreticalAmountStr).toBe('1.25粒');

      const prismaDouble = prismaMock(roundTripSheet);
      const serviceDouble = new DIYSheetStorageService(prismaDouble);
      await serviceDouble.updatePlan('user-1', 'sheet-1', [
        { packageSpecG: 200, packageCount: 10 },
      ]);
      const doubled = prismaDouble.dIYSheet.update.mock.calls[0][0].data.purchaseList;
      expect(doubled[1].netAmountStr).toBe('2-4片');
      expect(doubled[2].netAmountStr).toBe('1片');
    });

    it('CreateDIYSheetDto 在控制器 ValidationPipe(whitelist: true) 下完整保留小程序上传的 purchaseList 字段而不被洗成 {}', async () => {
      const pipe = new ValidationPipe({ transform: true, whitelist: true });
      const payload = {
        recipeId: '11111111-1111-4111-8111-111111111111',
        recipeName: '牛肉南瓜鲜食',
        dogId: '22222222-2222-4222-8222-222222222222',
        perMealG: 100,
        dailyIntakeG: 200,
        packagePlan: [{ packageSpecG: 100, packageCount: 10 }],
        purchaseList: [
          {
            name: '牛肉',
            type: 'FOOD',
            netAmount: 600,
            displayUnit: 'g',
            nutritionStateLabel: '生重',
            preparationMethod: '切丁',
            theoreticalAmountStr: '600g',
            netAmountStr: '600g',
          },
          {
            name: '维生素E',
            type: 'SUPPLEMENT',
            netAmount: 2.5,
            displayUnit: '粒',
            nutritionStateLabel: '',
            preparationMethod: null,
            theoreticalAmountStr: '2.5粒',
            netAmountStr: '2.5粒',
          },
        ],
      };

      const transformed = (await pipe.transform(payload, {
        type: 'body',
        metatype: CreateDIYSheetDto,
      })) as CreateDIYSheetDto;

      expect(transformed.purchaseList).toHaveLength(2);
      expect(transformed.purchaseList[0]).toMatchObject({
        name: '牛肉',
        type: 'FOOD',
        netAmount: 600,
        displayUnit: 'g',
        nutritionStateLabel: '生重',
        preparationMethod: '切丁',
        theoreticalAmountStr: '600g',
        netAmountStr: '600g',
      });
      expect(transformed.purchaseList[1]).toMatchObject({
        name: '维生素E',
        type: 'SUPPLEMENT',
        netAmount: 2.5,
        displayUnit: '粒',
        nutritionStateLabel: '',
        preparationMethod: null,
        theoreticalAmountStr: '2.5粒',
        netAmountStr: '2.5粒',
      });
    });

    it('已冻结：新建一张制作单，不覆盖旧快照', async () => {
      const sheet = sheetRow({ snapshot: { version: 1 }, snapshotAt: new Date() });
      const prisma = prismaMock(sheet);
      const service = new DIYSheetStorageService(prisma);

      const result = await service.updatePlan('user-1', 'sheet-1', [
        { packageSpecG: 50, packageCount: 10 },
      ]);

      expect(prisma.dIYSheet.update).not.toHaveBeenCalled();
      expect(prisma.dIYSheet.create).toHaveBeenCalled();
      expect(result.id).toBe('sheet-new');
      const data = prisma.dIYSheet.create.mock.calls[0][0].data;
      // 新单不写天数
      expect(data.cycleDays).toBeNull();
      expect(data.packagePlan).toEqual([{ packageSpecG: 50, packageCount: 10 }]);
    });

    it('包规非法直接拒绝', async () => {
      const prisma = prismaMock(sheetRow());
      const service = new DIYSheetStorageService(prisma);

      await expect(service.updatePlan('user-1', 'sheet-1', [])).rejects.toBeInstanceOf(
        BadRequestException,
      );
      await expect(
        service.updatePlan('user-1', 'sheet-1', [{ packageSpecG: 0, packageCount: 10 }]),
      ).rejects.toBeInstanceOf(BadRequestException);
      await expect(
        service.updatePlan('user-1', 'sheet-1', [{ packageSpecG: 100, packageCount: 0 }]),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('不是自己的制作单：按不存在处理', async () => {
      const prisma = prismaMock(null);
      const service = new DIYSheetStorageService(prisma);

      await expect(
        service.updatePlan('user-1', 'sheet-x', [{ packageSpecG: 100, packageCount: 10 }]),
      ).rejects.toBeInstanceOf(NotFoundException);
    });
  });
});
