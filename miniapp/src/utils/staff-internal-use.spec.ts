import { describe, expect, it } from 'vitest';
import {
  buildTodayWasteBatchItems,
  formatLeftoverInputQty,
  matchesIngredientSearchKeyword,
  type TodayProducedFoodLeftover,
} from './staff-internal-use';

describe('matchesIngredientSearchKeyword', () => {
  it('matches exact and case/space-insensitive ingredient names and specs', () => {
    expect(matchesIngredientSearchKeyword('', ['西兰花'])).toBe(true);
    expect(matchesIngredientSearchKeyword('西兰花', ['西兰花'])).toBe(true);
    expect(matchesIngredientSearchKeyword('  三文 鱼 ', ['三文鱼'])).toBe(true);
    expect(matchesIngredientSearchKeyword('now', ['维生素E', 'NOW Foods'])).toBe(true);
    expect(matchesIngredientSearchKeyword('不存在的词', ['西兰花'])).toBe(false);
  });

  it('matches common variant spellings and aliases such as 西蓝花 <-> 西兰花', () => {
    expect(matchesIngredientSearchKeyword('西蓝花', ['西兰花'])).toBe(true);
    expect(matchesIngredientSearchKeyword('西蓝', ['西兰花'])).toBe(true);
    expect(matchesIngredientSearchKeyword('西兰花', ['西蓝花'])).toBe(true);
    expect(matchesIngredientSearchKeyword('番茄', ['西红柿'])).toBe(true);
    expect(matchesIngredientSearchKeyword('马铃薯', ['土豆'])).toBe(true);
    expect(matchesIngredientSearchKeyword('菜花', ['花椰菜'])).toBe(true);
    expect(matchesIngredientSearchKeyword('口蘑', ['白蘑菇'])).toBe(true);
    expect(matchesIngredientSearchKeyword('维E', ['维生素E'])).toBe(true);
    expect(matchesIngredientSearchKeyword('ve', ['维生素E'])).toBe(true);
    expect(matchesIngredientSearchKeyword('维D', ['维生素D3'])).toBe(true);
    expect(matchesIngredientSearchKeyword('蛋壳粉', ['鸡蛋壳粉'])).toBe(true);
  });

  it('does not falsely match unrelated items on generic vitamin prefixes', () => {
    expect(matchesIngredientSearchKeyword('维生素', ['橄榄油', 'Olive Oil'])).toBe(false);
    expect(matchesIngredientSearchKeyword('维生素', ['维生素E'])).toBe(true);
    expect(matchesIngredientSearchKeyword('西蓝花', ['蓝莓'])).toBe(false);
  });
});

describe('today leftover waste batch helpers', () => {
  const candidates: TodayProducedFoodLeftover[] = [
    {
      ingredientId: 'f1',
      name: '白蘑菇',
      baseUnit: 'G',
      stockUnitLabel: 'g',
      brand: null,
      productModel: null,
      todayUsedQuantityG: 32.332,
      onHandQuantityG: 197.668,
    },
    {
      ingredientId: 'f2',
      name: '菠菜',
      baseUnit: 'G',
      stockUnitLabel: 'g',
      brand: null,
      productModel: null,
      todayUsedQuantityG: 65.054,
      onHandQuantityG: 216.646,
    },
  ];

  it('formatLeftoverInputQty preserves 3-decimal stock precision and strips trailing zeros', () => {
    expect(formatLeftoverInputQty(197.668)).toBe('197.668');
    expect(formatLeftoverInputQty(85.134)).toBe('85.134');
    expect(formatLeftoverInputQty(200)).toBe('200');
    expect(formatLeftoverInputQty(0)).toBe('');
  });

  it('buildTodayWasteBatchItems keeps exact 3-decimal zeroing, supports partial override, and flags invalid inputs', () => {
    const res = buildTodayWasteBatchItems(
      candidates,
      { f1: true, f2: true },
      { f1: '197.668', f2: '100' },
      '晚班余菜丢弃',
    );
    expect(res.invalidIds).toEqual([]);
    expect(res.items).toEqual([
      { ingredientId: 'f1', quantity: 197.668, note: '晚班余菜丢弃' },
      { ingredientId: 'f2', quantity: 100, note: '晚班余菜丢弃' },
    ]);

    const bad = buildTodayWasteBatchItems(
      candidates,
      { f1: true, f2: false },
      { f1: '0' },
    );
    expect(bad.invalidIds).toEqual(['f1']);
    expect(bad.items).toEqual([]);
  });
});
