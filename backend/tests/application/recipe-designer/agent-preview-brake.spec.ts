import {
  MAX_PREVIEWS_BEFORE_EDIT,
  shouldForceEditAfterPreview,
  shouldRejectEmptyDraftPreview,
  toolsForForcedCall,
} from '../../../src/application/recipe-designer/agent/phase-policy';
import { AGENT_TOOLS } from '../../../src/application/recipe-designer/agent/tools';

/**
 * 2026-11-30 生产事故：用户明确说「把已经确定的食材清单写入配方」，
 * 模型仍然连续试算 10 次、一次没写；更早一次在同一组食材上扫了 197 次。
 *
 * 这里守住两道刹车：
 *  1. 空草稿上的试算直接拒绝（试算没有意义，先写配方）；
 *  2. 连续试算到上限后，强制下一步调用 edit_recipe。
 */
describe('RecipeAgent 试算刹车', () => {
  describe('空草稿拒绝试算', () => {
    it('配方阶段 + 空草稿 + 试算 → 拒绝', () => {
      expect(
        shouldRejectEmptyDraftPreview({
          phase: 'DESIGN',
          toolName: 'preview_assessment',
          itemsInDraft: 0,
        }),
      ).toBe(true);
    });

    it('草稿里已有食材 → 不拒绝', () => {
      expect(
        shouldRejectEmptyDraftPreview({
          phase: 'DESIGN',
          toolName: 'preview_assessment',
          itemsInDraft: 1,
        }),
      ).toBe(false);
    });

    it('选材/方案阶段 → 不受这条规则影响', () => {
      expect(
        shouldRejectEmptyDraftPreview({
          phase: 'SELECT',
          toolName: 'preview_assessment',
          itemsInDraft: 0,
        }),
      ).toBe(false);
      expect(
        shouldRejectEmptyDraftPreview({
          phase: 'PLAN',
          toolName: 'preview_assessment',
          itemsInDraft: 0,
        }),
      ).toBe(false);
    });

    it('其它工具 → 不拒绝', () => {
      expect(
        shouldRejectEmptyDraftPreview({
          phase: 'DESIGN',
          toolName: 'edit_recipe',
          itemsInDraft: 0,
        }),
      ).toBe(false);
    });
  });

  describe('连续试算到上限强制写配方', () => {
    it('未到上限 → 不强制', () => {
      expect(
        shouldForceEditAfterPreview({
          phase: 'DESIGN',
          toolName: 'preview_assessment',
          previewsSinceEdit: MAX_PREVIEWS_BEFORE_EDIT - 1,
        }),
      ).toBe(false);
    });

    it('到上限 → 强制', () => {
      expect(
        shouldForceEditAfterPreview({
          phase: 'DESIGN',
          toolName: 'preview_assessment',
          previewsSinceEdit: MAX_PREVIEWS_BEFORE_EDIT,
        }),
      ).toBe(true);
    });

    it('方案/选材阶段不触发这条规则', () => {
      expect(
        shouldForceEditAfterPreview({
          phase: 'SELECT',
          toolName: 'preview_assessment',
          previewsSinceEdit: MAX_PREVIEWS_BEFORE_EDIT,
        }),
      ).toBe(false);
    });
  });

  describe('强制写配方时的工具表', () => {
    const names = (forced: string | null) =>
      toolsForForcedCall(AGENT_TOOLS, forced).map(
        (tool) => tool.function.name,
      );

    it('强制 edit_recipe 时拿掉试算与评估，只留写配方和必要只读', () => {
      const kept = names('edit_recipe');
      expect(kept).toContain('edit_recipe');
      expect(kept).toContain('read_draft');
      expect(kept).not.toContain('preview_assessment');
      expect(kept).not.toContain('assess');
      expect(kept).not.toContain('propose_supplement');
    });

    it('强制 assess 的行为保持不变', () => {
      expect(names('assess')).toEqual(['assess']);
    });

    it('不强制时工具表原样返回', () => {
      expect(names(null)).toEqual(AGENT_TOOLS.map((tool) => tool.function.name));
    });
  });
});
