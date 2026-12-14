/**
 * 试吃装设置（单例）测试
 *
 * 重点检验目标利润率、当日截单时间、缺货自动制作袋数与保质期等关键参数校验，
 * 非法值必须在写库前被拒绝。
 */
import { BadRequestException } from '@nestjs/common';
import { TastingPackConfigService } from '../../../src/application/tasting-pack/tasting-pack-config.service';

function buildPrismaMock() {
  return {
    tastingPackConfig: {
      findUnique: jest.fn(),
      create: jest.fn(),
      upsert: jest.fn(),
    },
  };
}

function buildRow(overrides: Record<string, any> = {}) {
  return {
    enabled: false,
    targetMargin: 0.25,
    priceRoundingMode: 'CEIL_TO_1',
    dailyCutoffTime: '18:00',
    autoProduceBags: 40,
    shelfLifeMonths: 6,
    updatedAt: new Date('2026-12-15T00:00:00.000Z'),
    ...overrides,
  };
}

describe('TastingPackConfigService', () => {
  it('默认配置返回 targetMargin=0.25、dailyCutoffTime=18:00、autoProduceBags=40、shelfLifeMonths=6', async () => {
    const prisma = buildPrismaMock();
    prisma.tastingPackConfig.findUnique.mockResolvedValue(buildRow());
    const service = new TastingPackConfigService(prisma as any);

    const config = await service.getConfig();

    expect(config).toEqual({
      enabled: false,
      targetMargin: 0.25,
      priceRoundingMode: 'CEIL_TO_1',
      dailyCutoffTime: '18:00',
      autoProduceBags: 40,
      shelfLifeMonths: 6,
      updatedAt: '2026-12-15T00:00:00.000Z',
    });
    expect(typeof config.targetMargin).toBe('number');
  });

  it('单例不存在时自动落默认值', async () => {
    const prisma = buildPrismaMock();
    prisma.tastingPackConfig.findUnique.mockResolvedValue(null);
    prisma.tastingPackConfig.create.mockResolvedValue(buildRow());
    const service = new TastingPackConfigService(prisma as any);

    await service.getConfig();

    expect(prisma.tastingPackConfig.create).toHaveBeenCalledWith({
      data: { id: 'singleton' },
    });
  });

  it('updateConfig 持久化并返回规范化后的 targetMargin / dailyCutoffTime / autoProduceBags', async () => {
    const prisma = buildPrismaMock();
    prisma.tastingPackConfig.upsert.mockResolvedValue(
      buildRow({
        targetMargin: 0.35,
        dailyCutoffTime: '17:30',
        autoProduceBags: 50,
      }),
    );
    const service = new TastingPackConfigService(prisma as any);

    const updated = await service.updateConfig({
      targetMargin: 0.35,
      dailyCutoffTime: '17:30',
      autoProduceBags: 50,
    });

    const call = prisma.tastingPackConfig.upsert.mock.calls[0][0];
    expect(call.where).toEqual({ id: 'singleton' });
    expect(call.update).toEqual({
      targetMargin: 0.35,
      dailyCutoffTime: '17:30',
      autoProduceBags: 50,
    });
    expect(updated.targetMargin).toBe(0.35);
    expect(updated.dailyCutoffTime).toBe('17:30');
    expect(updated.autoProduceBags).toBe(50);
  });

  it('拒绝越界或不合理的参数，不写库', async () => {
    const prisma = buildPrismaMock();
    const service = new TastingPackConfigService(prisma as any);

    const cases: Array<[Record<string, any>, string]> = [
      [{ targetMargin: 0.75 }, '目标利润率'],
      [{ targetMargin: -0.05 }, '目标利润率'],
      [{ targetMargin: Number.NaN }, '目标利润率'],
      [{ priceRoundingMode: 'ROUND_HALF_UP' as any }, '圆整规则'],
      [{ dailyCutoffTime: '25:00' }, '截单时间'],
      [{ dailyCutoffTime: '18:60' }, '截单时间'],
      [{ dailyCutoffTime: '9:00' }, '截单时间'],
      [{ autoProduceBags: 0 }, '缺货自动制作袋数'],
      [{ autoProduceBags: 501 }, '缺货自动制作袋数'],
      [{ autoProduceBags: 12.5 }, '缺货自动制作袋数'],
      [{ shelfLifeMonths: 0 }, '成品保质期'],
      [{ shelfLifeMonths: 25 }, '成品保质期'],
    ];

    for (const [dto, expectMessage] of cases) {
      await expect(service.updateConfig(dto as any)).rejects.toThrow(
        BadRequestException,
      );
      await expect(service.updateConfig(dto as any)).rejects.toThrow(
        expectMessage,
      );
    }

    expect(prisma.tastingPackConfig.upsert).not.toHaveBeenCalled();
  });

  it('允许边界值 targetMargin=0 和 targetMargin=0.70', async () => {
    const prisma = buildPrismaMock();
    prisma.tastingPackConfig.upsert
      .mockResolvedValueOnce(buildRow({ targetMargin: 0 }))
      .mockResolvedValueOnce(buildRow({ targetMargin: 0.7 }));
    const service = new TastingPackConfigService(prisma as any);

    const zero = await service.updateConfig({ targetMargin: 0 });
    const max = await service.updateConfig({ targetMargin: 0.7 });

    expect(zero.targetMargin).toBe(0);
    expect(max.targetMargin).toBe(0.7);
  });

  it('isEnabled 如实反映总开关', async () => {
    const prisma = buildPrismaMock();
    prisma.tastingPackConfig.findUnique.mockResolvedValue(
      buildRow({ enabled: true }),
    );
    const service = new TastingPackConfigService(prisma as any);

    await expect(service.isEnabled()).resolves.toBe(true);
  });
});
