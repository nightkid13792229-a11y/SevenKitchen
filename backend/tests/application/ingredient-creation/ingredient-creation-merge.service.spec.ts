import { BadRequestException } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import {
  IngredientCreationMergeService,
  toSourceNutrition,
} from '../../../src/application/ingredient-creation/ingredient-creation-merge.service';
import { PrismaService } from '../../../src/infrastructure/prisma.service';

function sourceRecords() {
  return [
    {
      id: 'src-primary',
      normalizedNutrition: {
        meta: {
          rawBasisType: 'PER_100_G',
          sampleState: 'RAW',
          fieldSources: {
            'macros.crudeProtein': { originalValue: 20, originalUnit: 'g' },
            'vitamins.vitaminB12': {
              originalValue: '0.55',
              originalUnit: 'mg',
            },
          },
        },
        macros: { crudeProtein: 20 },
        minerals: { iron: 5.5 },
        vitamins: { vitaminB12: 550 },
      },
    },
    {
      id: 'src-supplemental',
      normalizedNutrition: {
        meta: {
          rawBasisType: 'PER_100_G',
          fieldSources: {
            'macros.crudeFat': { originalValue: '5', originalUnit: 'g' },
          },
        },
        macros: { crudeFat: 5 },
        minerals: { iron: 12 },
      },
    },
  ];
}

describe('IngredientCreationMergeService (stateless)', () => {
  let service: IngredientCreationMergeService;
  let prisma: { nutritionSourceRecord: { findMany: jest.Mock } };

  beforeEach(async () => {
    prisma = {
      nutritionSourceRecord: {
        findMany: jest.fn().mockResolvedValue([]),
      },
    };

    const moduleRef: TestingModule = await Test.createTestingModule({
      providers: [
        IngredientCreationMergeService,
        { provide: PrismaService, useValue: prisma },
      ],
    }).compile();

    service = moduleRef.get(IngredientCreationMergeService);
  });

  it('toSourceNutrition preserves canonical values and source provenance', () => {
    const adapted = toSourceNutrition(
      'src-primary',
      sourceRecords()[0].normalizedNutrition,
    );

    expect(adapted.sourceRecordId).toBe('src-primary');
    expect(adapted.values['macros.crudeProtein']).toBe(20);
    expect(adapted.values['vitamins.vitaminB12']).toBe(550);
    expect(adapted.sourceValues?.['vitamins.vitaminB12']).toBe(0.55);
    expect(adapted.units?.['vitamins.vitaminB12']).toBe('mg');
  });

  it('mergeStateless fills missing fields without overwriting and surfaces conflicts', async () => {
    prisma.nutritionSourceRecord.findMany.mockResolvedValue(sourceRecords());

    const result = await service.mergeStateless({
      primarySourceRecordId: 'src-primary',
      supplementalSourceRecordIds: ['src-supplemental'],
      preparationState: 'RAW',
    });

    const row = (fieldPath: string) =>
      result.mergePlan.rows.find((item) => item.fieldPath === fieldPath);

    expect(row('macros.crudeProtein')).toMatchObject({
      status: 'DIRECT',
      value: 20,
      sourceValue: 20,
      sourceUnit: 'g',
    });
    expect(row('macros.crudeFat')).toMatchObject({
      status: 'FILLED',
      value: 5,
      sourceValue: 5,
      sourceUnit: 'g',
    });
    expect(row('minerals.iron')).toMatchObject({
      status: 'CONFLICT',
      value: null,
    });
    expect(result.profileDraft.sourceRecordId).toBe('src-primary');
    expect(result.profileDraft.preparationState).toBe('RAW');
  });

  it('mergeStateless applies explicit conflict resolutions', async () => {
    prisma.nutritionSourceRecord.findMany.mockResolvedValue(sourceRecords());

    const result = await service.mergeStateless({
      primarySourceRecordId: 'src-primary',
      supplementalSourceRecordIds: ['src-supplemental'],
      resolutions: [
        { fieldPath: 'minerals.iron', sourceRecordId: 'src-primary' },
      ],
    });

    const iron = result.mergePlan.rows.find(
      (item) => item.fieldPath === 'minerals.iron',
    );
    expect(iron).toMatchObject({
      status: 'DIRECT',
      value: 5.5,
      sourceRecordId: 'src-primary',
    });
    expect(result.mergePlan.conflicts).toEqual([]);
  });

  it('mergeStateless rejects missing primary source record', async () => {
    prisma.nutritionSourceRecord.findMany.mockResolvedValue([]);

    await expect(
      service.mergeStateless({
        primarySourceRecordId: 'src-missing',
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('mergeStateless maps invalid conflict resolution to 400', async () => {
    prisma.nutritionSourceRecord.findMany.mockResolvedValue(sourceRecords());

    await expect(
      service.mergeStateless({
        primarySourceRecordId: 'src-primary',
        resolutions: [
          { fieldPath: 'minerals.zinc', sourceRecordId: 'src-primary' },
        ],
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });
});
