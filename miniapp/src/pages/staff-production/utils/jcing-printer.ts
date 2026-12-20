/**
 * 精臣打印机封装（70×100mm 生产区 · 鲜食成品标签专用）
 * 提供按全店配置自动连接、跨分包蓝牙释放、手动连接与打印功能
 */

import JCAPI from './jcing-sdk/JCAPI';
import { drawProductionLabelWithJCSDK, LabelData } from './label-renderer';
import {
  fetchStoreLabelPrinters,
  isSameBluetoothName,
  registerActivePrinterSession,
  releaseOtherPrinterSessions,
  unregisterActivePrinterSession,
  type LabelPrinterSlotKey,
} from '../../../utils/store-label-printers';

const PRINTER_SLOT: LabelPrinterSlotKey = 'production_70x100';
const OWNER_ID = 'staff-production';
const LABEL_PAPER_WIDTH_MM = 70;
const LABEL_PAPER_HEIGHT_MM = 100;
const SELF_SWITCH_SETTLE_MS = 350;

// 初始化SDK: 设置编译平台为uniapp（必须在SDK使用前调用）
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
      // 忽略单个监听异常
    }
  });
}

export function onDisconnect(listener: () => void): () => void {
  disconnectListeners.add(listener);
  return () => {
    disconnectListeners.delete(listener);
  };
}

/**
 * 获取当前连接的打印机蓝牙原名
 */
export function getConnName(): string {
  const conn = JCAPI.getConnName();
  return conn?.name || currentPrinter?.name || '';
}

/**
 * 检查打印机是否已连接
 */
export function isConnectedPrinter(): boolean {
  return connected;
}

/**
 * 断开打印机连接，立即释放蓝牙占用
 */
export function disconnect(): void {
  const shouldClose = connected || Boolean(currentPrinter);
  connected = false;
  currentPrinter = null;
  unregisterActivePrinterSession(OWNER_ID);
  if (shouldClose) {
    console.log('[JCPrinter] 断开打印机连接，释放蓝牙');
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

    console.log('[JCPrinter] 开始连接打印机:', targetName);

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
          console.log('[JCPrinter] ✓ 连接成功:', targetName);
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
          console.log('[JCPrinter] 蓝牙连接已断开:', targetName);
          emitDisconnect();
        }
      },
    );
  });
}

/**
 * 自动连接全店已配置的「70×100mm 生产区鲜食大标签」打印机
 */
export async function autoConnect(): Promise<boolean> {
  const config = await fetchStoreLabelPrinters({ force: true });
  const target = config[PRINTER_SLOT];
  if (!target?.bluetoothName) return false;

  if (connected && isSameBluetoothName(getConnName(), target.bluetoothName)) {
    return true;
  }

  console.log(
    '[JCPrinter] 尝试自动连接生产区打印机:',
    target.alias,
    target.bluetoothName,
  );

  return openTargetPrinter(target.bluetoothName, {
    silentLoading: true,
    silentToast: true,
  });
}

/**
 * 检查蓝牙适配器状态（仅供诊断使用）
 */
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
        console.error('[JCPrinter] ✗ 获取蓝牙状态失败:', err);
        resolve({
          available: false,
          discovering: false,
          error: err.errMsg || '蓝牙适配器不可用',
        });
      },
    });
  });
}

/**
 * 搜索附近蓝牙打印机
 */
export function scanPrinter(): Promise<any[]> {
  return new Promise((resolve) => {
    uni.showLoading({ title: '搜索中...', mask: true });

    console.log('[JCPrinter] 开始搜索打印机');
    JCAPI.scanedPrinters((printers: any[]) => {
      uni.hideLoading();
      const filtered = (printers || []).filter((p) => {
        const hasName = p?.name && String(p.name).trim() !== '';
        const notUnknown = !p?.name || String(p.name).indexOf('未知') < 0;
        return hasName && notUnknown;
      });
      console.log('[JCPrinter] 过滤后返回', filtered.length, '台可用打印机');
      resolve(filtered);
    });
  });
}

/**
 * 连接指定打印机（内部会先释放其他分包或不同设备的蓝牙占用）
 */
export async function connect(
  printerName: string,
  options?: ConnectPrinterOptions,
): Promise<boolean> {
  return openTargetPrinter(printerName, options);
}

/**
 * 打印标签（精臣SDK完整流程）
 */
export async function printLabel(
  labelData: LabelData,
  component: any,
  count: number = 1,
): Promise<void> {
  if (!connected) {
    throw new Error('打印机未连接');
  }
  console.log('[JCPrinter] 开始打印任务,份数:', count);
  return new Promise((resolve, reject) => {
    let completed = false;
    let jobStarted = false;
    const timeoutId = setTimeout(() => {
      if (!completed) {
        completed = true;
        if (jobStarted) {
          console.warn(
            '[JCPrinter] 打印回调超时,但任务可能已完成(打印机已出纸)',
          );
          resolve();
        } else {
          console.error(
            '[JCPrinter] 打印任务启动失败（startJob回调未触发），SDK可能处于忙状态',
          );
          reject(new Error('SDK忙:打印任务启动失败,请稍后重试'));
        }
      }
    }, 5000);
    JCAPI.startJob(1, 3, count, () => {
      jobStarted = true;
      drawProductionLabelWithJCSDK('labelCanvas', component, labelData, () => {
        JCAPI.print(
          count,
          () => {
            if (!completed) {
              completed = true;
              clearTimeout(timeoutId);
              resolve();
            }
          },
          (error: any) => {
            if (!completed) {
              completed = true;
              clearTimeout(timeoutId);
              reject(error);
            }
          },
        );
      }).catch((error) => {
        if (!completed) {
          completed = true;
          clearTimeout(timeoutId);
          reject(error);
        }
      });
    });
  });
}

/**
 * 使用后端生成的图片打印标签（70×100mm）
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
    console.error('[JCPrinter] Canvas参数缺失，无法使用canvas绘制流程');
    throw new Error('Canvas参数缺失，请刷新页面后重试');
  }

  return new Promise((resolve, reject) => {
    let completed = false;

    const timeoutId = setTimeout(() => {
      if (!completed) {
        completed = true;
        console.warn('[JCPrinter] 打印任务超时');
        resolve();
      }
    }, 20000);

    const fs = uni.getFileSystemManager();
    const tempFilePath = `${wx.env.USER_DATA_PATH}/label_${Date.now()}.png`;

    try {
      const buffer = uni.base64ToArrayBuffer(imageBase64);
      fs.writeFileSync(tempFilePath, buffer, 'binary');
    } catch (err) {
      console.error('[JCPrinter] 保存临时文件失败:', err);
      clearTimeout(timeoutId);
      reject(new Error('保存图片文件失败'));
      return;
    }

    JCAPI.startJob(1, 3, count, () => {
      JCAPI.startDrawLabel(canvasId, component, LABEL_PAPER_WIDTH_MM, LABEL_PAPER_HEIGHT_MM, 0, null);
      JCAPI.drawImage(tempFilePath, 0, 0, LABEL_PAPER_WIDTH_MM, LABEL_PAPER_HEIGHT_MM, 0);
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

const productionJcPrinter = {
  autoConnect,
  checkBluetoothState,
  scanPrinter,
  connect,
  printLabel,
  printLabelFromImage,
  disconnect,
  getConnName,
  isConnectedPrinter,
  onDisconnect,
};

export default productionJcPrinter;
