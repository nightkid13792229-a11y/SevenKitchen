/**
 * 精臣蓝牙热敏打印机（40×60mm & 70×100mm）统一图片打印核心（轻量纯逻辑，不含 SDK 源码，不增大主包体积）。
 *
 * 解决历史上三处打印封装共有的「假成功不出纸」三大根因：
 * 1. 此前调用 JCAPI.setBuildPlatform('uniapp')（SDK 实际认的是 'Uni环境编译'），导致回退到原生
 *    wx.canvasGetImageData(..., vue3Proxy) 且 fail 回调为空函数，画布读像素静默失败；
 * 2. 此前未监听 JCAPI.didReadPrintErrorInfo（缺纸/盒盖打开/纸张错误等）与 JCAPI.didReadPrintCountInfo（真实出纸张数）；
 * 3. 此前内置 5 秒/20 秒超时直接 resolve()，导致 0 字节发出也弹出「已打印成功」。
 *
 * 新流程：
 * 1. 先检查底层蓝牙连接句柄（JCAPI.getConnName()）仍然有效；
 * 2. 将 base64 PNG 写入本地临时文件并在隐藏画布绘制、读取并校验非空 RGBA 像素（支持 Page 原生 / $scope / proxy 三级兜底）；
 *    画布阶段若失败直接报错，不碰 startJob，避免打印机 startJobFlag 卡死；
 * 3. 注册真实打印机报错与出纸张数回执，调用 startJob + printImageData，仅在收到打印机固件确认
 *    printedCount >= count 后（再留 350ms 给 0xF3/0xF4 结束帧释放 startJobFlag）才视为成功。
 */

export const JC_BUILD_PLATFORM_UNI = 'Uni环境编译';

export interface JcSdkDebugDiagnostics {
  platform?: string;
  agreement?: number | null;
  protoVer?: number | null;
  printerType?: number | null;
  sVer?: string;
  hVer?: string;
  cutByteSize?: number | null;
  maxCacheRows?: number | null;
  maxOnceSendRows?: number | null;
  needCMD?: number | null;
  chunkIndex?: number | null;
  chunkTotal?: number | null;
  pktIndex?: number | null;
  printErrorCode?: number | null;
  zipMode?: string;
  printerClass?: string;
  deviceId?: string;
}

export interface JcApiLike {
  getConnName?: () => { name?: string } | null | undefined;
  getMultiple?: () => number;
  getDebugDiagnostics?: () => JcSdkDebugDiagnostics;
  capCutByteSize?: (maxBytes: number) => void;
  startJob: (
    gapType: number,
    darkness: number,
    totalCount: number,
    callback: () => void,
  ) => void;
  printImageData: (
    onePageCount: number,
    dataW: number,
    dataH: number,
    dataArray: Uint8ClampedArray | number[],
    callback: () => void,
    optionPara?: any,
  ) => void;
  didReadPrintCountInfo?: (
    callback: ((info: { count?: number; tid?: string }) => void) | null,
  ) => void;
  didReadPrintErrorInfo?: (
    callback: ((err: any) => void) | null,
  ) => void;
  cancelPrint?: (callback?: () => void) => void;
}

export interface PrintImageWithJCSDKParams {
  jcApi: JcApiLike;
  imageBase64: string;
  count?: number;
  widthMm: number;
  heightMm: number;
  canvasId?: string;
  component?: any;
  tempFilePrefix?: string;
  gapType?: number;
  darkness?: number;
  startJobTimeoutMs?: number;
  printTimeoutMs?: number;
  finishSettleMs?: number;
  onDisconnect?: (listener: () => void) => () => void;
  logPrefix?: string;
}

export interface PixelInspectionResult {
  valid: boolean;
  hasOpaquePixel: boolean;
  hasDarkInkPixel: boolean;
  reason?: string;
}

export function formatJcSdkError(err: unknown): string {
  if (!err) return '打印异常';
  if (typeof err === 'string') return err.trim() || '打印异常';
  if (err instanceof Error) return err.message || '打印异常';
  const obj = err as { msg?: unknown; message?: unknown; errMsg?: unknown; errCode?: unknown };
  if (typeof obj.msg === 'string' && obj.msg.trim()) return obj.msg.trim();
  if (typeof obj.message === 'string' && obj.message.trim()) return obj.message.trim();
  if (typeof obj.errMsg === 'string' && obj.errMsg.trim()) return obj.errMsg.trim();
  if (obj.errCode !== undefined) return `错误码 ${String(obj.errCode)}`;
  return '打印异常';
}

/**
 * 抽样校验从画布读出的 RGBA 像素是否真实包含标签内容：
 * - 全为 0（透明）：画布未绑定或未渲染
 * - 全为纯白（255,255,255,255）：背景刷白成功，但 drawImage 未把标签图画上去
 */
export function inspectLabelCanvasPixels(
  data: Uint8ClampedArray | number[] | null | undefined,
  expectedLength: number,
): PixelInspectionResult {
  if (!data || data.length < expectedLength || expectedLength <= 0) {
    return {
      valid: false,
      hasOpaquePixel: false,
      hasDarkInkPixel: false,
      reason: '画布像素长度不足',
    };
  }

  let hasOpaquePixel = false;
  let hasDarkInkPixel = false;
  // 按 16 像素步进抽样（320x480 约检 9600 点，耗时 <1ms）；遇到边界点也覆盖首尾
  const totalPixels = Math.floor(expectedLength / 4);
  const stepPixels = totalPixels > 20000 ? 16 : 4;

  for (let p = 0; p < totalPixels; p += stepPixels) {
    const idx = p * 4;
    const r = data[idx];
    const g = data[idx + 1];
    const b = data[idx + 2];
    const a = data[idx + 3];
    if (a > 0) {
      hasOpaquePixel = true;
      if (r < 245 || g < 245 || b < 245) {
        hasDarkInkPixel = true;
        break;
      }
    }
  }

  // 若粗步进没扫到墨点（极简小字标签），再全量精扫一次避免误判
  if (hasOpaquePixel && !hasDarkInkPixel && stepPixels > 1) {
    for (let p = 0; p < totalPixels; p += 1) {
      const idx = p * 4;
      const a = data[idx + 3];
      if (a > 0 && (data[idx] < 245 || data[idx + 1] < 245 || data[idx + 2] < 245)) {
        hasDarkInkPixel = true;
        break;
      }
    }
  }

  if (!hasOpaquePixel) {
    return {
      valid: false,
      hasOpaquePixel: false,
      hasDarkInkPixel: false,
      reason: '画布像素为空（未命中页面画布）',
    };
  }
  if (!hasDarkInkPixel) {
    return {
      valid: false,
      hasOpaquePixel: true,
      hasDarkInkPixel: false,
      reason: '画布仅有纯白背景（图片未成功绘制）',
    };
  }
  return {
    valid: true,
    hasOpaquePixel: true,
    hasDarkInkPixel: true,
  };
}

function buildCanvasTargetCandidates(component: any): Array<any> {
  const candidates: Array<any> = [undefined];
  const scope = component?.$scope;
  if (scope && !candidates.includes(scope)) {
    candidates.push(scope);
  }
  if (component && !candidates.includes(component)) {
    candidates.push(component);
  }
  return candidates;
}

function preloadLocalImagePath(filePath: string): Promise<string> {
  return new Promise((resolve) => {
    if (typeof uni === 'undefined' || typeof uni.getImageInfo !== 'function') {
      resolve(filePath);
      return;
    }
    uni.getImageInfo({
      src: filePath,
      success: (info: any) => {
        resolve(info?.path || filePath);
      },
      fail: () => {
        resolve(filePath);
      },
    });
  });
}

function drawAndReadCanvasOnce(
  canvasId: string,
  drawablePath: string,
  widthPx: number,
  heightPx: number,
  target: any,
): Promise<{ width: number; height: number; data: Uint8ClampedArray | number[] }> {
  return new Promise((resolve, reject) => {
    const ctx =
      target !== undefined
        ? uni.createCanvasContext(canvasId, target)
        : uni.createCanvasContext(canvasId);
    if (!ctx) {
      reject(new Error('无法创建画布上下文'));
      return;
    }

    ctx.setFillStyle('#ffffff');
    ctx.fillRect(0, 0, widthPx, heightPx);
    ctx.drawImage(drawablePath, 0, 0, widthPx, heightPx);

    let readTriggered = false;
    const triggerRead = () => {
      if (readTriggered) return;
      readTriggered = true;
      const opts = {
        canvasId,
        x: 0,
        y: 0,
        width: widthPx,
        height: heightPx,
        success: (res: any) => {
          const expectedLen = widthPx * heightPx * 4;
          const check = inspectLabelCanvasPixels(res?.data, expectedLen);
          if (!check.valid) {
            reject(new Error(check.reason || '画布读取内容异常'));
            return;
          }
          resolve({
            width: Number(res?.width) || widthPx,
            height: Number(res?.height) || heightPx,
            data: res.data,
          });
        },
        fail: (err: any) => {
          reject(new Error(formatJcSdkError(err)));
        },
      };

      if (target !== undefined) {
        (uni.canvasGetImageData as any)(opts, target);
      } else {
        (uni.canvasGetImageData as any)(opts);
      }
    };

    const drawGuardTimer = setTimeout(triggerRead, 3000);
    ctx.draw(false, () => {
      clearTimeout(drawGuardTimer);
      setTimeout(triggerRead, 150);
    });
  });
}

async function renderImageToPixelData(
  canvasId: string,
  filePath: string,
  widthPx: number,
  heightPx: number,
  component: any,
  logPrefix: string,
): Promise<{ width: number; height: number; data: Uint8ClampedArray | number[] }> {
  const drawablePath = await preloadLocalImagePath(filePath);
  const candidates = buildCanvasTargetCandidates(component);
  let lastError = '未知画布异常';

  for (let i = 0; i < candidates.length; i += 1) {
    try {
      return await drawAndReadCanvasOnce(
        canvasId,
        drawablePath,
        widthPx,
        heightPx,
        candidates[i],
      );
    } catch (err: any) {
      lastError = err?.message || formatJcSdkError(err);
      console.warn(
        `${logPrefix} 画布读取尝试 ${i + 1}/${candidates.length} 失败:`,
        lastError,
      );
    }
  }

  throw new Error(`画布读取图片失败：${lastError}`);
}

async function syncAndroidBleMtuAndCapChunk(
  jcApi: JcApiLike,
  logPrefix: string,
): Promise<{ negotiatedMtu: number | null; safeCutByteSize: number | null }> {
  const diag = jcApi.getDebugDiagnostics?.();
  if (!diag || diag.platform !== 'android' || !diag.deviceId) {
    return { negotiatedMtu: null, safeCutByteSize: null };
  }
  const wxRuntime = typeof wx !== 'undefined' ? (wx as any) : null;
  if (!wxRuntime) {
    return { negotiatedMtu: null, safeCutByteSize: null };
  }

  // 在服务与特征值均已就绪后重新协商一次 MTU（避开连接瞬间与 getBLEDeviceServices 的竞态失败）
  if (typeof wxRuntime.setBLEMTU === 'function') {
    await new Promise<void>((resolve) => {
      let done = false;
      const timer = setTimeout(() => {
        if (!done) {
          done = true;
          resolve();
        }
      }, 1500);
      try {
        wxRuntime.setBLEMTU({
          deviceId: diag.deviceId,
          mtu: 240,
          complete: () => {
            if (!done) {
              done = true;
              clearTimeout(timer);
              resolve();
            }
          },
        });
      } catch {
        clearTimeout(timer);
        if (!done) {
          done = true;
          resolve();
        }
      }
    });
  }

  let negotiatedMtu: number | null = null;
  if (typeof wxRuntime.getBLEMTU === 'function') {
    negotiatedMtu = await new Promise<number | null>((resolve) => {
      let done = false;
      const timer = setTimeout(() => {
        if (!done) {
          done = true;
          resolve(null);
        }
      }, 1500);
      try {
        wxRuntime.getBLEMTU({
          deviceId: diag.deviceId,
          success: (res: any) => {
            if (!done) {
              done = true;
              clearTimeout(timer);
              const mtu = Number(res?.mtu);
              resolve(Number.isFinite(mtu) && mtu >= 23 ? Math.floor(mtu) : null);
            }
          },
          fail: () => {
            if (!done) {
              done = true;
              clearTimeout(timer);
              resolve(null);
            }
          },
        });
      } catch {
        clearTimeout(timer);
        if (!done) {
          done = true;
          resolve(null);
        }
      }
    });
  }

  // ATT 载荷上限 = MTU - 3；老协议固件（protoVer < 0x300）在安卓 writeNoResponse 高速连发下
  // 单包 220 字节容易撑爆打印机蓝牙接收缓存报 0x06 数据错误，钳制到 100 字节兼顾稳定与速度。
  const protocolMaxChunk = (diag.protoVer ?? 0) >= 0x300 ? 220 : 100;
  const safeCutByteSize =
    negotiatedMtu !== null
      ? Math.max(20, Math.min(protocolMaxChunk, negotiatedMtu - 3))
      : 20;

  jcApi.capCutByteSize?.(safeCutByteSize);
  console.log(
    `${logPrefix} Android BLE MTU 校验: negotiated=${negotiatedMtu ?? 'unknown'}, protoVer=${diag.protoVer ?? '?'}, capCutByteSize=${safeCutByteSize}`,
  );
  return { negotiatedMtu, safeCutByteSize };
}

function formatHexByteOrWord(val: number | null | undefined, width: number): string {
  if (typeof val !== 'number' || !Number.isFinite(val)) return '?';
  return val.toString(16).toUpperCase().padStart(width, '0');
}

function buildCompactDiagTag(
  jcApi: JcApiLike,
  negotiatedMtu: number | null,
  widthPx: number,
  heightPx: number,
): string {
  const diag = jcApi.getDebugDiagnostics?.();
  if (!diag) return `${widthPx}x${heightPx}`;
  const modelTag =
    typeof diag.printerType === 'number'
      ? `t${formatHexByteOrWord(diag.printerType, 4)}`
      : (diag.printerClass || 'unknown').replace(/Printer$/, '');
  const parts = [
    modelTag,
    diag.sVer ? `fw${diag.sVer}` : '',
    `a${diag.agreement ?? '?'}`,
    `v${diag.protoVer ?? '?'}`,
    `r${diag.maxOnceSendRows ?? '?'}c${diag.maxCacheRows ?? '?'}`,
    `mtu${negotiatedMtu ?? '?'}`,
    `pkt${diag.cutByteSize ?? '?'}`,
    typeof diag.needCMD === 'number'
      ? `cmd${formatHexByteOrWord(diag.needCMD, 2)}${
          typeof diag.chunkIndex === 'number' && typeof diag.chunkTotal === 'number'
            ? `@${diag.chunkIndex}/${diag.chunkTotal}`
            : ''
        }`
      : '',
    `${widthPx}x${heightPx}`,
  ].filter(Boolean);
  return parts.join('/');
}

export async function printImageWithJCSDK(
  params: PrintImageWithJCSDKParams,
): Promise<void> {
  const {
    jcApi,
    imageBase64,
    widthMm,
    heightMm,
    canvasId,
    component,
    tempFilePrefix = 'jc_label',
    gapType = 1,
    darkness = 3,
    startJobTimeoutMs = 8000,
    finishSettleMs = 350,
    onDisconnect,
    logPrefix = '[JCPrinter]',
  } = params;

  const targetCount = Math.max(1, Math.floor(Number(params.count) || 1));

  const conn = typeof jcApi.getConnName === 'function' ? jcApi.getConnName() : null;
  if (typeof jcApi.getConnName === 'function' && !conn?.name) {
    throw new Error('打印机未连接');
  }
  if (!canvasId) {
    throw new Error('Canvas参数缺失，请刷新页面后重试');
  }
  if (!imageBase64) {
    throw new Error('保存图片文件失败');
  }

  const fs = uni.getFileSystemManager();
  const userDataPath =
    typeof wx !== 'undefined' && wx?.env?.USER_DATA_PATH
      ? wx.env.USER_DATA_PATH
      : '';
  const tempFilePath = `${userDataPath}/${tempFilePrefix}_${Date.now()}_${Math.floor(Math.random() * 1000)}.png`;

  try {
    const buffer = uni.base64ToArrayBuffer(imageBase64);
    fs.writeFileSync(tempFilePath, buffer, 'binary');
  } catch (err) {
    console.error(`${logPrefix} 保存临时文件失败:`, err);
    throw new Error('保存图片文件失败');
  }

  try {
    const rawMultiple =
      typeof jcApi.getMultiple === 'function' ? jcApi.getMultiple() : 8;
    const multiple = rawMultiple > 0 ? rawMultiple : 8;
    const widthPx = Math.ceil(widthMm * multiple);
    const heightPx = Math.ceil(heightMm * multiple);

    // 步骤 1：在 startJob 之前完成画布绘制与像素读取，失败不会把打印机 startJobFlag 卡死
    const imageData = await renderImageToPixelData(
      canvasId,
      tempFilePath,
      widthPx,
      heightPx,
      component,
      logPrefix,
    );

    // 步骤 1.5：安卓真机协商并读取实际 BLE MTU，将单包上限钳制在 MTU-3 以内防止截断报 0x06 数据错误
    const { negotiatedMtu, safeCutByteSize } = await syncAndroidBleMtuAndCapChunk(
      jcApi,
      logPrefix,
    );
    const printTimeoutMs =
      params.printTimeoutMs ??
      (safeCutByteSize !== null && safeCutByteSize <= 40
        ? Math.max(35000, targetCount * 20000)
        : Math.max(20000, targetCount * 8000));

    // 步骤 2：绑定真实打印机错误 & 出纸张数回执，再发打印任务
    await new Promise<void>((resolve, reject) => {
      let settled = false;
      let startJobTimer: ReturnType<typeof setTimeout> | null = null;
      let printTimeoutTimer: ReturnType<typeof setTimeout> | null = null;
      let settleTimer: ReturnType<typeof setTimeout> | null = null;
      let stopDisconnect: (() => void) | null = null;

      const cleanup = () => {
        if (startJobTimer) {
          clearTimeout(startJobTimer);
          startJobTimer = null;
        }
        if (printTimeoutTimer) {
          clearTimeout(printTimeoutTimer);
          printTimeoutTimer = null;
        }
        if (settleTimer) {
          clearTimeout(settleTimer);
          settleTimer = null;
        }
        if (stopDisconnect) {
          stopDisconnect();
          stopDisconnect = null;
        }
        jcApi.didReadPrintCountInfo?.(null);
        jcApi.didReadPrintErrorInfo?.(null);
      };

      const failOnce = (err: Error) => {
        if (settled) return;
        settled = true;
        cleanup();
        reject(err);
      };

      const succeedOnce = () => {
        if (settled) return;
        settled = true;
        cleanup();
        resolve();
      };

      if (onDisconnect) {
        stopDisconnect = onDisconnect(() => {
          failOnce(new Error('打印中途打印机蓝牙断开，请重连后重试'));
        });
      }

      jcApi.didReadPrintErrorInfo?.((sdkErr: any) => {
        const msg = formatJcSdkError(sdkErr);
        const diagTag = buildCompactDiagTag(
          jcApi,
          negotiatedMtu,
          imageData.width,
          imageData.height,
        );
        console.error(`${logPrefix} 打印机回报异常 (${diagTag}):`, sdkErr);
        failOnce(new Error(`打印机报错：${msg}（${diagTag}）`));
      });

      jcApi.didReadPrintCountInfo?.((info: { count?: number }) => {
        const printed = Number(info?.count || 0);
        console.log(`${logPrefix} 打印机回执已出纸: ${printed}/${targetCount}`);
        if (printed >= targetCount) {
          if (printTimeoutTimer) {
            clearTimeout(printTimeoutTimer);
            printTimeoutTimer = null;
          }
          // 留一小段缓冲让打印机完成 0xF3/0xF4 结束握手并重置 startJobFlag
          if (!settleTimer) {
            settleTimer = setTimeout(succeedOnce, finishSettleMs);
          }
        }
      });

      startJobTimer = setTimeout(() => {
        failOnce(
          new Error('SDK忙:打印机未响应启动指令，请检查打印机状态或重连后重试'),
        );
      }, startJobTimeoutMs);

      jcApi.startJob(gapType, darkness, targetCount, () => {
        if (settled) return;
        if (startJobTimer) {
          clearTimeout(startJobTimer);
          startJobTimer = null;
        }

        printTimeoutTimer = setTimeout(() => {
          const diagTag = buildCompactDiagTag(
            jcApi,
            negotiatedMtu,
            imageData.width,
            imageData.height,
          );
          try {
            jcApi.cancelPrint?.(() => {});
          } catch {
            // ignore cancel errors
          }
          failOnce(
            new Error(
              `打印超时：未收到打印机出纸确认（${diagTag}），请检查是否缺纸、合盖或卡纸`,
            ),
          );
        }, printTimeoutMs);

        jcApi.printImageData(
          targetCount,
          imageData.width,
          imageData.height,
          imageData.data,
          () => {
            // printImageData 回调仅表示缓存可继续写下一页，不代表已出纸；
            // 实际完成由 didReadPrintCountInfo 确认。
          },
        );
      });
    });
  } finally {
    try {
      fs.unlinkSync(tempFilePath);
    } catch {
      // ignore temp file cleanup errors
    }
  }
}
