import { Test, TestingModule } from '@nestjs/testing';
import { mkdtemp, writeFile } from 'fs/promises';
import { tmpdir } from 'os';
import { join } from 'path';
import { AgentProviderConfigService } from '../../../src/application/nutrition-governance/agent-provider-config.service';
import { NutritionGovernanceService } from '../../../src/application/nutrition-governance/nutrition-governance.service';
import { createEmptyNutritionProfile } from '../../../src/domain/ingredient/nutrition-profile.utils';
import { validateNutritionProfileContract } from '../../../src/domain/nutrition-governance/nutrition-profile-contract';
import { PrismaService } from '../../../src/infrastructure/prisma.service';

describe('NutritionGovernanceService', () => {
  let service: NutritionGovernanceService;
  const originalUsdaApiKey = process.env.USDA_API_KEY;
  const originalUsdaLocalDataDir = process.env.USDA_LOCAL_DATA_DIR;
  const originalCfctFullReportDir = process.env.CFCT_FULL_REPORT_DIR;
  const originalFetch = global.fetch;

  const mockPrismaService = {
    ingredient: {
      findUnique: jest.fn(),
    },
    nutritionSourceRecord: {
      upsert: jest.fn(),
      findUnique: jest.fn(),
    },
  } as any;

  const mockAgentProviderConfigService = {
    getSettings: jest.fn(),
    updateSettings: jest.fn(),
    getEnabledDeepSeekRuntimeConfig: jest.fn(),
  } as any;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        NutritionGovernanceService,
        {
          provide: PrismaService,
          useValue: mockPrismaService,
        },
        {
          provide: AgentProviderConfigService,
          useValue: mockAgentProviderConfigService,
        },
      ],
    }).compile();

    service = module.get(NutritionGovernanceService);
    jest.clearAllMocks();
    mockPrismaService.nutritionSourceRecord.findUnique.mockResolvedValue(null);
  });

  afterEach(() => {
    if (originalUsdaApiKey === undefined) {
      delete process.env.USDA_API_KEY;
    } else {
      process.env.USDA_API_KEY = originalUsdaApiKey;
    }
    if (originalUsdaLocalDataDir === undefined) {
      delete process.env.USDA_LOCAL_DATA_DIR;
    } else {
      process.env.USDA_LOCAL_DATA_DIR = originalUsdaLocalDataDir;
    }
    if (originalCfctFullReportDir === undefined) {
      delete process.env.CFCT_FULL_REPORT_DIR;
    } else {
      process.env.CFCT_FULL_REPORT_DIR = originalCfctFullReportDir;
    }
    global.fetch = originalFetch;
  });

  it('upsertSourceRecord uses the compound source key for USDA records', async () => {
    const normalizedNutrition = createEmptyNutritionProfile();
    mockPrismaService.nutritionSourceRecord.upsert.mockResolvedValue({
      id: 'source-record-1',
      sourceType: 'USDA',
      sourceKey: 'USDA:123',
    });

    await service.upsertSourceRecord({
      sourceType: 'USDA',
      externalId: '123',
      sourceTitle: 'USDA Chicken Breast',
      foodName: 'Chicken Breast',
      foodNameEn: 'Chicken Breast',
      dataType: 'Foundation',
      category: 'Poultry',
      sourceDetail: { provider: 'USDA FoodData Central' },
      rawData: { fdcId: 123 },
      normalizedNutrition,
    });

    expect(mockPrismaService.nutritionSourceRecord.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          sourceType_sourceKey: {
            sourceType: 'USDA',
            sourceKey: 'USDA:123',
          },
        },
        create: expect.objectContaining({
          sourceType: 'USDA',
          sourceKey: 'USDA:123',
          sourceDetail: { provider: 'USDA FoodData Central' },
          rawData: { fdcId: 123 },
          normalizedNutrition,
          status: 'ACTIVE',
        }),
        update: expect.objectContaining({
          sourceTitle: 'USDA Chicken Breast',
          rawData: { fdcId: 123 },
          normalizedNutrition,
        }),
      }),
    );
    const call = mockPrismaService.nutritionSourceRecord.upsert.mock.calls[0][0];
    expect(call.update).not.toHaveProperty('status');
  });

  it('imports a USDA source record by FDC id', async () => {
    process.env.USDA_API_KEY = 'test-usda-key';
    process.env.USDA_LOCAL_DATA_DIR = join(tmpdir(), 'missing-usda-local-dir');
    const food = {
      fdcId: 171077,
      description: 'Chicken breast, cooked, roasted',
      dataType: 'SR Legacy',
      publicationDate: '2019-04-01',
      foodCategory: { description: 'Poultry Products' },
      foodNutrients: [
        {
          nutrient: { id: 1008, name: 'Energy', unitName: 'kcal' },
          amount: 165,
        },
        {
          nutrient: { id: 1003, name: 'Protein', unitName: 'g' },
          amount: 31,
        },
      ],
    };
    const importedRecord = {
      id: 'source-record-1',
      sourceType: 'USDA',
      sourceKey: 'USDA:171077',
    };
    const fetchMock = jest.fn().mockResolvedValue({
      ok: true,
      json: jest.fn().mockResolvedValue(food),
    });
    global.fetch = fetchMock as unknown as typeof global.fetch;
    mockPrismaService.nutritionSourceRecord.upsert.mockResolvedValue(
      importedRecord,
    );

    await expect(service.importUsdaSourceRecord('171077')).resolves.toBe(
      importedRecord,
    );

    expect(fetchMock).toHaveBeenCalledWith(
      'https://api.nal.usda.gov/fdc/v1/food/171077?api_key=test-usda-key',
      { headers: { Accept: 'application/json' } },
    );
    const normalizedNutrition =
      mockPrismaService.nutritionSourceRecord.upsert.mock.calls[0][0].create
        .normalizedNutrition;
    expect(
      validateNutritionProfileContract(normalizedNutrition, {
        requireSourceMeta: true,
      }),
    ).toEqual([]);
  });

  it('imports reviewed CFCT OCR rows into nutrition source records', async () => {
    const importedRecord = {
      id: 'cfct-source-1',
      sourceType: 'CFCT',
      sourceKey: 'CFCT:第六版 第一册:p120:r7',
      foodName: '苹果（代表值）',
    };
    mockPrismaService.nutritionSourceRecord.upsert.mockResolvedValue(
      importedRecord,
    );

    await expect(
      service.importReviewedCfctSourceRows({
        rows: [
          {
            volume: '第六版 第一册',
            page: 120,
            row: 7,
            foodName: '苹果（代表值）',
            foodCode: '061101x',
            ediblePortionPercent: 85,
            energyKj: 227,
            nutrients: {
              moisture: 86.1,
              energyKcal: 53,
              crudeProtein: 0.4,
              crudeFat: 0.2,
              carbohydrate: 13.7,
              insolubleFiber: 1.7,
            },
          },
        ],
      }),
    ).resolves.toEqual({
      importedCount: 1,
      records: [importedRecord],
    });
  });

  it('loads the generated local CFCT structured library queue for admin review', async () => {
    const reportDir = await mkdtemp(join(tmpdir(), 'cfct-full-'));
    process.env.CFCT_FULL_REPORT_DIR = reportDir;
    await writeFile(
      join(reportDir, 'cfct-v6-full-review-summary.json'),
      JSON.stringify({
        generatedAt: '2026-05-17T09:23:38.184Z',
        totalRows: 2,
        autoReadyRows: 1,
        needsReviewRows: 1,
      }),
      'utf8',
    );
    await writeFile(
      join(reportDir, 'cfct-v6-full-auto-ready.json'),
      JSON.stringify({
        generatedAt: '2026-05-17T09:23:38.184Z',
        rows: [
          {
            volume: '第六版 第一册',
            page: 88,
            row: 16,
            foodName: '黄瓜（鲜）［胡瓜］',
            foodCode: '043208',
            nutrients: { energyKcal: 16, moisture: 95.8 },
            qualityFlags: [],
            reviewStatus: 'AUTO_STRUCTURED',
          },
        ],
      }),
      'utf8',
    );

    await expect(
      service.getLocalCfctStructuredLibrary({ queue: 'auto-ready' }),
    ).resolves.toMatchObject({
      queue: 'auto-ready',
      rowCount: 1,
      summary: { totalRows: 2, autoReadyRows: 1, needsReviewRows: 1 },
    });
  });

  it('reports a clear error when the local CFCT structured library is missing', async () => {
    const reportDir = await mkdtemp(join(tmpdir(), 'missing-cfct-full-'));
    process.env.CFCT_FULL_REPORT_DIR = reportDir;

    await expect(
      service.getLocalCfctStructuredLibrary({ queue: 'needs-review' }),
    ).rejects.toThrow('CFCT 全量中间库尚未生成');
  });

  it('imports a USDA source record from local CSV files when the API key is missing', async () => {
    delete process.env.USDA_API_KEY;
    const localDir = await mkdtemp(join(tmpdir(), 'usda-local-'));
    process.env.USDA_LOCAL_DATA_DIR = localDir;
    await writeFile(
      join(localDir, 'food.csv'),
      [
        '"fdc_id","data_type","description","food_category_id","publication_date"',
        '"169934","sr_legacy_food","Peaches, dried, sulfured, uncooked","9","2019-04-01"',
      ].join('\n'),
      'utf8',
    );
    await writeFile(
      join(localDir, 'nutrient.csv'),
      [
        '"id","name","unit_name","nutrient_nbr","rank"',
        '"1008","Energy","KCAL","208","300.0"',
        '"1003","Protein","G","203","600.0"',
      ].join('\n'),
      'utf8',
    );
    await writeFile(
      join(localDir, 'food_nutrient.csv'),
      [
        '"id","fdc_id","nutrient_id","amount","data_points","derivation_id","min","max","median","footnote","min_year_acquired"',
        '"1","169934","1008","239","1","46","","","","",""',
        '"2","169934","1003","3.61","1","46","","","","",""',
      ].join('\n'),
      'utf8',
    );

    const importedRecord = {
      id: 'source-record-local',
      sourceType: 'USDA',
      sourceKey: 'USDA:169934',
    };
    const fetchMock = jest.fn();
    global.fetch = fetchMock as unknown as typeof global.fetch;
    mockPrismaService.nutritionSourceRecord.upsert.mockResolvedValueOnce(
      importedRecord,
    );

    await expect(service.importUsdaSourceRecord('169934')).resolves.toBe(
      importedRecord,
    );
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('rejects USDA import when the API key is missing and local CSV lacks the record', async () => {
    delete process.env.USDA_API_KEY;
    process.env.USDA_LOCAL_DATA_DIR = join(tmpdir(), 'missing-usda-local-dir');
    const fetchMock = jest.fn();
    global.fetch = fetchMock as unknown as typeof global.fetch;

    await expect(service.importUsdaSourceRecord('999999999')).rejects.toThrow(
      'USDA API密钥未配置',
    );
    expect(fetchMock).not.toHaveBeenCalled();
    expect(mockPrismaService.nutritionSourceRecord.upsert).not.toHaveBeenCalled();
  });

  it('rejects USDA import when response has no mappable nutrients', async () => {
    process.env.USDA_API_KEY = 'test-usda-key';
    process.env.USDA_LOCAL_DATA_DIR = join(tmpdir(), 'missing-usda-local-dir');
    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      json: jest.fn().mockResolvedValue({
        fdcId: 171077,
        description: 'Chicken breast, cooked, roasted',
        foodNutrients: [],
      }),
    }) as unknown as typeof global.fetch;

    await expect(service.importUsdaSourceRecord('171077')).rejects.toThrow(
      'USDA 营养数据为空',
    );
  });

  it('wraps USDA fetch, JSON, and HTTP errors', async () => {
    process.env.USDA_API_KEY = 'test-usda-key';
    process.env.USDA_LOCAL_DATA_DIR = join(tmpdir(), 'missing-usda-local-dir');
    global.fetch = jest
      .fn()
      .mockRejectedValue(new Error('network down')) as unknown as typeof global.fetch;
    await expect(service.importUsdaSourceRecord('171077')).rejects.toThrow(
      'USDA API请求失败',
    );

    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      json: jest.fn().mockRejectedValue(new Error('invalid json')),
    }) as unknown as typeof global.fetch;
    await expect(service.importUsdaSourceRecord('171077')).rejects.toThrow(
      'USDA API请求失败',
    );

    global.fetch = jest.fn().mockResolvedValue({
      ok: false,
      json: jest.fn(),
    }) as unknown as typeof global.fetch;
    await expect(service.importUsdaSourceRecord('171077')).rejects.toThrow(
      'USDA API请求失败',
    );
  });

  it('delegates getAgentSettings and updateAgentSettings with purpose', async () => {
    const view = { purpose: 'HEALTH_ANALYSIS', enabled: true };
    mockAgentProviderConfigService.getSettings.mockResolvedValue(view);
    mockAgentProviderConfigService.updateSettings.mockResolvedValue(view);

    expect(await service.getAgentSettings('HEALTH_ANALYSIS')).toBe(view);
    expect(
      await service.updateAgentSettings(
        { enabled: true },
        'admin-1',
        'HEALTH_ANALYSIS',
      ),
    ).toBe(view);
    expect(mockAgentProviderConfigService.updateSettings).toHaveBeenCalledWith(
      { enabled: true },
      'admin-1',
      'HEALTH_ANALYSIS',
    );
  });
});
