import {
  calcFreshZipAndLabelCount,
  checkPackagingConfigCompleteness,
  DEFAULT_VACUUM_BAG_TIERS,
  normalizePackagingDeductionConfig,
  selectSupplementPouchTierKey,
  selectVacuumBagTier,
  suggestPackagingDeductionConfig,
  validateVacuumBagTiers,
  type PackagingIngredientOption,
} from '../packaging-deduction-config';

describe('packaging-deduction-config', () => {
  it('selects vacuum bag tiers and rounds fresh zip bag / label counts upward', () => {
    const t1 = selectVacuumBagTier(DEFAULT_VACUUM_BAG_TIERS, 60);
    expect(t1.key).toBe('lt70');
    expect(t1.bagsPerZipAndLabel).toBe(20);
    expect(calcFreshZipAndLabelCount(1, t1.bagsPerZipAndLabel)).toBe(1);
    expect(calcFreshZipAndLabelCount(20, t1.bagsPerZipAndLabel)).toBe(1);
    expect(calcFreshZipAndLabelCount(21, t1.bagsPerZipAndLabel)).toBe(2);

    const t2 = selectVacuumBagTier(DEFAULT_VACUUM_BAG_TIERS, 70);
    expect(t2.key).toBe('70_119');
    expect(t2.bagsPerZipAndLabel).toBe(10);
    expect(calcFreshZipAndLabelCount(10, t2.bagsPerZipAndLabel)).toBe(1);
    expect(calcFreshZipAndLabelCount(12, t2.bagsPerZipAndLabel)).toBe(2);

    const t3 = selectVacuumBagTier(DEFAULT_VACUUM_BAG_TIERS, 120);
    expect(t3.key).toBe('120_199');
    expect(t3.bagsPerZipAndLabel).toBe(5);
    expect(calcFreshZipAndLabelCount(5, t3.bagsPerZipAndLabel)).toBe(1);
    expect(calcFreshZipAndLabelCount(6, t3.bagsPerZipAndLabel)).toBe(2);

    const t4 = selectVacuumBagTier(DEFAULT_VACUUM_BAG_TIERS, 200);
    expect(t4.key).toBe('gte200');
    expect(t4.bagsPerZipAndLabel).toBe(3);
    expect(calcFreshZipAndLabelCount(3, t4.bagsPerZipAndLabel)).toBe(1);
    expect(calcFreshZipAndLabelCount(4, t4.bagsPerZipAndLabel)).toBe(2);
  });

  it('matches supplement foil pouch tiers with non-overlapping boundaries', () => {
    // 粉剂：<10g / 10~25g(含) / >25g
    expect(selectSupplementPouchTierKey('POWDER', 9.9, 'g')).toBe('small6x8');
    expect(selectSupplementPouchTierKey('POWDER', 10, 'g')).toBe('medium8x11');
    expect(selectSupplementPouchTierKey('POWDER', 25, 'g')).toBe('medium8x11');
    expect(selectSupplementPouchTierKey('POWDER', 25.1, 'g')).toBe('large10x15');

    // 胶囊：<=2 / >2 && <=5 / >5
    expect(selectSupplementPouchTierKey('CAPSULE', 2, '粒')).toBe('small6x8');
    expect(selectSupplementPouchTierKey('CAPSULE', 3, '粒')).toBe('medium8x11');
    expect(selectSupplementPouchTierKey('CAPSULE', 5, '粒')).toBe('medium8x11');
    expect(selectSupplementPouchTierKey('CAPSULE', 6, '粒')).toBe('large10x15');

    // 片剂：<=3 / >3 && <=15 / >15
    expect(selectSupplementPouchTierKey('TABLET', 3, '片')).toBe('small6x8');
    expect(selectSupplementPouchTierKey('TABLET', 4, '片')).toBe('medium8x11');
    expect(selectSupplementPouchTierKey('TABLET', 15, '片')).toBe('medium8x11');
    expect(selectSupplementPouchTierKey('TABLET', 16, '片')).toBe('large10x15');

    // 平勺（海藻粉 1平勺=90mg=0.09g）与毫克自动换算
    expect(selectSupplementPouchTierKey('POWDER', 15, '平勺')).toBe('small6x8');
    expect(selectSupplementPouchTierKey('POWDER', 100, '平勺')).toBe('small6x8');
    expect(selectSupplementPouchTierKey('POWDER', 120, '平勺')).toBe('medium8x11');
    expect(selectSupplementPouchTierKey('POWDER', 5000, 'mg')).toBe('small6x8');
    expect(selectSupplementPouchTierKey('POWDER', 15000, 'mg')).toBe('medium8x11');
  });

  it('suggests matching packaging IDs including 6号 box with no thermal bag and 2 ice packs', () => {
    const ingredients: PackagingIngredientOption[] = [
      { id: 'vac-1', name: '食品真空袋', productModel: '10×15cm', weightG: 4 },
      { id: 'vac-2', name: '食品真空袋', productModel: '12×17cm', weightG: 6 },
      { id: 'vac-3', name: '食品真空袋', productModel: '15×20cm', weightG: 8 },
      { id: 'vac-4', name: '食品真空袋', productModel: '20×25cm', weightG: 10 },
      { id: 'zip-fresh', name: '鲜食自封袋', productModel: '20×30cm' },
      { id: 'lbl-70', name: '产品标签', productModel: '70*100mm' },
      { id: 'ice-1', name: '冰袋', productModel: '200g' },
      { id: 'box-3', name: '泡沫箱', productModel: '3号箱' },
      { id: 'box-4', name: '泡沫箱', productModel: '4号箱' },
      { id: 'box-6', name: '泡沫箱', productModel: '6号箱' },
      { id: 'thm-3', name: '铝箔保温袋', productModel: '适配3号箱' },
      { id: 'thm-4', name: '铝箔保温袋', productModel: '适配4号箱' },
      { id: 'pouch-6x8', name: '补剂铝箔分装袋', productModel: '6×8cm' },
      { id: 'pouch-8x11', name: '补剂铝箔分装袋', productModel: '8×11cm' },
      { id: 'pouch-10x15', name: '补剂铝箔分装袋', productModel: '10×15cm' },
      { id: 'lbl-40', name: '标签纸', productModel: '40*60mm' },
      { id: 'zip-supp', name: '补剂分装自封袋', productModel: '10×20cm' },
      { id: 'des-1', name: '食品干燥剂', productModel: '1g' },
    ];

    const suggestion = suggestPackagingDeductionConfig(ingredients);
    expect(suggestion.defaultProductLabelId).toBe('lbl-70');
    expect(suggestion.defaultIcePackId).toBe('ice-1');
    expect(suggestion.packagingDeductionConfig.freshZipBagIngredientId).toBe(
      'zip-fresh',
    );
    expect(suggestion.packagingDeductionConfig.supplementBoxIngredientId).toBe(
      'box-6',
    );
    expect(suggestion.packagingDeductionConfig.supplementIcePacksPerBox).toBe(2);

    const box6Pairing = suggestion.packagingDeductionConfig.boxPairings.find(
      (row) => row.boxIngredientId === 'box-6',
    );
    expect(box6Pairing).toEqual({
      boxIngredientId: 'box-6',
      thermalBagIngredientId: null,
      icePacks: 2,
    });

    const issues = checkPackagingConfigCompleteness({
      config: normalizePackagingDeductionConfig(
        suggestion.packagingDeductionConfig,
      ),
      defaultProductLabelId: suggestion.defaultProductLabelId,
      defaultIcePackId: suggestion.defaultIcePackId,
      validIngredientIds: new Set(ingredients.map((item) => item.id)),
    });
    expect(issues).toEqual([]);
  });

  it('preserves custom vacuum bag weight ranges, adds/deletes tiers, and validates gaps or overlaps', () => {
    const custom = normalizePackagingDeductionConfig({
      freshLabelsPerZipBag: 2,
      vacuumBagTiers: [
        { key: 'custom_1', minSpecG: null, maxSpecG: 80, vacuumBagIngredientId: 'vac-1', bagsPerZipAndLabel: 15 },
        { key: 'custom_2', minSpecG: 80, maxSpecG: 160, vacuumBagIngredientId: 'vac-2', bagsPerZipAndLabel: 8 },
        { key: 'custom_3', minSpecG: 160, maxSpecG: null, vacuumBagIngredientId: 'vac-3', bagsPerZipAndLabel: 4 },
      ],
    });
    expect(custom.freshLabelsPerZipBag).toBe(2);
    expect(custom.vacuumBagTiers).toHaveLength(3);
    expect(custom.vacuumBagTiers[0].label).toBe('小于 80g');
    expect(custom.vacuumBagTiers[1].label).toBe('80g ～ 159g');
    expect(custom.vacuumBagTiers[2].label).toBe('160g 及以上');
    expect(validateVacuumBagTiers(custom.vacuumBagTiers)).toEqual([]);

    expect(selectVacuumBagTier(custom.vacuumBagTiers, 75).key).toBe('custom_1');
    expect(selectVacuumBagTier(custom.vacuumBagTiers, 80).key).toBe('custom_2');
    expect(selectVacuumBagTier(custom.vacuumBagTiers, 160).key).toBe('custom_3');

    // Gap detection: 80g ~ 99g uncovered
    const gapped = normalizePackagingDeductionConfig({
      vacuumBagTiers: [
        { key: 'g1', minSpecG: null, maxSpecG: 80, vacuumBagIngredientId: 'vac-1', bagsPerZipAndLabel: 20 },
        { key: 'g2', minSpecG: 100, maxSpecG: null, vacuumBagIngredientId: 'vac-2', bagsPerZipAndLabel: 10 },
      ],
    });
    const gapIssues = validateVacuumBagTiers(gapped.vacuumBagTiers);
    expect(gapIssues.some((i) => i.message.includes('80g ～ 99g 存在空档'))).toBe(true);

    // Overlap detection: <90g and 80~120g overlap
    const overlapped = normalizePackagingDeductionConfig({
      vacuumBagTiers: [
        { key: 'o1', minSpecG: null, maxSpecG: 90, vacuumBagIngredientId: 'vac-1', bagsPerZipAndLabel: 20 },
        { key: 'o2', minSpecG: 80, maxSpecG: null, vacuumBagIngredientId: 'vac-2', bagsPerZipAndLabel: 10 },
      ],
    });
    const overlapIssues = validateVacuumBagTiers(overlapped.vacuumBagTiers);
    expect(overlapIssues.some((i) => i.message.includes('重叠'))).toBe(true);
  });
});
