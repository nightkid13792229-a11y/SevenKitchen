import {
  countFindHits,
  findFoodQueryKey,
  findQueryKey,
  nextZeroHitStreak,
} from '../../../src/application/recipe-designer/agent/research-guard';

describe('research guard', () => {
  describe('findQueryKey', () => {
    it('normalizes case and whitespace', () => {
      expect(findQueryKey({ query: '  OMEGA-3   fatty acids ' })).toBe(
        findQueryKey({ query: 'omega-3 fatty acids' }),
      );
      expect(findQueryKey({ query: 'OMEGA-3, fatty acids.' })).toBe(
        findQueryKey({ query: 'omega-3 fatty acids' }),
      );
    });

    it('keeps filters in the key', () => {
      const all = findQueryKey({ query: 'fat' });
      const scoped = findQueryKey({
        query: 'fat',
        collections: ['SACN5'],
        documentIds: ['doc-1'],
      });
      expect(all).not.toBe(scoped);
    });

    it('returns null when there is no query', () => {
      expect(findQueryKey({})).toBeNull();
      expect(findQueryKey(null)).toBeNull();
    });
  });

  describe('countFindHits', () => {
    it('returns the number of hits', () => {
      expect(countFindHits({ ok: true, data: { hits: [{}, {}] } })).toBe(2);
      expect(countFindHits({ ok: true, data: { hits: [] } })).toBe(0);
    });

    it('returns null for failures or non-find shapes', () => {
      expect(
        countFindHits({
          ok: false,
          error: { code: 'X', message: 'x' },
        }),
      ).toBeNull();
      expect(countFindHits({ ok: true, data: {} })).toBeNull();
    });
  });

  describe('nextZeroHitStreak', () => {
    it('increments on zero hits and resets on hits', () => {
      expect(nextZeroHitStreak(0, 0)).toBe(1);
      expect(nextZeroHitStreak(2, 0)).toBe(3);
      expect(nextZeroHitStreak(2, 1)).toBe(0);
    });

    it('preserves the streak when hits are unknown', () => {
      expect(nextZeroHitStreak(2, null)).toBe(2);
    });
  });

  describe('findFoodQueryKey', () => {
    it('distinguishes different search terms and nutrientKey filters', () => {
      const beef = findFoodQueryKey({ search: '牛霖' });
      const salmon = findFoodQueryKey({ search: '三文鱼' });
      const calcium = findFoodQueryKey({ search: '碳酸钙' });
      const byCalcium = findFoodQueryKey({ nutrientKey: 'calcium', limit: 8 });
      const byIodine = findFoodQueryKey({ nutrientKey: 'iodine', limit: 8 });

      expect(new Set([beef, salmon, calcium, byCalcium, byIodine]).size).toBe(5);
    });

    it('normalizes same search terms regardless of whitespace or case', () => {
      expect(findFoodQueryKey({ search: '  NOW   Foods ', limit: 8 })).toBe(
        findFoodQueryKey({ search: 'now foods', limit: 5 }),
      );
      expect(findFoodQueryKey({ nutrientKey: 'Calcium' })).toBe(
        findFoodQueryKey({ nutrientKey: 'calcium' }),
      );
    });

    it('returns deterministic sentinel for empty query and null for invalid input', () => {
      expect(findFoodQueryKey({})).toBe('__empty__');
      expect(findFoodQueryKey(null)).toBeNull();
    });
  });
});
