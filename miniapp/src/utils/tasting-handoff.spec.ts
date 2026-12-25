import { describe, expect, it, vi } from 'vitest';
import {
  mergeTastingHandoffIntoNotes,
  readTastingHandoffNames,
  settleTastingHandoffAfterArchiveLoad,
  TASTING_HANDOFF_STORAGE_KEY,
} from './tasting-handoff';

describe('tasting-handoff · 定制页试吃偏好带入与异常路径保护', () => {
  it('readTastingHandoffNames 读取偏好时不会提前删除 storage（保障 0 狗刷新不丢失）', () => {
    const store = new Map<string, any>([
      [TASTING_HANDOFF_STORAGE_KEY, { recipeNames: ['鸡胸牛肉餐', '  三文鱼餐 '] }],
    ]);
    const removeSpy = vi.fn((k: string) => store.delete(k));
    const names = readTastingHandoffNames({
      getStorageSync: (k: string) => store.get(k),
    });

    expect(names).toEqual(['鸡胸牛肉餐', '三文鱼餐']);
    expect(removeSpy).not.toHaveBeenCalled();
    expect(store.has(TASTING_HANDOFF_STORAGE_KEY)).toBe(true);
  });

  it('档案读取失败且无草稿时，不消费偏好、不删 storage、不写残缺草稿', () => {
    const clearStorage = vi.fn();
    const res = settleTastingHandoffAfterArchiveLoad({
      dogMatched: true,
      summaryLoaded: false,
      hasDraft: false,
      pendingNames: ['鸡胸牛肉餐'],
      existingNotes: '',
      clearStorage,
    });

    expect(res.shouldApply).toBe(false);
    expect(res.shouldSaveDraft).toBe(false);
    expect(res.nextPendingNames).toEqual(['鸡胸牛肉餐']);
    expect(res.nextNotes).toBe('');
    expect(clearStorage).not.toHaveBeenCalled();
  });

  it('档案加载成功时写入偏好、清理 storage 并允许保存草稿', () => {
    const clearStorage = vi.fn();
    const res = settleTastingHandoffAfterArchiveLoad({
      dogMatched: true,
      summaryLoaded: true,
      hasDraft: false,
      pendingNames: ['鸡胸牛肉餐', '鸭肉红薯餐'],
      existingNotes: '',
      clearStorage,
    });

    expect(res.shouldApply).toBe(true);
    expect(res.shouldSaveDraft).toBe(true);
    expect(res.nextPendingNames).toEqual([]);
    expect(res.nextNotes).toContain('【试吃装偏好参考】狗狗已试吃并喜欢：鸡胸牛肉餐、鸭肉红薯餐');
    expect(clearStorage).toHaveBeenCalledTimes(1);
  });

  it('已有草稿时追加到原备注末尾，且不重复拼接', () => {
    const clearStorage = vi.fn();
    const first = settleTastingHandoffAfterArchiveLoad({
      dogMatched: true,
      summaryLoaded: false,
      hasDraft: true,
      pendingNames: ['鸡胸牛肉餐'],
      existingNotes: '希望低脂一点',
      clearStorage,
    });
    expect(first.shouldApply).toBe(true);
    expect(first.shouldSaveDraft).toBe(true);
    expect(first.nextNotes).toContain('希望低脂一点\n【试吃装偏好参考】');
    expect(clearStorage).toHaveBeenCalledTimes(1);

    const dup = mergeTastingHandoffIntoNotes(first.nextNotes, ['三文鱼餐']);
    expect(dup.notes).toBe(first.nextNotes);
    expect(dup.applied).toBe(false);
  });

  it('当前狗狗切换不匹配时不消费待带入偏好', () => {
    const clearStorage = vi.fn();
    const res = settleTastingHandoffAfterArchiveLoad({
      dogMatched: false,
      summaryLoaded: true,
      hasDraft: false,
      pendingNames: ['鸡胸牛肉餐'],
      existingNotes: '',
      clearStorage,
    });

    expect(res.shouldApply).toBe(false);
    expect(res.nextPendingNames).toEqual(['鸡胸牛肉餐']);
    expect(clearStorage).not.toHaveBeenCalled();
  });
});
