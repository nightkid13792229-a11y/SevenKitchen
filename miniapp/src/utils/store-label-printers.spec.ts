import { beforeEach, describe, expect, it, vi } from 'vitest';

const { requestMock } = vi.hoisted(() => ({
  requestMock: vi.fn(),
}));

vi.mock('./api', () => ({
  request: requestMock,
}));

import {
  buildCrossSlotRebindWarning,
  buildSlotConnectGuideText,
  clearStoreLabelPrinterSlot,
  decorateScannedPrinters,
  dedupeScannedPrinters,
  fetchStoreLabelPrinters,
  findSlotByBluetoothName,
  formatPrinterDisplayName,
  getActivePrinterSession,
  normalizeStoreLabelPrinters,
  registerActivePrinterSession,
  releaseOtherPrinterSessions,
  resetStoreLabelPrintersMemoryCacheForTests,
  saveStoreLabelPrinterAlias,
  saveStoreLabelPrinterSlot,
  unregisterActivePrinterSession,
  type LabelPrintersConfig,
} from './store-label-printers';

describe('store-label-printers helpers', () => {
  beforeEach(() => {
    resetStoreLabelPrintersMemoryCacheForTests();
    requestMock.mockReset();
  });

  const sampleConfig: LabelPrintersConfig = {
    production_70x100: {
      bluetoothName: 'B3S-H1000001',
      alias: '生产区-鲜食大标签',
      deviceId: null,
      updatedAt: '2026-12-21T02:00:00.000Z',
    },
    small_40x60: {
      bluetoothName: 'B3S-H2000002',
      alias: '分装区-补剂小标签',
      deviceId: null,
      updatedAt: '2026-12-21T02:00:00.000Z',
    },
    aliases: {
      'B3S-H1000001': '生产区-鲜食大标签',
      'B3S-H2000002': '分装区-补剂小标签',
    },
  };

  it('normalizes malformed payloads safely', () => {
    expect(normalizeStoreLabelPrinters(null)).toEqual({
      production_70x100: null,
      small_40x60: null,
      aliases: {},
    });
    const parsed = normalizeStoreLabelPrinters({
      production_70x100: { bluetoothName: 'B3S-H999' },
      small_40x60: { bluetoothName: '' },
    });
    expect(parsed.production_70x100?.alias).toBe('生产区-鲜食大标签');
    expect(parsed.small_40x60).toBeNull();
  });

  it('unwraps ApiResponse { code, message, data } envelope on fetch, save, and clear', async () => {
    requestMock.mockResolvedValueOnce({
      code: 0,
      message: 'Success',
      data: {
        production_70x100: null,
        small_40x60: {
          bluetoothName: 'B3S_P-IC05070774',
          alias: '盘点小标签机',
          deviceId: 'dev-1',
          updatedAt: '2026-12-23T14:00:00.000Z',
        },
      },
    });
    const fetched = await fetchStoreLabelPrinters({ force: true });
    expect(fetched.small_40x60?.bluetoothName).toBe('B3S_P-IC05070774');
    expect(fetched.small_40x60?.alias).toBe('盘点小标签机');

    requestMock.mockResolvedValueOnce({
      code: 0,
      message: 'Success',
      data: {
        production_70x100: null,
        small_40x60: {
          bluetoothName: 'B3S_P-IC05070774',
          alias: '补剂架小打印机',
          deviceId: 'dev-1',
          updatedAt: '2026-12-23T14:01:00.000Z',
        },
      },
    });
    const saved = await saveStoreLabelPrinterSlot('small_40x60', {
      alias: '补剂架小打印机',
    });
    expect(saved.small_40x60?.alias).toBe('补剂架小打印机');

    requestMock.mockResolvedValueOnce({
      code: 0,
      message: 'Success',
      data: {
        production_70x100: null,
        small_40x60: null,
      },
    });
    const cleared = await clearStoreLabelPrinterSlot('small_40x60');
    expect(cleared.small_40x60).toBeNull();

    requestMock.mockResolvedValueOnce({
      code: 0,
      message: 'Success',
      data: {
        production_70x100: null,
        small_40x60: null,
        aliases: {
          'B3S_P-H205012021': '鲜食大标签机',
        },
      },
    });
    const aliased = await saveStoreLabelPrinterAlias(
      'B3S_P-H205012021',
      '鲜食大标签机',
    );
    expect(aliased.aliases['B3S_P-H205012021']).toBe('鲜食大标签机');
  });

  it('deduplicates repeated Bluetooth scan entries and resolves unbound aliases', () => {
    const raw = [
      { name: 'B3S_P-IC05070774', deviceId: '' },
      { name: 'b3s_p-ic05070774', deviceId: 'dev-ic' },
      { name: 'B3S_P-H205012021', deviceId: 'dev-h2' },
      { name: '未知设备', deviceId: 'dev-x' },
    ];
    expect(dedupeScannedPrinters(raw)).toEqual([
      { name: 'b3s_p-ic05070774', deviceId: 'dev-ic' },
      { name: 'B3S_P-H205012021', deviceId: 'dev-h2' },
    ]);

    const config: LabelPrintersConfig = {
      production_70x100: null,
      small_40x60: {
        bluetoothName: 'B3S_P-IC05070774',
        alias: '补剂分装&原料储存标签',
        deviceId: 'dev-ic',
        updatedAt: '2026-12-23T14:00:00.000Z',
      },
      aliases: {
        'B3S_P-IC05070774': '补剂分装&原料储存标签',
        'B3S_P-H205012021': '生产区-鲜食大标签',
      },
    };
    const decorated = decorateScannedPrinters(raw, 'small_40x60', config);
    expect(decorated).toHaveLength(2);
    expect(decorated[0].displayName).toBe('补剂分装&原料储存标签');
    expect(decorated[0].hasCustomAlias).toBe(true);
    expect(decorated[1].displayName).toBe('生产区-鲜食大标签');
    expect(decorated[1].hasCustomAlias).toBe(true);
    expect(decorated[1].boundSlot).toBeNull();
  });

  it('resolves slot and display alias case-insensitively by bluetoothName', () => {
    expect(findSlotByBluetoothName(sampleConfig, 'b3s-h2000002')).toBe(
      'small_40x60',
    );
    expect(formatPrinterDisplayName('B3S-H1000001', sampleConfig)).toBe(
      '生产区-鲜食大标签',
    );
    expect(formatPrinterDisplayName('B3S-UNBOUND', sampleConfig)).toBe(
      'B3S-UNBOUND',
    );
  });

  it('sorts current-slot bound printer first and flags other-slot printer clearly', () => {
    const decorated = decorateScannedPrinters(
      [
        { name: 'B3S-H1000001', deviceId: 'd1' },
        { name: 'B3S-NEW99999', deviceId: 'd3' },
        { name: 'B3S-H2000002', deviceId: 'd2' },
      ],
      'small_40x60',
      sampleConfig,
    );

    expect(decorated.map((d) => d.name)).toEqual([
      'B3S-H2000002',
      'B3S-NEW99999',
      'B3S-H1000001',
    ]);
    expect(decorated[0].isCurrentSlot).toBe(true);
    expect(decorated[0].displayName).toBe('分装区-补剂小标签');
    expect(decorated[0].badgeText).toBe('当前规格已绑定');
    expect(decorated[1].boundSlot).toBeNull();
    expect(decorated[2].isOtherSlot).toBe(true);
    expect(decorated[2].badgeText).toContain('70×100mm 生产区');

    const warning = buildCrossSlotRebindWarning(decorated[2], 'small_40x60');
    expect(warning).toContain('生产区-鲜食大标签');
    expect(warning).toContain('70×100mm 生产区');
    expect(warning).toContain('40×60mm 分装区');
  });

  it('builds actionable guidance when slot is unbound or unreachable', () => {
    expect(buildSlotConnectGuideText('production_70x100', null)).toContain(
      '70×100mm',
    );
    expect(buildSlotConnectGuideText('small_40x60', sampleConfig)).toContain(
      '分装区-补剂小标签',
    );
  });

  it('releases active Bluetooth connection owned by another subpackage before switching', async () => {
    const disconnectProd = vi.fn();
    registerActivePrinterSession(
      'staff-production',
      'B3S-H1000001',
      disconnectProd,
    );

    // Same owner should not trigger disconnect
    const releasedSame = await releaseOtherPrinterSessions('staff-production');
    expect(releasedSame).toBe(false);
    expect(disconnectProd).not.toHaveBeenCalled();

    // Another subpackage must release previous owner's connection
    const releasedOther = await releaseOtherPrinterSessions(
      'staff-supplement-orders',
    );
    expect(releasedOther).toBe(true);
    expect(disconnectProd).toHaveBeenCalledTimes(1);
    expect(getActivePrinterSession()).toBeNull();

    // Register and unregister cleanly
    const disconnectSupp = vi.fn();
    registerActivePrinterSession(
      'staff-supplement-orders',
      'B3S-H2000002',
      disconnectSupp,
    );
    expect(getActivePrinterSession()?.bluetoothName).toBe('B3S-H2000002');
    unregisterActivePrinterSession('staff-supplement-orders');
    expect(getActivePrinterSession()).toBeNull();
  });
});
