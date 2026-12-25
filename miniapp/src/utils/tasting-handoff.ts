/**
 * 试吃装转定制食谱的偏好交接纯状态逻辑（供 custom-recipe/index.vue 与单元测试复用）
 */

export const TASTING_HANDOFF_STORAGE_KEY = 'tasting_pack_custom_handoff';

export function readTastingHandoffNames(storage: {
  getStorageSync: (key: string) => any;
}): string[] {
  try {
    const handoff = storage.getStorageSync(TASTING_HANDOFF_STORAGE_KEY);
    if (handoff && Array.isArray(handoff.recipeNames) && handoff.recipeNames.length > 0) {
      return handoff.recipeNames
        .map((n: unknown) => String(n || '').trim())
        .filter(Boolean);
    }
  } catch {
    // 忽略本地存储读取异常
  }
  return [];
}

export function mergeTastingHandoffIntoNotes(
  existingNotes: string,
  names: string[],
  maxLength = 500,
): { notes: string; applied: boolean } {
  const cleanNames = names.map((n) => String(n || '').trim()).filter(Boolean);
  const existing = String(existingNotes || '').trim();
  if (cleanNames.length === 0) {
    return { notes: existingNotes, applied: false };
  }
  if (existing.includes('【试吃装偏好参考】')) {
    return { notes: existingNotes, applied: false };
  }
  const snippet = `【试吃装偏好参考】狗狗已试吃并喜欢：${cleanNames.join('、')}；希望围绕上述口味方向定制专属食谱。`;
  if (!existing) {
    return { notes: snippet.slice(0, maxLength), applied: true };
  }
  return { notes: `${existing}\n${snippet}`.slice(0, maxLength), applied: true };
}

export function settleTastingHandoffAfterArchiveLoad(params: {
  dogMatched: boolean;
  summaryLoaded: boolean;
  hasDraft: boolean;
  pendingNames: string[];
  existingNotes: string;
  clearStorage: () => void;
}): {
  shouldApply: boolean;
  nextNotes: string;
  nextPendingNames: string[];
  shouldSaveDraft: boolean;
} {
  if (!params.dogMatched || params.pendingNames.length === 0) {
    return {
      shouldApply: false,
      nextNotes: params.existingNotes,
      nextPendingNames: params.pendingNames,
      shouldSaveDraft: false,
    };
  }
  // 读档案失败且无已有草稿时，不消费也不写残缺草稿，避免下次进来失去档案预填
  if (!params.summaryLoaded && !params.hasDraft) {
    return {
      shouldApply: false,
      nextNotes: params.existingNotes,
      nextPendingNames: params.pendingNames,
      shouldSaveDraft: false,
    };
  }
  const merged = mergeTastingHandoffIntoNotes(
    params.existingNotes,
    params.pendingNames,
  );
  params.clearStorage();
  return {
    shouldApply: merged.applied,
    nextNotes: merged.notes,
    nextPendingNames: [],
    shouldSaveDraft: merged.applied,
  };
}
