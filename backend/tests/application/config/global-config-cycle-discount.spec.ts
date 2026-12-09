import { BadRequestException } from '@nestjs/common';
import { GlobalConfigService } from '../../../src/application/config/global-config.service';

describe('GlobalConfigService · 15天/30天周期阶梯折扣配置', () => {
  const buildService = () => {
    const prisma = {
      globalConfig: {
        findUnique: jest.fn(),
        upsert: jest.fn(),
      },
    };
    const cosService = {
      deleteImageByUrl: jest.fn(),
    };
    const service = new GlobalConfigService(prisma as any, cosService as any);
    return { service, prisma };
  };

  it('缺少配置行时返回默认 15天 0.98 与 30天 0.95 折扣率', async () => {
    const { service, prisma } = buildService();
    prisma.globalConfig.findUnique.mockResolvedValue(null);

    const cfg = await service.getGlobalConfig();
    expect(cfg.cycle15DiscountRate).toBe(0.98);
    expect(cfg.cycle30DiscountRate).toBe(0.95);
  });

  it('读取数据库 Decimal 字符串时正确解析为数字', async () => {
    const { service, prisma } = buildService();
    prisma.globalConfig.findUnique.mockResolvedValue({
      laborHourlyRate: '30',
      minOrderWeightG: 1000,
      defaultBatchCapacityG: '5000',
      minPotWeightG: 2000,
      targetMargin: '0.4',
      overheadCostPerKg: '2',
      targetBatchUtilization: '0.8',
      supplementLossRate: '1.05',
      productionLossRate: '1.07',
      defaultProductLabelId: null,
      defaultIcePackId: null,
      defaultShippingTemplateId: null,
      packageExampleImageUrl: null,
      shippingCompanyLogoUrl: null,
      cycle15DiscountRate: '0.92',
      cycle30DiscountRate: '0.88',
    });

    const cfg = await service.getGlobalConfig();
    expect(cfg.cycle15DiscountRate).toBe(0.92);
    expect(cfg.cycle30DiscountRate).toBe(0.88);
  });

  it('更新周期折扣率时校检 0.50–1.00 边界', async () => {
    const { service, prisma } = buildService();
    await expect(
      service.updateGlobalConfig({ cycle15DiscountRate: 0.49 }),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      service.updateGlobalConfig({ cycle30DiscountRate: 1.01 }),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      service.updateGlobalConfig({ cycle15DiscountRate: Number.NaN }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(prisma.globalConfig.upsert).not.toHaveBeenCalled();

    prisma.globalConfig.upsert.mockResolvedValue({
      laborHourlyRate: '30',
      minOrderWeightG: 1000,
      defaultBatchCapacityG: '5000',
      minPotWeightG: 2000,
      targetMargin: '0.4',
      overheadCostPerKg: '2',
      targetBatchUtilization: '0.8',
      supplementLossRate: '1.05',
      productionLossRate: '1.07',
      defaultProductLabelId: null,
      defaultIcePackId: null,
      defaultShippingTemplateId: null,
      packageExampleImageUrl: null,
      shippingCompanyLogoUrl: null,
      cycle15DiscountRate: '0.96',
      cycle30DiscountRate: '0.90',
    });

    const updated = await service.updateGlobalConfig({
      cycle15DiscountRate: 0.96,
      cycle30DiscountRate: 0.9,
    });
    expect(updated.cycle15DiscountRate).toBe(0.96);
    expect(updated.cycle30DiscountRate).toBe(0.9);
  });
});
