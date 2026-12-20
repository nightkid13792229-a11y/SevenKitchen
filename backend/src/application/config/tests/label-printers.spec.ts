import { BadRequestException } from '@nestjs/common';
import { GlobalConfigService } from '../global-config.service';
import {
  applyLabelPrinterSlotUpdate,
  LABEL_PRINTER_SLOT_DEFAULTS,
  normalizeLabelPrintersConfig,
} from '../label-printers';

describe('label-printers config helpers', () => {
  it('returns null slots when raw config is empty or malformed', () => {
    expect(normalizeLabelPrintersConfig(null)).toEqual({
      production_70x100: null,
      small_40x60: null,
    });
    expect(
      normalizeLabelPrintersConfig({
        production_70x100: { bluetoothName: '   ' },
        small_40x60: 'bad',
      }),
    ).toEqual({
      production_70x100: null,
      small_40x60: null,
    });
  });

  it('binds printer to a slot with default alias when alias is omitted', () => {
    const { next, error } = applyLabelPrinterSlotUpdate(
      null,
      'production_70x100',
      { bluetoothName: 'B3S-H1000001' },
      '2026-12-21T02:00:00.000Z',
    );
    expect(error).toBeUndefined();
    expect(next.production_70x100).toEqual({
      bluetoothName: 'B3S-H1000001',
      alias: LABEL_PRINTER_SLOT_DEFAULTS.production_70x100.defaultAlias,
      deviceId: null,
      updatedAt: '2026-12-21T02:00:00.000Z',
    });
    expect(next.small_40x60).toBeNull();
  });

  it('prevents binding the same physical printer to both slots simultaneously', () => {
    const first = applyLabelPrinterSlotUpdate(
      null,
      'production_70x100',
      { bluetoothName: 'B3S-H1000001', alias: '生产区1号机' },
      '2026-12-21T02:00:00.000Z',
    ).next;

    const second = applyLabelPrinterSlotUpdate(
      first,
      'small_40x60',
      { bluetoothName: 'b3s-h1000001', alias: '分装区小标签机' },
      '2026-12-21T02:05:00.000Z',
    );

    expect(second.error).toBeUndefined();
    expect(second.next.production_70x100).toBeNull();
    expect(second.next.small_40x60).toEqual({
      bluetoothName: 'b3s-h1000001',
      alias: '分装区小标签机',
      deviceId: null,
      updatedAt: '2026-12-21T02:05:00.000Z',
    });
  });

  it('renames an already-bound slot without touching bluetoothName or the other slot', () => {
    const initial = {
      production_70x100: {
        bluetoothName: 'B3S-H1000001',
        alias: '生产区-鲜食大标签',
        deviceId: 'dev-1',
        updatedAt: '2026-12-21T02:00:00.000Z',
      },
      small_40x60: {
        bluetoothName: 'B3S-H2000002',
        alias: '分装区-补剂盘点小标签',
        deviceId: 'dev-2',
        updatedAt: '2026-12-21T02:00:00.000Z',
      },
    };

    const renamed = applyLabelPrinterSlotUpdate(
      initial,
      'small_40x60',
      { alias: '货架区40x60小机' },
      '2026-12-21T02:10:00.000Z',
    );

    expect(renamed.error).toBeUndefined();
    expect(renamed.next.small_40x60).toEqual({
      bluetoothName: 'B3S-H2000002',
      alias: '货架区40x60小机',
      deviceId: 'dev-2',
      updatedAt: '2026-12-21T02:10:00.000Z',
    });
    expect(renamed.next.production_70x100).toEqual(initial.production_70x100);
  });

  it('rejects renaming an unbound slot and supports explicit unbinding', () => {
    const renameUnbound = applyLabelPrinterSlotUpdate(null, 'small_40x60', {
      alias: '还没绑机器',
    });
    expect(renameUnbound.error).toContain('请先绑定打印机');

    const bound = applyLabelPrinterSlotUpdate(null, 'small_40x60', {
      bluetoothName: 'B3S-H2000002',
    }).next;
    const cleared = applyLabelPrinterSlotUpdate(bound, 'small_40x60', {
      bluetoothName: null,
    });
    expect(cleared.error).toBeUndefined();
    expect(cleared.next.small_40x60).toBeNull();
  });
});

describe('GlobalConfigService label printer methods', () => {
  it('persists slot updates via prisma.globalConfig.upsert and rejects invalid slots', async () => {
    let storedLabelPrinters: any = null;
    const prismaMock = {
      globalConfig: {
        findUnique: jest.fn(async () => ({
          labelPrinters: storedLabelPrinters,
        })),
        upsert: jest.fn(async ({ update }: any) => {
          storedLabelPrinters = update.labelPrinters;
          return { id: 'singleton', labelPrinters: storedLabelPrinters };
        }),
      },
    } as any;

    const service = new GlobalConfigService(prismaMock, {} as any);

    await expect(
      service.updateLabelPrinterSlot('invalid_slot', {
        bluetoothName: 'B3S-1',
      }),
    ).rejects.toThrow(BadRequestException);

    const saved = await service.updateLabelPrinterSlot('production_70x100', {
      bluetoothName: 'B3S-H111',
      alias: '鲜食台B3S',
    });
    expect(saved.production_70x100?.bluetoothName).toBe('B3S-H111');
    expect(saved.production_70x100?.alias).toBe('鲜食台B3S');

    const fetched = await service.getLabelPrintersConfig();
    expect(fetched.production_70x100?.alias).toBe('鲜食台B3S');
    expect(fetched.small_40x60).toBeNull();

    const cleared = await service.clearLabelPrinterSlot('production_70x100');
    expect(cleared.production_70x100).toBeNull();
  });
});
