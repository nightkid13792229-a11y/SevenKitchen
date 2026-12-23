import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  formatJcSdkError,
  inspectLabelCanvasPixels,
  JC_BUILD_PLATFORM_UNI,
  printImageWithJCSDK,
  type JcApiLike,
} from './jcing-print-image';

function makeValidLabelPixels(width: number, height: number): Uint8ClampedArray {
  const arr = new Uint8ClampedArray(width * height * 4);
  arr.fill(255); // opaque white background
  // Add a dark text pixel near the top-left
  arr[0] = 0;
  arr[1] = 0;
  arr[2] = 0;
  arr[3] = 255;
  return arr;
}

describe('jcing-print-image unified printing engine', () => {
  const unlinkSync = vi.fn();
  const writeFileSync = vi.fn();
  const createCanvasContext = vi.fn();
  const canvasGetImageData = vi.fn();
  const getImageInfo = vi.fn();

  beforeEach(() => {
    vi.useFakeTimers();
    unlinkSync.mockReset();
    writeFileSync.mockReset();
    createCanvasContext.mockReset();
    canvasGetImageData.mockReset();
    getImageInfo.mockReset();

    getImageInfo.mockImplementation(({ src, success }: any) => {
      success?.({ path: src });
    });

    createCanvasContext.mockImplementation(() => ({
      setFillStyle: vi.fn(),
      fillRect: vi.fn(),
      drawImage: vi.fn(),
      draw: (_reserve: boolean, cb?: () => void) => cb?.(),
    }));

    (globalThis as any).wx = { env: { USER_DATA_PATH: '/usr' } };
    (globalThis as any).uni = {
      getFileSystemManager: () => ({ writeFileSync, unlinkSync }),
      base64ToArrayBuffer: () => new ArrayBuffer(8),
      getImageInfo,
      createCanvasContext,
      canvasGetImageData,
    };
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('uses exact SDK Uni build platform constant and formats SDK error objects cleanly', () => {
    expect(JC_BUILD_PLATFORM_UNI).toBe('Uni环境编译');
    expect(formatJcSdkError({ errCode: 0xff08, msg: '缺纸' })).toBe('缺纸');
    expect(formatJcSdkError({ errMsg: 'canvasGetImageData:fail' })).toBe(
      'canvasGetImageData:fail',
    );
  });

  it('detects empty (all-zero) and blank-white (no ink) canvas reads', () => {
    const empty = new Uint8ClampedArray(16);
    expect(inspectLabelCanvasPixels(empty, 16).valid).toBe(false);

    const allWhite = new Uint8ClampedArray(16).fill(255);
    expect(inspectLabelCanvasPixels(allWhite, 16).valid).toBe(false);

    const valid = makeValidLabelPixels(2, 2);
    expect(inspectLabelCanvasPixels(valid, 16).valid).toBe(true);
  });

  it('falls back to component.$scope when page-level read fails and resolves only after printer confirms printed count', async () => {
    let countCb: ((info: { count?: number }) => void) | null = null;
    const pixels = makeValidLabelPixels(320, 480);

    canvasGetImageData
      .mockImplementationOnce(({ fail }: any) => {
        fail?.({ errMsg: 'canvasGetImageData:fail canvas is empty' });
      })
      .mockImplementationOnce(({ success }: any) => {
        success?.({ width: 320, height: 480, data: pixels });
      });

    const printImageData = vi.fn();
    const jcApi: JcApiLike = {
      getConnName: () => ({ name: 'B3S_P-IC05070774' }),
      getMultiple: () => 8,
      didReadPrintCountInfo: (cb) => {
        countCb = cb;
      },
      didReadPrintErrorInfo: vi.fn(),
      startJob: (_gap, _dark, _count, cb) => cb(),
      printImageData,
    };

    let resolved = false;
    const promise = printImageWithJCSDK({
      jcApi,
      imageBase64: 'AAAA',
      count: 2,
      widthMm: 40,
      heightMm: 60,
      canvasId: 'stocktakeLabelCanvas',
      component: { $scope: { id: 'native-scope' } },
      finishSettleMs: 100,
    }).then(() => {
      resolved = true;
    });

    await vi.advanceTimersByTimeAsync(500);
    expect(printImageData).toHaveBeenCalledTimes(1);
    expect(printImageData).toHaveBeenCalledWith(
      2,
      320,
      480,
      pixels,
      expect.any(Function),
    );
    // Must NOT resolve before printer confirms 2 printed pages
    expect(resolved).toBe(false);

    countCb?.({ count: 1 });
    await vi.advanceTimersByTimeAsync(500);
    expect(resolved).toBe(false);

    countCb?.({ count: 2 });
    await vi.advanceTimersByTimeAsync(150);
    await promise;
    expect(resolved).toBe(true);
    expect(unlinkSync).toHaveBeenCalledTimes(1);
  });

  it('rejects immediately with printer Chinese error (never fake-succeeds) when printer reports out-of-paper', async () => {
    let errorCb: ((err: any) => void) | null = null;
    const pixels = makeValidLabelPixels(560, 800);
    canvasGetImageData.mockImplementation(({ success }: any) => {
      success?.({ width: 560, height: 800, data: pixels });
    });

    const jcApi: JcApiLike = {
      getConnName: () => ({ name: 'B3S_P-H205012021' }),
      getMultiple: () => 8,
      didReadPrintCountInfo: vi.fn(),
      didReadPrintErrorInfo: (cb) => {
        errorCb = cb;
      },
      startJob: (_gap, _dark, _count, cb) => {
        cb();
        setTimeout(() => errorCb?.({ errCode: 0xff08, msg: '缺纸' }), 50);
      },
      printImageData: vi.fn(),
    };

    const promise = printImageWithJCSDK({
      jcApi,
      imageBase64: 'AAAA',
      count: 1,
      widthMm: 70,
      heightMm: 100,
      canvasId: 'labelCanvas',
    });
    const expectation = expect(promise).rejects.toThrow('打印机报错：缺纸');

    await vi.advanceTimersByTimeAsync(500);
    await expectation;
  });

  it('rejects before startJob if canvas fails to read pixels, preventing stuck startJobFlag', async () => {
    canvasGetImageData.mockImplementation(({ fail }: any) => {
      fail?.({ errMsg: 'canvasGetImageData:fail empty' });
    });

    const startJob = vi.fn();
    const jcApi: JcApiLike = {
      getConnName: () => ({ name: 'B3S_P-IC05070774' }),
      getMultiple: () => 8,
      startJob,
      printImageData: vi.fn(),
    };

    const promise = printImageWithJCSDK({
      jcApi,
      imageBase64: 'AAAA',
      count: 1,
      widthMm: 40,
      heightMm: 60,
      canvasId: 'stocktakeLabelCanvas',
    });
    const expectation = expect(promise).rejects.toThrow('画布读取图片失败');

    await vi.advanceTimersByTimeAsync(500);
    await expectation;
    expect(startJob).not.toHaveBeenCalled();
  });

  it('rejects on timeout instead of fake-resolving when printer never confirms paper output', async () => {
    const pixels = makeValidLabelPixels(320, 480);
    canvasGetImageData.mockImplementation(({ success }: any) => {
      success?.({ width: 320, height: 480, data: pixels });
    });

    const cancelPrint = vi.fn();
    const jcApi: JcApiLike = {
      getConnName: () => ({ name: 'B3S_P-IC05070774' }),
      getMultiple: () => 8,
      didReadPrintCountInfo: vi.fn(),
      didReadPrintErrorInfo: vi.fn(),
      cancelPrint,
      startJob: (_gap, _dark, _count, cb) => cb(),
      printImageData: vi.fn(),
    };

    const promise = printImageWithJCSDK({
      jcApi,
      imageBase64: 'AAAA',
      count: 1,
      widthMm: 40,
      heightMm: 60,
      canvasId: 'stocktakeLabelCanvas',
      printTimeoutMs: 2000,
    });
    const expectation = expect(promise).rejects.toThrow('打印超时');

    await vi.advanceTimersByTimeAsync(2500);
    await expectation;
    expect(cancelPrint).toHaveBeenCalledTimes(1);
  });

  it('rejects immediately when underlying BLE connection handle is already gone', async () => {
    const jcApi: JcApiLike = {
      getConnName: () => null,
      startJob: vi.fn(),
      printImageData: vi.fn(),
    };

    await expect(
      printImageWithJCSDK({
        jcApi,
        imageBase64: 'AAAA',
        count: 1,
        widthMm: 40,
        heightMm: 60,
        canvasId: 'stocktakeLabelCanvas',
      }),
    ).rejects.toThrow('打印机未连接');
  });

  it('caps cutByteSize to negotiated Android BLE MTU - 3 before sending image packets', async () => {
    let countCb: ((info: { count?: number }) => void) | null = null;
    const pixels = makeValidLabelPixels(320, 480);
    canvasGetImageData.mockImplementation(({ success }: any) => {
      success?.({ width: 320, height: 480, data: pixels });
    });

    const setBLEMTU = vi.fn(({ complete }: any) => complete?.());
    const getBLEMTU = vi.fn(({ success }: any) => success?.({ mtu: 23 }));
    (globalThis as any).wx = {
      env: { USER_DATA_PATH: '/usr' },
      setBLEMTU,
      getBLEMTU,
    };

    const capCutByteSize = vi.fn();
    const jcApi: JcApiLike = {
      getConnName: () => ({ name: 'B3S_P-IC05070774' }),
      getMultiple: () => 8,
      getDebugDiagnostics: () => ({
        platform: 'android',
        agreement: 3,
        protoVer: 0x200,
        cutByteSize: 220,
        zipMode: 'raw',
        printerClass: 'QB3SPPrinter',
        deviceId: 'AA:BB:CC:DD:EE:FF',
      }),
      capCutByteSize,
      didReadPrintCountInfo: (cb) => {
        countCb = cb;
      },
      didReadPrintErrorInfo: vi.fn(),
      startJob: (_gap, _dark, _count, cb) => {
        cb();
        setTimeout(() => countCb?.({ count: 1 }), 20);
      },
      printImageData: vi.fn(),
    };

    const promise = printImageWithJCSDK({
      jcApi,
      imageBase64: 'AAAA',
      count: 1,
      widthMm: 40,
      heightMm: 60,
      canvasId: 'stocktakeLabelCanvas',
      finishSettleMs: 50,
    });

    await vi.advanceTimersByTimeAsync(500);
    await promise;
    expect(setBLEMTU).toHaveBeenCalledTimes(1);
    expect(getBLEMTU).toHaveBeenCalledTimes(1);
    expect(capCutByteSize).toHaveBeenCalledWith(20);
  });
});
