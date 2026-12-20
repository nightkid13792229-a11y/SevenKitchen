/**
 * 精臣蓝牙标签机（40×60mm 小号热敏纸）分包内封装，供盘点/库房找货标签使用。
 *
 * 与补剂订单分包共享同一份本地已连打印机缓存（jc_printer_info），
 * 且放在 staff-inventory 分包内，不增加主包体积。
 */

import JCAPI from './jcing-sdk/JCAPI';

const PRINTER_STORAGE_KEY = 'jc_printer_info';
const LABEL_PAPER_WIDTH_MM = 40;
const LABEL_PAPER_HEIGHT_MM = 60;

JCAPI.setBuildPlatform('uniapp');

export interface PrinterInfo {
  name: string;
  deviceId: string;
  connectedAt: string;
}

let connected = false;
let currentPrinter: PrinterInfo | null = null;

function savePrinter(printer: PrinterInfo): void {
  try {
    uni.setStorageSync(PRINTER_STORAGE_KEY, JSON.stringify(printer));
  } catch (error) {
    console.error('[InventoryJCPrinter] 保存打印机信息失败:', error);
  }
}

function getSavedPrinter(): PrinterInfo | null {
  try {
    const data = uni.getStorageSync(PRINTER_STORAGE_KEY);
    return data ? JSON.parse(data) : null;
  } catch (error) {
    console.error('[InventoryJCPrinter] 读取打印机信息失败:', error);
    return null;
  }
}

function clearSavedPrinter(): void {
  try {
    uni.removeStorageSync(PRINTER_STORAGE_KEY);
  } catch (error) {
    console.error('[InventoryJCPrinter] 清除打印机信息失败:', error);
  }
}

export async function autoConnect(): Promise<boolean> {
  const saved = getSavedPrinter();
  if (!saved) return false;

  return new Promise((resolve) => {
    JCAPI.openPrinter(
      saved.name,
      () => {
        connected = true;
        currentPrinter = saved;
        resolve(true);
      },
      () => {
        clearSavedPrinter();
        connected = false;
        currentPrinter = null;
        resolve(false);
      },
    );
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

export async function connect(printerName: string): Promise<boolean> {
  return new Promise((resolve) => {
    uni.showLoading({ title: '连接中...', mask: true });
    JCAPI.openPrinter(
      printerName,
      () => {
        connected = true;
        currentPrinter = {
          name: printerName,
          deviceId: '',
          connectedAt: new Date().toISOString(),
        };
        savePrinter(currentPrinter);
        uni.hideLoading();
        uni.showToast({ title: '连接成功', icon: 'success' });
        resolve(true);
      },
      (error?: any) => {
        connected = false;
        currentPrinter = null;
        uni.hideLoading();
        console.error('[InventoryJCPrinter] 连接失败:', printerName, error);
        resolve(false);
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
  JCAPI.closePrinter();
  connected = false;
  currentPrinter = null;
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
};

export default inventoryJcPrinter;
