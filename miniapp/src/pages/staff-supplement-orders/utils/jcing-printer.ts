/**
 * 精臣打印机的分包内精简副本（40×60mm 补剂分装区 · 补剂标签专用）。
 *
 * 与主包解耦：精臣 SDK（180KB+）保留在本分包内，不增加主包体积；
 * 全店共享打印机配置与跨分包蓝牙释放统一由 utils/store-label-printers 管理。
 */

import JCAPI from './jcing-sdk/JCAPI';
import {
  fetchStoreLabelPrinters,
  isSameBluetoothName,
  registerActivePrinterSession,
  releaseOtherPrinterSessions,
  unregisterActivePrinterSession,
  type LabelPrinterSlotKey,
} from '../../../utils/store-label-printers';

const PRINTER_SLOT: LabelPrinterSlotKey = 'small_40x60';
const OWNER_ID = 'staff-supplement-orders';
const LABEL_PAPER_WIDTH_MM = 40;
const LABEL_PAPER_HEIGHT_MM = 60;
const SELF_SWITCH_SETTLE_MS = 350;

JCAPI.setBuildPlatform('uniapp');
console.log('[JCPrinter] SDK已初始化,编译平台: uniapp');

export interface PrinterInfo {
  name: string;
  deviceId: string;
  connectedAt: string;
}

export interface ConnectPrinterOptions {
  silentLoading?: boolean;
  silentToast?: boolean;
}

let connected = false;
let currentPrinter: PrinterInfo | null = null;
const disconnectListeners = new Set<() => void>();

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function emitDisconnect(): void {
  disconnectListeners.forEach((listener) => {
    try {
      listener();
    } catch {
      // 忽略监听异常
    }
  });
}

export function onDisconnect(listener: () => void): () => void {
  disconnectListeners.add(listener);
  return () => {
    disconnectListeners.delete(listener);
  };
}

export function getConnName(): string {
  const conn = JCAPI.getConnName();
  return conn?.name || currentPrinter?.name || '';
}

export function isConnectedPrinter(): boolean {
  return connected;
}

export function disconnect(): void {
  const shouldClose = connected || Boolean(currentPrinter);
  connected = false;
  currentPrinter = null;
  unregisterActivePrinterSession(OWNER_ID);
  if (shouldClose) {
    try {
      JCAPI.closePrinter();
    } catch (err) {
      console.warn('[JCPrinter] 关闭蓝牙连接异常:', err);
    }
    emitDisconnect();
  }
}

async function openTargetPrinter(
  printerName: string,
  options?: ConnectPrinterOptions,
): Promise<boolean> {
  const targetName = String(printerName || '').trim();
  if (!targetName) return false;

  if (connected && isSameBluetoothName(getConnName(), targetName)) {
    return true;
  }

  await releaseOtherPrinterSessions(OWNER_ID);

  if (connected) {
    disconnect();
    await delay(SELF_SWITCH_SETTLE_MS);
  }

  return new Promise((resolve) => {
    let settled = false;
    if (!options?.silentLoading) {
      uni.showLoading({ title: '连接中...', mask: true });
    }

    JCAPI.openPrinter(
      targetName,
      () => {
        connected = true;
        currentPrinter = {
          name: targetName,
          deviceId: '',
          connectedAt: new Date().toISOString(),
        };
        registerActivePrinterSession(OWNER_ID, targetName, () => {
          disconnect();
        });
        if (!settled) {
          settled = true;
          if (!options?.silentLoading) {
            uni.hideLoading();
          }
          if (!options?.silentToast) {
            uni.showToast({ title: '连接成功', icon: 'success' });
          }
          resolve(true);
        }
      },
      (error?: any) => {
        const wasConnected = connected;
        connected = false;
        currentPrinter = null;
        unregisterActivePrinterSession(OWNER_ID);
        if (!settled) {
          settled = true;
          if (!options?.silentLoading) {
            uni.hideLoading();
          }
          console.error('[JCPrinter] ✗ 连接失败:', targetName, error);
          resolve(false);
        } else if (wasConnected) {
          emitDisconnect();
        }
      },
    );
  });
}

/**
 * 自动连接全店已配置的「40×60mm 补剂/盘点小标签」打印机
 */
export async function autoConnect(): Promise<boolean> {
  const config = await fetchStoreLabelPrinters({ force: true });
  const target = config[PRINTER_SLOT];
  if (!target?.bluetoothName) return false;

  if (connected && isSameBluetoothName(getConnName(), target.bluetoothName)) {
    return true;
  }

  console.log(
    '[JCPrinter] 尝试自动连接40×60mm小标签打印机:',
    target.alias,
    target.bluetoothName,
  );

  return openTargetPrinter(target.bluetoothName, {
    silentLoading: true,
    silentToast: true,
  });
}

export async function checkBluetoothState(): Promise<{
  available: boolean;
  discovering: boolean;
  error?: string;
}> {
  return new Promise((resolve) => {
    uni.getBluetoothAdapterState({
      success: (res) => {
        resolve({
          available: res.available,
          discovering: res.discovering,
        });
      },
      fail: (err) => {
        resolve({
          available: false,
          discovering: false,
          error: err.errMsg || '蓝牙适配器不可用',
        });
      },
    });
  });
}

export function scanPrinter(): Promise<any[]> {
  return new Promise((resolve) => {
    uni.showLoading({ title: '搜索中...', mask: true });
    JCAPI.scanedPrinters((printers: any[]) => {
      uni.hideLoading();
      const filtered = (printers || []).filter((p) => {
        const hasName = p?.name && String(p.name).trim() !== '';
        const notUnknown = !p?.name || String(p.name).indexOf('未知') < 0;
        return hasName && notUnknown;
      });
      resolve(filtered);
    });
  });
}

export async function connect(
  printerName: string,
  options?: ConnectPrinterOptions,
): Promise<boolean> {
  return openTargetPrinter(printerName, options);
}

/**
 * 使用后端生成的图片打印标签（40×60mm）
 */
export async function printLabelFromImage(
  imageBase64: string,
  count: number = 1,
  canvasId?: string,
  component?: any,
): Promise<void> {
  if (!connected) {
    throw new Error('打印机未连接');
  }

  if (!canvasId || !component) {
    throw new Error('Canvas参数缺失，请刷新页面后重试');
  }

  return new Promise((resolve, reject) => {
    let completed = false;

    const timeoutId = setTimeout(() => {
      if (!completed) {
        completed = true;
        resolve();
      }
    }, 20000);

    const fs = uni.getFileSystemManager();
    const tempFilePath = `${wx.env.USER_DATA_PATH}/label_${Date.now()}.png`;

    try {
      const buffer = uni.base64ToArrayBuffer(imageBase64);
      fs.writeFileSync(tempFilePath, buffer, 'binary');
    } catch (err) {
      clearTimeout(timeoutId);
      reject(new Error('保存图片文件失败'));
      return;
    }

    JCAPI.startJob(1, 3, count, () => {
      JCAPI.startDrawLabel(
        canvasId,
        component,
        LABEL_PAPER_WIDTH_MM,
        LABEL_PAPER_HEIGHT_MM,
        0,
        null,
      );
      JCAPI.drawImage(
        tempFilePath,
        0,
        0,
        LABEL_PAPER_WIDTH_MM,
        LABEL_PAPER_HEIGHT_MM,
        0,
      );
      JCAPI.endDrawLabel(() => {
        JCAPI.print(count, () => {
          if (!completed) {
            completed = true;
            clearTimeout(timeoutId);
            try {
              fs.unlinkSync(tempFilePath);
            } catch {
              // ignore
            }
            resolve();
          }
        });

        setTimeout(() => {
          if (!completed) {
            completed = true;
            clearTimeout(timeoutId);
            try {
              fs.unlinkSync(tempFilePath);
            } catch {
              // ignore
            }
            resolve();
          }
        }, 5000);
      });
    });
  });
}

const supplementJcPrinter = {
  autoConnect,
  checkBluetoothState,
  scanPrinter,
  connect,
  printLabelFromImage,
  disconnect,
  getConnName,
  isConnectedPrinter,
  onDisconnect,
};

export default supplementJcPrinter;
