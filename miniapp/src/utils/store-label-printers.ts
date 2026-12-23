/**
 * 全店共用蓝牙标签打印机管理（轻量纯逻辑，不含精臣 SDK，可安全被主包与各员工分包共用）
 *
 * 职责：
 * 1. 从门店后台拉取 / 保存按纸张规格分槽位的打印机绑定与中文自定义名称：
 *    - production_70x100：生产区 · 鲜食成品标签（70×100mm）
 *    - small_40x60：补剂分装区 · 补剂与库存盘点标签（40×60mm）
 * 2. 管理跨分包的当前蓝牙连接占用，切换打印页面或退出打印页面时自动释放蓝牙。
 * 3. 提供扫描设备列表的中文名展示、已绑定标识、跨规格冲突提示等纯函数。
 */

import { request } from './api';

export type LabelPrinterSlotKey = 'production_70x100' | 'small_40x60';

export interface LabelPrinterSlotConfig {
  bluetoothName: string;
  alias: string;
  deviceId: string | null;
  updatedAt: string;
}

export interface LabelPrintersConfig {
  production_70x100: LabelPrinterSlotConfig | null;
  small_40x60: LabelPrinterSlotConfig | null;
  aliases: Record<string, string>;
}

export interface LabelPrinterSlotMeta {
  key: LabelPrinterSlotKey;
  zoneLabel: string;
  shortZone: string;
  paperSize: string;
  defaultAlias: string;
}

export interface ScannedPrinterDisplayItem {
  name: string;
  deviceId: string;
  displayName: string;
  hasCustomAlias: boolean;
  tailText: string;
  boundSlot: LabelPrinterSlotKey | null;
  isCurrentSlot: boolean;
  isOtherSlot: boolean;
  badgeText: string;
  raw: any;
}

export const LABEL_PRINTER_SLOT_META: Record<
  LabelPrinterSlotKey,
  LabelPrinterSlotMeta
> = {
  production_70x100: {
    key: 'production_70x100',
    zoneLabel: '生产区 · 鲜食大标签',
    shortZone: '70×100mm 生产区',
    paperSize: '70×100mm',
    defaultAlias: '生产区-鲜食大标签',
  },
  small_40x60: {
    key: 'small_40x60',
    zoneLabel: '分装区 · 补剂/盘点小标签',
    shortZone: '40×60mm 分装区',
    paperSize: '40×60mm',
    defaultAlias: '分装区-补剂盘点小标签',
  },
};

const STORE_PRINTERS_CACHE_KEY = 'sk_store_label_printers_v1';
const BLE_SWITCH_SETTLE_MS = 350;

let memoryConfig: LabelPrintersConfig | null = null;

interface ActivePrinterSession {
  ownerId: string;
  bluetoothName: string;
  disconnect: () => void;
}

let activeSession: ActivePrinterSession | null = null;

export function getOtherPrinterSlot(
  slot: LabelPrinterSlotKey,
): LabelPrinterSlotKey {
  return slot === 'production_70x100' ? 'small_40x60' : 'production_70x100';
}

function emptyConfig(): LabelPrintersConfig {
  return {
    production_70x100: null,
    small_40x60: null,
    aliases: {},
  };
}

function normalizeSlot(
  raw: unknown,
  slot: LabelPrinterSlotKey,
): LabelPrinterSlotConfig | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const bluetoothName =
    typeof obj.bluetoothName === 'string' ? obj.bluetoothName.trim() : '';
  if (!bluetoothName) return null;

  const alias =
    typeof obj.alias === 'string' && obj.alias.trim()
      ? obj.alias.trim()
      : LABEL_PRINTER_SLOT_META[slot].defaultAlias;
  const deviceId =
    typeof obj.deviceId === 'string' && obj.deviceId.trim()
      ? obj.deviceId.trim()
      : null;
  const updatedAt =
    typeof obj.updatedAt === 'string' && obj.updatedAt.trim()
      ? obj.updatedAt.trim()
      : '';

  return { bluetoothName, alias, deviceId, updatedAt };
}

function unwrapApiEnvelope(raw: unknown): unknown {
  if (
    raw &&
    typeof raw === 'object' &&
    'data' in raw &&
    !('production_70x100' in raw) &&
    !('small_40x60' in raw)
  ) {
    return (raw as { data?: unknown }).data;
  }
  return raw;
}

function normalizeAliasesMap(
  rawAliases: unknown,
  slots: {
    production_70x100: LabelPrinterSlotConfig | null;
    small_40x60: LabelPrinterSlotConfig | null;
  },
): Record<string, string> {
  const result: Record<string, string> = {};
  const put = (keyRaw: string, valRaw: string) => {
    const key = keyRaw.trim();
    const val = valRaw.trim();
    if (!key || !val) return;
    const needle = key.toLowerCase();
    for (const existing of Object.keys(result)) {
      if (existing.toLowerCase() === needle) {
        delete result[existing];
      }
    }
    result[key] = val;
  };
  if (rawAliases && typeof rawAliases === 'object' && !Array.isArray(rawAliases)) {
    for (const [k, v] of Object.entries(rawAliases as Record<string, unknown>)) {
      if (typeof k === 'string' && typeof v === 'string') {
        put(k, v);
      }
    }
  }
  if (slots.production_70x100?.bluetoothName && slots.production_70x100.alias) {
    put(slots.production_70x100.bluetoothName, slots.production_70x100.alias);
  }
  if (slots.small_40x60?.bluetoothName && slots.small_40x60.alias) {
    put(slots.small_40x60.bluetoothName, slots.small_40x60.alias);
  }
  return result;
}

export function normalizeStoreLabelPrinters(raw: unknown): LabelPrintersConfig {
  const payload = unwrapApiEnvelope(raw);
  const obj =
    payload && typeof payload === 'object'
      ? (payload as Record<string, unknown>)
      : {};
  const production_70x100 = normalizeSlot(
    obj.production_70x100,
    'production_70x100',
  );
  const small_40x60 = normalizeSlot(obj.small_40x60, 'small_40x60');
  return {
    production_70x100,
    small_40x60,
    aliases: normalizeAliasesMap(obj.aliases, {
      production_70x100,
      small_40x60,
    }),
  };
}

function readLocalCache(): LabelPrintersConfig {
  if (memoryConfig) return memoryConfig;
  try {
    const raw =
      typeof uni !== 'undefined' && uni.getStorageSync
        ? uni.getStorageSync(STORE_PRINTERS_CACHE_KEY)
        : null;
    if (!raw) return emptyConfig();
    const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
    memoryConfig = normalizeStoreLabelPrinters(parsed);
    return memoryConfig;
  } catch {
    return emptyConfig();
  }
}

function writeLocalCache(config: LabelPrintersConfig): void {
  memoryConfig = config;
  try {
    if (typeof uni !== 'undefined' && uni.setStorageSync) {
      uni.setStorageSync(STORE_PRINTERS_CACHE_KEY, JSON.stringify(config));
    }
  } catch {
    // 缓存写失败不影响云端主数据
  }
}

export function getCachedStoreLabelPrinters(): LabelPrintersConfig {
  return readLocalCache();
}

export function resetStoreLabelPrintersMemoryCacheForTests(): void {
  memoryConfig = null;
  activeSession = null;
}

/**
 * 拉取全店共用标签打印机配置；网络异常时平滑降级为本机最近一次缓存
 */
export async function fetchStoreLabelPrinters(options?: {
  force?: boolean;
}): Promise<LabelPrintersConfig> {
  if (!options?.force && memoryConfig) {
    return memoryConfig;
  }
  try {
    const res = await request<LabelPrintersConfig>({
      url: '/admin/global-config/label-printers',
      method: 'GET',
      suppressErrorToast: true,
    });
    const normalized = normalizeStoreLabelPrinters(res?.data ?? res);
    writeLocalCache(normalized);
    return normalized;
  } catch {
    return readLocalCache();
  }
}

/**
 * 保存指定规格槽位的打印机绑定或修改名称（全店共享）
 */
export async function saveStoreLabelPrinterSlot(
  slot: LabelPrinterSlotKey,
  payload: {
    bluetoothName?: string | null;
    alias?: string | null;
    deviceId?: string | null;
  },
): Promise<LabelPrintersConfig> {
  const res = await request<LabelPrintersConfig>({
    url: `/admin/global-config/label-printers/${slot}`,
    method: 'PUT',
    data: payload,
  });
  const normalized = normalizeStoreLabelPrinters(res?.data ?? res);
  writeLocalCache(normalized);
  return normalized;
}

/**
 * 解除指定规格槽位的打印机绑定（全店共享）
 */
export async function clearStoreLabelPrinterSlot(
  slot: LabelPrinterSlotKey,
): Promise<LabelPrintersConfig> {
  const res = await request<LabelPrintersConfig>({
    url: `/admin/global-config/label-printers/${slot}`,
    method: 'DELETE',
  });
  const normalized = normalizeStoreLabelPrinters(res?.data ?? res);
  writeLocalCache(normalized);
  return normalized;
}

/**
 * 按蓝牙编号直接命名/改名任意打印机（不影响槽位绑定，全店同步）
 */
export async function saveStoreLabelPrinterAlias(
  bluetoothName: string,
  alias: string,
): Promise<LabelPrintersConfig> {
  const res = await request<LabelPrintersConfig>({
    url: '/admin/global-config/label-printers/alias',
    method: 'PUT',
    data: { bluetoothName, alias },
  });
  const normalized = normalizeStoreLabelPrinters(res?.data ?? res);
  writeLocalCache(normalized);
  return normalized;
}

export function isSameBluetoothName(
  a?: string | null,
  b?: string | null,
): boolean {
  const left = String(a || '').trim().toLowerCase();
  const right = String(b || '').trim().toLowerCase();
  return Boolean(left) && left === right;
}

export function findSlotByBluetoothName(
  config: LabelPrintersConfig | null | undefined,
  bluetoothName?: string | null,
): LabelPrinterSlotKey | null {
  if (!config || !bluetoothName) return null;
  if (isSameBluetoothName(config.production_70x100?.bluetoothName, bluetoothName)) {
    return 'production_70x100';
  }
  if (isSameBluetoothName(config.small_40x60?.bluetoothName, bluetoothName)) {
    return 'small_40x60';
  }
  return null;
}

export function findAliasByBluetoothName(
  config: LabelPrintersConfig | null | undefined,
  bluetoothName?: string | null,
): string | null {
  if (!config || !bluetoothName) return null;
  const slot = findSlotByBluetoothName(config, bluetoothName);
  if (slot && config[slot]?.alias) {
    return config[slot]!.alias;
  }
  const needle = String(bluetoothName).trim().toLowerCase();
  if (!needle || !config.aliases) return null;
  for (const [key, val] of Object.entries(config.aliases)) {
    if (key.trim().toLowerCase() === needle && val.trim()) {
      return val.trim();
    }
  }
  return null;
}

export function formatPrinterTail(bluetoothName?: string | null): string {
  const trimmed = String(bluetoothName || '').trim();
  if (!trimmed) return '';
  if (trimmed.length <= 6) return trimmed;
  return `尾号 ${trimmed.slice(-4)}`;
}

/**
 * 把蓝牙原名格式化为优先显示自定义中文名
 */
export function formatPrinterDisplayName(
  bluetoothName: string | null | undefined,
  config: LabelPrintersConfig | null | undefined,
): string {
  const trimmed = String(bluetoothName || '').trim();
  if (!trimmed) return '';
  return findAliasByBluetoothName(config, trimmed) || trimmed;
}

/**
 * 对蓝牙扫描返回的打印机按蓝牙编号去重（Android/微信常对已连接或双模广播设备重复上报同一台机器）
 */
export function dedupeScannedPrinters<T extends { name?: string; deviceId?: string }>(
  rawPrinters: T[] | null | undefined,
): T[] {
  const byName = new Map<string, T>();
  for (const printer of rawPrinters || []) {
    const rawName = typeof printer?.name === 'string' ? printer.name.trim() : '';
    if (!rawName || rawName.includes('未知')) continue;
    const key = rawName.toLowerCase();
    const existing = byName.get(key);
    if (!existing) {
      byName.set(key, printer);
      continue;
    }
    const existingDeviceId = String(existing.deviceId || '').trim();
    const nextDeviceId = String(printer.deviceId || '').trim();
    if (!existingDeviceId && nextDeviceId) {
      byName.set(key, printer);
    }
  }
  return Array.from(byName.values());
}

/**
 * 为扫描到的蓝牙打印机去重并补充中文备注名、已绑定状态与排序（当前规格已绑定的排第一）
 */
export function decorateScannedPrinters(
  rawPrinters: any[],
  currentSlot: LabelPrinterSlotKey,
  config: LabelPrintersConfig | null | undefined,
): ScannedPrinterDisplayItem[] {
  const list = dedupeScannedPrinters(rawPrinters).map(
    (p): ScannedPrinterDisplayItem => {
      const name = String(p.name).trim();
      const boundSlot = findSlotByBluetoothName(config, name);
      const isCurrentSlot = boundSlot === currentSlot;
      const isOtherSlot = boundSlot !== null && boundSlot !== currentSlot;
      const savedAlias = findAliasByBluetoothName(config, name);
      const displayName = savedAlias || name;

      let badgeText = '';
      if (isCurrentSlot) {
        badgeText = '当前规格已绑定';
      } else if (isOtherSlot && boundSlot) {
        badgeText = `已绑给 ${LABEL_PRINTER_SLOT_META[boundSlot].shortZone}`;
      }

      return {
        name,
        deviceId: String(p.deviceId || ''),
        displayName,
        hasCustomAlias: Boolean(savedAlias),
        tailText: name,
        boundSlot,
        isCurrentSlot,
        isOtherSlot,
        badgeText,
        raw: p,
      };
    },
  );

  return list.sort((a, b) => {
    const rank = (item: ScannedPrinterDisplayItem) => {
      if (item.isCurrentSlot) return 0;
      if (!item.isOtherSlot) return 1;
      return 2;
    };
    return rank(a) - rank(b);
  });
}

/**
 * 生成清晰的自动连接失败/未连接提示文案
 */
export function buildSlotConnectGuideText(
  slot: LabelPrinterSlotKey,
  config: LabelPrintersConfig | null | undefined,
): string {
  const meta = LABEL_PRINTER_SLOT_META[slot];
  const bound = config?.[slot];
  if (!bound) {
    return `门店尚未绑定 ${meta.paperSize}（${meta.zoneLabel}）专用打印机，请先点击绑定并命名。`;
  }
  return `未连上【${bound.alias}】（${bound.bluetoothName}），请确认机器在身边、已开机，且没有被其他手机占用。`;
}

/**
 * 生成跨规格改绑确认弹窗内容
 */
export function buildCrossSlotRebindWarning(
  printer: ScannedPrinterDisplayItem,
  targetSlot: LabelPrinterSlotKey,
): string {
  const fromSlot = printer.boundSlot;
  const fromZone = fromSlot
    ? LABEL_PRINTER_SLOT_META[fromSlot].shortZone
    : '其他区域';
  const targetZone = LABEL_PRINTER_SLOT_META[targetSlot].shortZone;
  return `【${printer.displayName}】（${printer.name}）当前已绑定给「${fromZone}」。\n\n如果改绑到「${targetZone}」，它会自动从「${fromZone}」解除绑定。确定要改绑吗？`;
}

/* ==================== 跨分包蓝牙连接登记与释放 ==================== */

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function registerActivePrinterSession(
  ownerId: string,
  bluetoothName: string,
  disconnect: () => void,
): void {
  activeSession = {
    ownerId,
    bluetoothName: String(bluetoothName || '').trim(),
    disconnect,
  };
}

export function unregisterActivePrinterSession(ownerId: string): void {
  if (activeSession?.ownerId === ownerId) {
    activeSession = null;
  }
}

export function getActivePrinterSession(): ActivePrinterSession | null {
  return activeSession;
}

/**
 * 在当前分包连接目标打印机前，释放其他分包尚未断开的蓝牙连接
 */
export async function releaseOtherPrinterSessions(
  ownerId: string,
): Promise<boolean> {
  if (!activeSession || activeSession.ownerId === ownerId) {
    return false;
  }
  const previous = activeSession;
  activeSession = null;
  try {
    previous.disconnect();
  } catch {
    // 忽略底层关闭异常，避免阻塞后续连接
  }
  await delay(BLE_SWITCH_SETTLE_MS);
  return true;
}

/**
 * 释放当前所有已登记的蓝牙打印连接
 */
export function releaseAllPrinterSessions(): void {
  if (!activeSession) return;
  const current = activeSession;
  activeSession = null;
  try {
    current.disconnect();
  } catch {
    // 忽略底层关闭异常
  }
}
