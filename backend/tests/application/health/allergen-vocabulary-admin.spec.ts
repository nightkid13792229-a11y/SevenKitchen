import { BadRequestException, NotFoundException } from '@nestjs/common';
import { AllergenVocabularyService } from '../../../src/application/health/allergen-vocabulary.service';

describe('AllergenVocabularyService admin methods', () => {
  const createMockPrisma = () => ({
    ingredient: {
      findUnique: jest.fn(),
    },
    allergenTag: {
      findMany: jest.fn(),
    },
    ingredientAllergenTag: {
      findMany: jest.fn(),
      deleteMany: jest.fn(),
      createMany: jest.fn(),
    },
    $transaction: jest.fn(async (cb: any) => cb(prisma)),
  });

  let prisma: ReturnType<typeof createMockPrisma>;
  let service: AllergenVocabularyService;

  beforeEach(() => {
    prisma = createMockPrisma();
    service = new AllergenVocabularyService(prisma as any);
  });

  it('listEnabledTags 按 commonRank 升序查询启用标签', async () => {
    prisma.allergenTag.findMany.mockResolvedValue([
      {
        id: 't1',
        code: 'chicken',
        name: '鸡肉',
        aliases: ['鸡胸', '鸡肝'],
        category: 'POULTRY',
        commonRank: 1,
      },
    ]);

    const result = await service.listEnabledTags();
    expect(result).toHaveLength(1);
    expect(prisma.allergenTag.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { enabled: true } }),
    );
  });

  it('suggestAllergensForName 命中标准名或别名', async () => {
    const tags = [
      {
        id: 't1',
        code: 'chicken',
        name: '鸡肉',
        aliases: ['鸡胸', '鸡肝'],
        category: 'POULTRY',
        commonRank: 1,
      },
      {
        id: 't2',
        code: 'beef',
        name: '牛肉',
        aliases: ['牛霖'],
        category: 'MEAT',
        commonRank: 2,
      },
    ];

    const hits = await service.suggestAllergensForName('鲜鸡胸肉', tags);
    expect(hits).toEqual([
      { id: 't1', code: 'chicken', name: '鸡肉', matchedTerm: '鸡胸' },
    ]);
  });

  it('setIngredientAllergenTags 拒收不存在或停用标签', async () => {
    prisma.ingredient.findUnique.mockResolvedValue({ id: 'ing-1' });
    prisma.allergenTag.findMany.mockResolvedValue([{ id: 't1' }]);

    await expect(
      service.setIngredientAllergenTags('ing-1', ['t1', 't-disabled']),
    ).rejects.toThrow(BadRequestException);
    expect(prisma.ingredientAllergenTag.createMany).not.toHaveBeenCalled();
  });

  it('setIngredientAllergenTags 原料不存在时抛 404', async () => {
    prisma.ingredient.findUnique.mockResolvedValue(null);

    await expect(
      service.setIngredientAllergenTags('missing', ['t1']),
    ).rejects.toThrow(NotFoundException);
  });

  it('setIngredientAllergenTags 差量增删并立即 invalidate() 缓存', async () => {
    prisma.ingredient.findUnique.mockResolvedValue({ id: 'ing-1' });
    prisma.allergenTag.findMany.mockResolvedValue([{ id: 't2' }]);
    prisma.ingredientAllergenTag.findMany
      .mockResolvedValueOnce([{ id: 'link-1', allergenTagId: 't1' }])
      .mockResolvedValueOnce([
        {
          id: 'link-2',
          allergenTagId: 't2',
          source: 'MANUAL',
          allergenTag: {
            code: 'beef',
            name: '牛肉',
            category: 'MEAT',
            commonRank: 2,
          },
        },
      ]);
    const invalidateSpy = jest.spyOn(service, 'invalidate');

    const res = await service.setIngredientAllergenTags(
      'ing-1',
      ['t2', 't2'],
      'MANUAL',
    );

    expect(prisma.ingredientAllergenTag.deleteMany).toHaveBeenCalledWith({
      where: { id: { in: ['link-1'] } },
    });
    expect(prisma.ingredientAllergenTag.createMany).toHaveBeenCalledWith({
      data: [{ ingredientId: 'ing-1', allergenTagId: 't2', source: 'MANUAL' }],
      skipDuplicates: true,
    });
    expect(invalidateSpy).toHaveBeenCalledTimes(1);
    expect(res[0].code).toBe('beef');
  });
});
