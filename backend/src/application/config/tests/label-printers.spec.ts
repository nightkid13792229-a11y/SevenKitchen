import { BadRequestException } from '@nestjs/common';
import { GlobalConfigService } from '../global-config.service';
import {
  applyLabelPrinterAliasUpdate,
  applyLabelPrinterSlotUpdate,
  LABEL_PRINTER_SLOT_DEFAULTS,
  normalizeLabelPrintersConfig,
} from '../label-printers';

describe('label-printers config helpers', () => {
  it('returns null slots when raw config is empty or malformed', () => {
    expect(normalizeLabelPrintersConfig(null)).toEqual({
      production_70x100: null,
      small_40x60: null,
      aliases: {},
    });
    expect(
      normalizeLabelPrintersConfig({
        production_70x100: { bluetoothName: '   ' },
        small_40x60: 'bad',
      }),
    ).toEqual({
      production_70x100: null,
      small_40x60: null,
      aliases: {},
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

  it('names an unbound printer without affecting bound slots, and inherits its name when later bound', () => {
    const initial = applyLabelPrinterSlotUpdate(
      null,
      'small_40x60',
      { bluetoothName: 'B3S_P-IC05070774', alias: '补剂分装&原料储存标签' },
      '2026-12-23T14:00:00.000Z',
    ).next;

    const namedSecond = applyLabelPrinterAliasUpdate(
      initial,
      { bluetoothName: 'B3S_P-H205012021', alias: '生产区-鲜食大标签机' },
      '2026-12-23T14:05:00.000Z',
    );
    expect(namedSecond.error).toBeUndefined();
    expect(namedSecond.next.small_40x60?.bluetoothName).toBe('B3S_P-IC05070774');
    expect(namedSecond.next.production_70x100).toBeNull();
    expect(namedSecond.next.aliases['B3S_P-H205012021']).toBe('生产区-鲜食大标签机');

    // Later binding the second printer to production_70x100 inherits its saved name automatically
    const boundSecond = applyLabelPrinterSlotUpdate(
      namedSecond.next,
      'production_70x100',
      { bluetoothName: 'B3S_P-H205012021' },
      '2026-12-23T14:10:00.000Z',
    );
    expect(boundSecond.error).toBeUndefined();
    expect(boundSecond.next.production_70x100?.alias).toBe('生产区-鲜食大标签机');

    // Renaming an already-bound printer via applyLabelPrinterAliasUpdate syncs both aliases and slot
    const renamedFirst = applyLabelPrinterAliasUpdate(
      boundSecond.next,
      { bluetoothName: 'b3s_p-ic05070774', alias: '盘点小标签机' },
      '2026-12-23T14:15:00.000Z',
    );
    expect(renamedFirst.error).toBeUndefined();
    expect(renamedFirst.next.small_40x60?.alias).toBe('盘点小标签机');
    expect(renamedFirst.next.production_70x100?.alias).toBe('生产区-鲜食大标签机');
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

    const aliased = await service.updateLabelPrinterAlias({
      bluetoothName: 'B3S-H222',
      alias: '分装区2号机',
    });
    expect(aliased.aliases['B3S-H222']).toBe('分装区2号机');
    await expect(
      service.updateLabelPrinterAlias({ bluetoothName: 'B3S-H222', alias: '   ' }),
    ).rejects.toThrow(BadRequestException);
  });
});
