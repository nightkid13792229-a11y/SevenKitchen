import { describe, expect, it } from 'vitest';
import { matchesIngredientSearchKeyword } from './staff-internal-use';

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
