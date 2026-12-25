import { Test, TestingModule } from '@nestjs/testing';
import { GUARDS_METADATA } from '@nestjs/common/constants';
import { NutritionGovernanceService } from '../../../src/application/nutrition-governance/nutrition-governance.service';
import { AuthGuard } from '../../../src/interfaces/auth';
import type { RequestUser } from '../../../src/interfaces/auth';
import { NutritionGovernanceController } from '../../../src/interfaces/controllers/nutrition-governance.controller';
import { AdminGuard } from '../../../src/interfaces/guards/role.guard';

describe('NutritionGovernanceController', () => {
  let controller: NutritionGovernanceController;
  let service: {
    importUsdaSourceRecord: jest.Mock;
    getLocalCfctStructuredLibrary: jest.Mock;
    importReviewedCfctSourceRows: jest.Mock;
    getAgentSettings: jest.Mock;
    testAgentSettings: jest.Mock;
    updateAgentSettings: jest.Mock;
  };

  beforeEach(async () => {
    service = {
      importUsdaSourceRecord: jest.fn(),
      getLocalCfctStructuredLibrary: jest.fn(),
      importReviewedCfctSourceRows: jest.fn(),
      getAgentSettings: jest.fn(),
      testAgentSettings: jest.fn(),
      updateAgentSettings: jest.fn(),
    };

    const module: TestingModule = await Test.createTestingModule({
      controllers: [NutritionGovernanceController],
      providers: [
        {
          provide: NutritionGovernanceService,
          useValue: service,
        },
        { provide: AdminGuard, useValue: { canActivate: jest.fn() } },
      ],
    })
      .overrideGuard(AuthGuard)
      .useValue({ canActivate: jest.fn().mockReturnValue(true) })
      .overrideGuard(AdminGuard)
      .useValue({ canActivate: jest.fn().mockReturnValue(true) })
      .compile();

    controller = module.get(NutritionGovernanceController);
  });

  it('imports a USDA source record and wraps the response', async () => {
    const sourceRecord = {
      id: 'source-record-1',
      sourceType: 'USDA',
      sourceKey: 'USDA:171077',
    };
    service.importUsdaSourceRecord.mockResolvedValue(sourceRecord);

    const result = await controller.importUsdaSourceRecord({
      fdcId: '171077',
      ingredientId: 'ingredient-1',
    });

    expect(service.importUsdaSourceRecord).toHaveBeenCalledWith('171077', {
      ingredientId: 'ingredient-1',
    });
    expect(result).toEqual({
      code: 0,
      message: 'USDA 来源导入成功',
      data: sourceRecord,
    });
  });

  it('imports reviewed CFCT source rows and wraps the response', async () => {
    const importResult = {
      importedCount: 1,
      records: [{ id: 'cfct-source-1', sourceType: 'CFCT' }],
    };
    const payload = {
      rows: [
        {
          volume: '第六版 第一册',
          page: 120,
          row: 7,
          foodName: '苹果（代表值）',
          nutrients: { energyKcal: 53 },
        },
      ],
    };
    service.importReviewedCfctSourceRows.mockResolvedValue(importResult);

    const result = await controller.importReviewedCfctSourceRows(payload);

    expect(service.importReviewedCfctSourceRows).toHaveBeenCalledWith(payload);
    expect(result).toEqual({
      code: 0,
      message: 'CFCT 来源已导入',
      data: importResult,
    });
  });

  it('loads local CFCT structured library rows and wraps the response', async () => {
    const library = {
      queue: 'needs-review',
      rowCount: 1,
      rows: [{ foodName: '鹅肝' }],
      summary: { totalRows: 1937 },
    };
    service.getLocalCfctStructuredLibrary.mockResolvedValue(library);

    const result = await controller.getLocalCfctStructuredLibrary({
      queue: 'needs-review',
    });

    expect(service.getLocalCfctStructuredLibrary).toHaveBeenCalledWith({
      queue: 'needs-review',
    });
    expect(result).toEqual({
      code: 0,
      message: 'Success',
      data: library,
    });
  });

  it('reads, tests, and updates shared Agent settings with purpose', async () => {
    const settings = { purpose: 'HEALTH_ANALYSIS', enabled: true };
    const user = { userId: 'admin-1' } as RequestUser;
    service.getAgentSettings.mockResolvedValue(settings);
    service.testAgentSettings.mockResolvedValue({ ok: true });
    service.updateAgentSettings.mockResolvedValue(settings);

    expect(await controller.getAgentSettings('HEALTH_ANALYSIS')).toEqual({
      code: 0,
      message: 'Success',
      data: settings,
    });
    expect(await controller.testAgentSettings('HEALTH_ANALYSIS')).toEqual({
      code: 0,
      message: 'DeepSeek 连接测试完成',
      data: { ok: true },
    });
    expect(
      await controller.updateAgentSettings(
        { enabled: true },
        user,
        'HEALTH_ANALYSIS',
      ),
    ).toEqual({
      code: 0,
      message: 'Agent 设置已保存',
      data: settings,
    });
    expect(service.updateAgentSettings).toHaveBeenCalledWith(
      { enabled: true },
      'admin-1',
      'HEALTH_ANALYSIS',
    );
  });

  it('requires both authentication and admin authorization guards', () => {
    const guards = Reflect.getMetadata(
      GUARDS_METADATA,
      NutritionGovernanceController,
    );

    expect(guards).toEqual(expect.arrayContaining([AuthGuard, AdminGuard]));
  });
});
