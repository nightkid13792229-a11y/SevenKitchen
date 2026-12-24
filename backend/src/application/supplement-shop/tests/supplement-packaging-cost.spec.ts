import { SupplementPackagingService } from '../supplement-packaging.service';
import { SupplementOrderService } from '../supplement-order.service';
import { createDefaultPackagingDeductionConfig } from '../../config/packaging-deduction-config';

function makeRuleConfig() {
  const cfg = createDefaultPackagingDeductionConfig();
  cfg.supplementPouchTiers = {
    small6x8IngredientId: 'pouch-6x8',
    medium8x11IngredientId: 'pouch-8x11',
    large10x15IngredientId: 'pouch-10x15',
  };
  cfg.supplementLabelIngredientId = 'lbl-40x60';
  cfg.supplementZipBagIngredientId = 'zip-10x20';
  cfg.supplementDesiccantIngredientId = 'desiccant-1';
  cfg.supplementBoxIngredientId = 'box-6';
  cfg.supplementIcePacksPerBox = 2;
  return cfg;
}

const PACKAGING_CATALOG = [
  {
    id: 'pouch-6x8',
    name: '补剂铝箔袋',
    productModel: '6*8cm',
    currentPricePerPurchaseUnit: 3.1,
    purchaseToBaseRatio: 50, // 0.0620
  },
  {
    id: 'pouch-8x11',
    name: '补剂铝箔袋',
    productModel: '8*11cm',
    currentPricePerPurchaseUnit: 6.78,
    purchaseToBaseRatio: 50, // 0.1356
  },
  {
    id: 'pouch-10x15',
    name: '补剂铝箔袋',
    productModel: '10*15cm',
    currentPricePerPurchaseUnit: 11.74,
    purchaseToBaseRatio: 50, // 0.2348
  },
  {
    id: 'lbl-40x60',
    name: '产品热敏标签纸40*60mm',
    productModel: '40*60,130张*2卷',
    currentPricePerPurchaseUnit: 11.0,
    purchaseToBaseRatio: 260, // 0.0423077
  },
  {
    id: 'zip-10x20',
    name: '自封袋(补剂分装)',
    productModel: '厚20丝,10×20cm',
    currentPricePerPurchaseUnit: 45.85,
    purchaseToBaseRatio: 500, // 0.0917
  },
  {
    id: 'desiccant-1',
    name: '食品干燥剂',
    productModel: '1g，20*42mm',
    currentPricePerPurchaseUnit: 12.6,
    purchaseToBaseRatio: 100, // 0.1260
  },
  {
    id: 'box-6',
    name: '6号泡沫箱',
    productModel: '内尺寸长宽高21×11.5×13.5cm,壁厚1.5cm',
    currentPricePerPurchaseUnit: 15.77,
    purchaseToBaseRatio: 9, // 1.752222
  },
  {
    id: 'ice-200ml',
    name: '冰袋 200ml',
    productModel: '200ml生物冰袋深蓝色加厚',
    currentPricePerPurchaseUnit: 58.8,
    purchaseToBaseRatio: 500, // 0.1176
  },
];

describe('SupplementPackagingService.estimatePackagingCost (2026-12-21 rules)', () => {
  function buildService() {
    const prisma = {
      supplementPackagingRule: { findMany: jest.fn().mockResolvedValue([]) },
      ingredient: { findMany: jest.fn().mockResolvedValue(PACKAGING_CATALOG) },
    } as any;
    const globalConfigService = {
      getGlobalConfig: jest.fn().mockResolvedValue({
        defaultIcePackId: 'ice-200ml',
        packagingDeductionConfig: makeRuleConfig(),
      }),
    } as any;
    return new SupplementPackagingService(
      prisma,
      {} as any,
      globalConfigService,
    );
  }

  it('calculates exact inner and outer packaging cost for a normal shipping supplement order', async () => {
    const service = buildService();
    // 2 份，含 3 种补剂（各 2 袋，共 6 袋）：
    // - 粉剂 5g → 6x8 × 2
    // - 粉剂 15g → 8x11 × 2
    // - 胶囊 8 粒 → 10x15 × 2
    // + (6 铝箔袋 + 2 套封面 = 8) 张 40x60 标签 + 2 个 10x20 自封袋 + 2 包干燥剂
    // + 1 个 6 号泡沫箱 + 2 个 200ml 冰袋（不套保温袋）
    const estimate = await service.estimatePackagingCost({
      items: [
        { name: '碘粉', unit: 'g', physicalForm: 'POWDER', packedAmount: 5, bags: 2 },
        { name: '碳酸钙粉', unit: 'g', physicalForm: 'POWDER', packedAmount: 15, bags: 2 },
        { name: '维生素E', unit: '粒', physicalForm: 'CAPSULE', packedAmount: 8, bags: 2 },
      ],
      portionMultiplier: 2,
      bagCount: 6,
      shippingType: 'NORMAL',
      boxCount: 1,
    });

    const expectedInner =
      2 * (3.1 / 50) +
      2 * (6.78 / 50) +
      2 * (11.74 / 50) +
      8 * (11 / 260) +
      2 * (45.85 / 500) +
      2 * (12.6 / 100);
    const expectedOuter = 15.77 / 9 + 2 * (58.8 / 500);

    expect(estimate.innerCost).toBeCloseTo(Math.round(expectedInner * 100) / 100, 2);
    expect(estimate.outerCost).toBeCloseTo(Math.round(expectedOuter * 100) / 100, 2);
    expect(estimate.totalCost).toBeCloseTo(
      Math.round((expectedInner + expectedOuter) * 100) / 100,
      2,
    );
    expect(estimate.boxCount).toBe(1);
    expect(estimate.items.map((i) => i.role)).toEqual(
      expect.arrayContaining(['POUCH', 'LABEL', 'ZIP_BAG', 'DESICCANT', 'BOX', 'ICE_PACK']),
    );
  });

  it('excludes outer box & ice packs when shippingType is NOT_REQUIRED (self-use / no shipping)', async () => {
    const service = buildService();
    const estimate = await service.estimatePackagingCost({
      items: [
        { name: '碳酸钙粉', unit: 'g', physicalForm: 'POWDER', packedAmount: 15, bags: 1 },
      ],
      portionMultiplier: 1,
      bagCount: 1,
      shippingType: 'NOT_REQUIRED',
    });

    expect(estimate.outerCost).toBe(0);
    expect(estimate.boxCount).toBe(0);
    expect(estimate.totalCost).toBe(estimate.innerCost);
    expect(estimate.items.some((i) => i.role === 'BOX' || i.role === 'ICE_PACK')).toBe(
      false,
    );
  });

  it('scales outer packaging cost when shipping multiple boxes', async () => {
    const service = buildService();
    const singleBox = await service.estimatePackagingCost({
      items: [
        { name: '碳酸钙粉', unit: 'g', physicalForm: 'POWDER', packedAmount: 15, bags: 1 },
      ],
      portionMultiplier: 1,
      bagCount: 1,
      shippingType: 'NORMAL',
      boxCount: 1,
    });
    const doubleBox = await service.estimatePackagingCost({
      items: [
        { name: '碳酸钙粉', unit: 'g', physicalForm: 'POWDER', packedAmount: 15, bags: 1 },
      ],
      portionMultiplier: 1,
      bagCount: 1,
      shippingType: 'NORMAL',
      boxCount: 2,
    });

    expect(doubleBox.outerCost).toBeCloseTo(singleBox.outerCost * 2, 1);
    expect(doubleBox.boxCount).toBe(2);
  });
});

describe('SupplementOrderService internal packaging cost visibility', () => {
  const sampleOrderRow = {
    id: 'ord-supp-1',
    orderNo: 'SP202612210001',
    userId: 'user-1',
    status: 'PAID',
    bagCount: 3,
    amountSupplement: 50,
    amountServiceFee: 10,
    amountPackaging: 0,
    amountGoods: 50,
    amountShipping: 6,
    amountTotal: 66,
    supplementCost: 20,
    packagingCost: 3.12,
    pricingSnapshot: {
      packagingCostBreakdown: {
        totalCost: 3.12,
        innerCost: 1.13,
        outerCost: 1.99,
        shippingType: 'NORMAL',
        boxCount: 1,
        items: [],
      },
    },
    shippingDescription: '一口价',
    shippingAddressSnapshot: { recipientName: '张三', phone: '13800138000' },
    recipeId: null,
    recipeName: null,
    dogId: null,
    dogName: null,
    cycleDays: null,
    portionMultiplier: 1,
    totalDays: null,
    remark: null,
    paymentMethod: 'WECHAT',
    payerAccount: null,
    paymentStatus: 'SUCCESS',
    paidAt: new Date(),
    packingDate: null,
    aftersaleType: null,
    aftersaleReason: null,
    refundStatus: null,
    refundAmount: null,
    refundOutNo: null,
    refundId: null,
    refundReason: null,
    refundedAt: null,
    reshipFromOrderNo: null,
    trackingNumber: null,
    carrierCode: null,
    shippedAt: null,
    createdAt: new Date(),
    items: [],
  };

  function buildOrderService() {
    const prisma = {
      supplementOrder: {
        findFirst: jest.fn().mockResolvedValue(sampleOrderRow),
        findUnique: jest.fn().mockResolvedValue(sampleOrderRow),
      },
      aftersaleCase: {
        findMany: jest.fn().mockResolvedValue([]),
      },
    } as any;
    return new SupplementOrderService(
      prisma,
      {} as any,
      {} as any,
      {} as any,
    );
  }

  it('hides supplementCost and packagingCost from customer getOrder view', async () => {
    const service = buildOrderService();
    const customerView = await service.getOrder('user-1', 'ord-supp-1');

    expect(customerView.amountPackaging).toBe(0);
    expect(customerView.packagingCost).toBeUndefined();
    expect(customerView.supplementCost).toBeUndefined();
    expect(customerView.packagingCostBreakdown).toBeUndefined();
  });

  it('hides internal costs from redacted STAFF view, but exposes them to ADMIN view', async () => {
    const service = buildOrderService();
    const staffView = await service.getOrderById('ord-supp-1', { role: 'STAFF' });
    expect(staffView.packagingCost).toBeUndefined();
    expect(staffView.supplementCost).toBeUndefined();
    expect(staffView.packagingCostBreakdown).toBeUndefined();

    const adminView = await service.getOrderById('ord-supp-1', { role: 'ADMIN' });
    expect(adminView.supplementCost).toBe(20);
    expect(adminView.packagingCost).toBe(3.12);
    expect(adminView.packagingCostBreakdown?.outerCost).toBe(1.99);
  });
});
