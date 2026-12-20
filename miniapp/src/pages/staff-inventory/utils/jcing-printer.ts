/**
 * 精臣蓝牙标签机（40×60mm 小号热敏纸）分包内封装，供盘点/库房找货标签使用。
 *
 * 与补剂订单分包共用全店「small_40x60」规格槽位配置（存后端，全店手机同步），
 * 且放在 staff-inventory 分包内，不增加主包体积。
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
const OWNER_ID = 'staff-inventory';
const LABEL_PAPER_WIDTH_MM = 40;
const LABEL_PAPER_HEIGHT_MM = 60;
const SELF_SWITCH_SETTLE_MS = 350;

JCAPI.setBuildPlatform('uniapp');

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
      // ignore listener errors
    }
  });
}

export function onDisconnect(listener: () => void): () => void {
  disconnectListeners.add(listener);
  return () => {
    disconnectListeners.delete(listener);
  };
}

export async function autoConnect(): Promise<boolean> {
  const config = await fetchStoreLabelPrinters({ force: true });
  const target = config[PRINTER_SLOT];
  if (!target?.bluetoothName) return false;

  if (connected && isSameBluetoothName(getConnName(), target.bluetoothName)) {
    return true;
  }

  return openTargetPrinter(target.bluetoothName, {
    silentLoading: true,
    silentToast: true,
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
          console.error('[InventoryJCPrinter] 连接失败:', targetName, error);
          resolve(false);
        } else if (wasConnected) {
          emitDisconnect();
        }
      },
    );
  });
}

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
    const tempFilePath = `${wx.env.USER_DATA_PATH}/inv_label_${Date.now()}.png`;

    try {
      const buffer = uni.base64ToArrayBuffer(imageBase64);
      fs.writeFileSync(tempFilePath, buffer, 'binary');
    } catch (err) {
      clearTimeout(timeoutId);
      console.error('[InventoryJCPrinter] 保存临时文件失败:', err);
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
              // ignore cleanup errors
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
              // ignore cleanup errors
            }
            resolve();
          }
        }, 5000);
      });
    });
  });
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
      console.warn('[InventoryJCPrinter] 关闭蓝牙连接异常:', err);
    }
    emitDisconnect();
  }
}

export function getConnName(): string {
  const conn = JCAPI.getConnName();
  return conn?.name || currentPrinter?.name || '';
}

export function isConnectedPrinter(): boolean {
  return connected;
}

const inventoryJcPrinter = {
  autoConnect,
  scanPrinter,
  connect,
  printLabelFromImage,
  disconnect,
  getConnName,
  isConnectedPrinter,
  onDisconnect,
};

export default inventoryJcPrinter;
