/**
 * 门店共用蓝牙标签打印机配置（按纸张规格 / 工作区分槽位）
 *
 * 业务规则：
 * 1. 全店两台精臣 B3S 各司其职：
 *    - production_70x100：生产区 · 鲜食成品标签（70×100mm）
 *    - small_40x60：补剂分装区 · 补剂标签与库存盘点标签（40×60mm）
 * 2. 以蓝牙广播名（bluetoothName，如 B3S-Hxxxxxxxxx）作为跨手机唯一标识：
 *    iOS 与 Android 的 deviceId 不同，但精臣出厂蓝牙名含机身序列号，所有手机一致。
 * 3. 一台物理打印机同一时间只能绑定一个规格槽位：
 *    改绑到新槽位时，自动从另一个槽位解除，防止两套纸张误连同一台机器。
 */

export const LABEL_PRINTER_SLOT_KEYS = [
  'production_70x100',
  'small_40x60',
] as const;

export type LabelPrinterSlotKey = (typeof LABEL_PRINTER_SLOT_KEYS)[number];

export interface LabelPrinterSlotConfig {
  bluetoothName: string;
  alias: string;
  deviceId: string | null;
  updatedAt: string;
}

export interface LabelPrintersConfig {
  production_70x100: LabelPrinterSlotConfig | null;
  small_40x60: LabelPrinterSlotConfig | null;
  /** 按蓝牙广播名保存的全店自定义名称（未绑定到槽位的打印机也可提前命名/改名） */
  aliases: Record<string, string>;
}

export interface UpdateLabelPrinterAliasInput {
  /** 打印机蓝牙广播名称（如 B3S_P-H205012021） */
  bluetoothName: string;
  /** 自定义中文备注名 */
  alias: string;
}

export interface UpdateLabelPrinterSlotInput {
  /** 传字符串表示绑定/更换打印机；传 null/空串表示解绑；不传表示仅修改当前已绑打印机的备注名 */
  bluetoothName?: string | null;
  /** 中文备注名（如“生产区-鲜食大标签”）；不传时沿用现有备注名或默认名 */
  alias?: string | null;
  /** 可选蓝牙设备ID（仅留存参考，跨手机连接始终以 bluetoothName 为准） */
  deviceId?: string | null;
}

export const LABEL_PRINTER_SLOT_DEFAULTS: Record<
  LabelPrinterSlotKey,
  { defaultAlias: string; paperSize: string; zoneLabel: string }
> = {
  production_70x100: {
    defaultAlias: '生产区-鲜食大标签',
    paperSize: '70×100mm',
    zoneLabel: '生产区 · 鲜食成品标签',
  },
  small_40x60: {
    defaultAlias: '分装区-补剂盘点小标签',
    paperSize: '40×60mm',
    zoneLabel: '补剂分装区 · 补剂/盘点标签',
  },
};

export const MAX_PRINTER_BLUETOOTH_NAME_LEN = 80;
export const MAX_PRINTER_ALIAS_LEN = 30;
export const MAX_PRINTER_DEVICE_ID_LEN = 120;

export function isLabelPrinterSlotKey(
  value: unknown,
): value is LabelPrinterSlotKey {
  return (
    typeof value === 'string' &&
    (LABEL_PRINTER_SLOT_KEYS as readonly string[]).includes(value)
  );
}

function normalizeSlotEntry(
  raw: unknown,
  slot: LabelPrinterSlotKey,
): LabelPrinterSlotConfig | null {
  if (!raw || typeof raw !== 'object') {
    return null;
  }
  const obj = raw as Record<string, unknown>;
  const bluetoothName =
    typeof obj.bluetoothName === 'string' ? obj.bluetoothName.trim() : '';
  if (!bluetoothName) {
    return null;
  }

  const rawAlias = typeof obj.alias === 'string' ? obj.alias.trim() : '';
  const alias = (rawAlias || LABEL_PRINTER_SLOT_DEFAULTS[slot].defaultAlias).slice(
    0,
    MAX_PRINTER_ALIAS_LEN,
  );
  const rawDeviceId =
    typeof obj.deviceId === 'string' ? obj.deviceId.trim() : '';
  const updatedAt =
    typeof obj.updatedAt === 'string' && obj.updatedAt.trim()
      ? obj.updatedAt.trim()
      : new Date().toISOString();

  return {
    bluetoothName: bluetoothName.slice(0, MAX_PRINTER_BLUETOOTH_NAME_LEN),
    alias,
    deviceId: rawDeviceId
      ? rawDeviceId.slice(0, MAX_PRINTER_DEVICE_ID_LEN)
      : null,
    updatedAt,
  };
}

function findAliasInMap(
  aliases: Record<string, string>,
  bluetoothName: string,
): string | null {
  const needle = bluetoothName.trim().toLowerCase();
  if (!needle) return null;
  for (const [key, val] of Object.entries(aliases)) {
    if (key.trim().toLowerCase() === needle && val.trim()) {
      return val.trim();
    }
  }
  return null;
}

function setAliasInMap(
  aliases: Record<string, string>,
  bluetoothName: string,
  alias: string,
): Record<string, string> {
  const cleanKey = bluetoothName.trim().slice(0, MAX_PRINTER_BLUETOOTH_NAME_LEN);
  const cleanVal = alias.trim().slice(0, MAX_PRINTER_ALIAS_LEN);
  if (!cleanKey || !cleanVal) return { ...aliases };
  const needle = cleanKey.toLowerCase();
  const next: Record<string, string> = {};
  for (const [key, val] of Object.entries(aliases)) {
    if (key.trim().toLowerCase() === needle) continue;
    next[key] = val;
  }
  next[cleanKey] = cleanVal;
  return next;
}

function normalizeAliasesMap(
  rawAliases: unknown,
  slots: {
    production_70x100: LabelPrinterSlotConfig | null;
    small_40x60: LabelPrinterSlotConfig | null;
  },
): Record<string, string> {
  let result: Record<string, string> = {};
  if (rawAliases && typeof rawAliases === 'object' && !Array.isArray(rawAliases)) {
    for (const [rawKey, rawVal] of Object.entries(
      rawAliases as Record<string, unknown>,
    )) {
      if (typeof rawKey !== 'string' || typeof rawVal !== 'string') continue;
      const key = rawKey.trim().slice(0, MAX_PRINTER_BLUETOOTH_NAME_LEN);
      const val = rawVal.trim().slice(0, MAX_PRINTER_ALIAS_LEN);
      if (!key || !val) continue;
      result = setAliasInMap(result, key, val);
    }
  }
  // 保证已绑定槽位的打印机名称同步出现在 aliases 字典里
  for (const slotKey of LABEL_PRINTER_SLOT_KEYS) {
    const entry = slots[slotKey];
    if (entry?.bluetoothName && entry.alias) {
      result = setAliasInMap(result, entry.bluetoothName, entry.alias);
    }
  }
  return result;
}

export function normalizeLabelPrintersConfig(raw: unknown): LabelPrintersConfig {
  const obj = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const production_70x100 = normalizeSlotEntry(
    obj.production_70x100,
    'production_70x100',
  );
  const small_40x60 = normalizeSlotEntry(obj.small_40x60, 'small_40x60');
  const aliases = normalizeAliasesMap(obj.aliases, {
    production_70x100,
    small_40x60,
  });
  return {
    production_70x100,
    small_40x60,
    aliases,
  };
}

export function applyLabelPrinterSlotUpdate(
  currentRaw: unknown,
  slot: LabelPrinterSlotKey,
  input: UpdateLabelPrinterSlotInput,
  nowIso: string = new Date().toISOString(),
): { next: LabelPrintersConfig; error?: string } {
  const current = normalizeLabelPrintersConfig(currentRaw);
  const existingSlot = current[slot];

  // 解绑：显式传了 null 或空字符串
  if (
    input.bluetoothName !== undefined &&
    (input.bluetoothName === null || String(input.bluetoothName).trim() === '')
  ) {
    return {
      next: {
        ...current,
        [slot]: null,
      },
    };
  }

  let targetBluetoothName: string;
  if (input.bluetoothName !== undefined) {
    if (typeof input.bluetoothName !== 'string') {
      return { next: current, error: '打印机蓝牙名称格式不正确' };
    }
    const trimmed = input.bluetoothName.trim();
    if (trimmed.length > MAX_PRINTER_BLUETOOTH_NAME_LEN) {
      return {
        next: current,
        error: `打印机蓝牙名称不能超过 ${MAX_PRINTER_BLUETOOTH_NAME_LEN} 个字符`,
      };
    }
    targetBluetoothName = trimmed;
  } else {
    if (!existingSlot) {
      return { next: current, error: '请先绑定打印机后再修改名称' };
    }
    targetBluetoothName = existingSlot.bluetoothName;
  }

  let targetAlias: string;
  const savedDeviceAlias = findAliasInMap(current.aliases, targetBluetoothName);
  if (input.alias !== undefined) {
    if (input.alias !== null && typeof input.alias !== 'string') {
      return { next: current, error: '打印机名称格式不正确' };
    }
    const trimmedAlias = String(input.alias ?? '').trim();
    if (trimmedAlias.length > MAX_PRINTER_ALIAS_LEN) {
      return {
        next: current,
        error: `打印机名称不能超过 ${MAX_PRINTER_ALIAS_LEN} 个字`,
      };
    }
    targetAlias = trimmedAlias || LABEL_PRINTER_SLOT_DEFAULTS[slot].defaultAlias;
  } else if (
    existingSlot &&
    existingSlot.bluetoothName.toLowerCase() === targetBluetoothName.toLowerCase()
  ) {
    targetAlias = existingSlot.alias;
  } else if (savedDeviceAlias) {
    // 若这台物理打印机此前已单独命名，绑定到槽位时自动沿用它的名称
    targetAlias = savedDeviceAlias;
  } else {
    // 若换绑到未命名的新机器，沿用本槽位原本起好的名称或默认名
    targetAlias = existingSlot?.alias || LABEL_PRINTER_SLOT_DEFAULTS[slot].defaultAlias;
  }

  let targetDeviceId: string | null = existingSlot?.deviceId ?? null;
  if (input.deviceId !== undefined) {
    const trimmedDeviceId =
      typeof input.deviceId === 'string' ? input.deviceId.trim() : '';
    targetDeviceId = trimmedDeviceId
      ? trimmedDeviceId.slice(0, MAX_PRINTER_DEVICE_ID_LEN)
      : null;
  } else if (existingSlot && existingSlot.bluetoothName !== targetBluetoothName) {
    targetDeviceId = null;
  }

  const next: LabelPrintersConfig = {
    ...current,
    [slot]: {
      bluetoothName: targetBluetoothName,
      alias: targetAlias,
      deviceId: targetDeviceId,
      updatedAt: nowIso,
    },
    aliases: setAliasInMap(current.aliases, targetBluetoothName, targetAlias),
  };

  // 同一台物理打印机不能同时绑定两个不同纸张规格槽位：自动从另一槽位解除
  for (const otherSlot of LABEL_PRINTER_SLOT_KEYS) {
    if (otherSlot === slot) continue;
    const otherEntry = next[otherSlot];
    if (
      otherEntry &&
      otherEntry.bluetoothName.toLowerCase() === targetBluetoothName.toLowerCase()
    ) {
      next[otherSlot] = null;
    }
  }

  return { next };
}

/**
 * 按物理蓝牙编号直接命名/改名任意打印机（不改变任何规格槽位的绑定关系）。
 * 若该打印机当前已绑定某个槽位，同步更新对应槽位的显示名称。
 */
export function applyLabelPrinterAliasUpdate(
  currentRaw: unknown,
  input: UpdateLabelPrinterAliasInput,
  nowIso: string = new Date().toISOString(),
): { next: LabelPrintersConfig; error?: string } {
  const current = normalizeLabelPrintersConfig(currentRaw);

  if (typeof input?.bluetoothName !== 'string' || !input.bluetoothName.trim()) {
    return { next: current, error: '请指定要命名的打印机蓝牙编号' };
  }
  const bluetoothName = input.bluetoothName.trim();
  if (bluetoothName.length > MAX_PRINTER_BLUETOOTH_NAME_LEN) {
    return {
      next: current,
      error: `打印机蓝牙名称不能超过 ${MAX_PRINTER_BLUETOOTH_NAME_LEN} 个字符`,
    };
  }

  if (typeof input?.alias !== 'string' || !input.alias.trim()) {
    return { next: current, error: '请输入打印机名称' };
  }
  const alias = input.alias.trim();
  if (alias.length > MAX_PRINTER_ALIAS_LEN) {
    return {
      next: current,
      error: `打印机名称不能超过 ${MAX_PRINTER_ALIAS_LEN} 个字`,
    };
  }

  const next: LabelPrintersConfig = {
    production_70x100: current.production_70x100
      ? { ...current.production_70x100 }
      : null,
    small_40x60: current.small_40x60 ? { ...current.small_40x60 } : null,
    aliases: setAliasInMap(current.aliases, bluetoothName, alias),
  };

  const needle = bluetoothName.toLowerCase();
  for (const slotKey of LABEL_PRINTER_SLOT_KEYS) {
    const entry = next[slotKey];
    if (entry && entry.bluetoothName.toLowerCase() === needle) {
      next[slotKey] = {
        ...entry,
        alias,
        updatedAt: nowIso,
      };
    }
  }

  return { next };
}
