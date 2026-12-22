import { describe, expect, it } from 'vitest';
import {
  buildStocktakeResultGroups,
  getStocktakeLineBadge,
  getStocktakeResultStatusSummary,
  type StocktakeDisplayLine,
} from './stocktake-result-display';

interface MockLine extends StocktakeDisplayLine {
  name: string;
}

const sampleLines: MockLine[] = [
  { name: '猪肝', isCounted: true, withinTolerance: false },
  { name: '胡萝卜', isCounted: true, withinTolerance: true },
  { name: '蓝莓', isCounted: false, withinTolerance: null },
];

describe('stocktake result display status mapping', () => {
  it('marks over-tolerance lines as 已复核入账 (ok) once a routine stocktake is APPLIED', () => {
    const ctx = { mode: 'result' as const, status: 'APPLIED', isOpening: false };
    const groups = buildStocktakeResultGroups(sampleLines, ctx);

    expect(groups.map((g) => g.title)).toEqual([
      '已复核入账',
      '已自动入账',
      '未盘',
    ]);
    expect(getStocktakeLineBadge(sampleLines[0], ctx)).toEqual({
      text: '已复核入账',
      tone: 'ok',
    });
    expect(getStocktakeLineBadge(sampleLines[1], ctx)).toEqual({
      text: '自动入账',
      tone: 'ok',
    });
    expect(getStocktakeLineBadge(sampleLines[2], ctx)).toEqual({
      text: '未盘',
      tone: 'muted',
    });
    expect(
      getStocktakeResultStatusSummary({ ...ctx, overCount: 1 }),
    ).toBe('已复核通过：全部差异已入账。');
  });

  it('keeps over-tolerance lines as 待复核 (warn) while a routine stocktake is still SUBMITTED', () => {
    const ctx = {
      mode: 'result' as const,
      status: 'SUBMITTED',
      isOpening: false,
    };
    const groups = buildStocktakeResultGroups(sampleLines, ctx);

    expect(groups.map((g) => g.title)).toEqual(['待复核', '已自动入账', '未盘']);
    expect(getStocktakeLineBadge(sampleLines[0], ctx)).toEqual({
      text: '待复核',
      tone: 'warn',
    });
    expect(
      getStocktakeResultStatusSummary({ ...ctx, overCount: 1 }),
    ).toContain('待管理员复核');
  });

  it('marks all counted lines as 已驳回（未生效） when stocktake is REJECTED', () => {
    const ctx = {
      mode: 'result' as const,
      status: 'REJECTED',
      isOpening: false,
    };
    const groups = buildStocktakeResultGroups(sampleLines, ctx);

    expect(groups.map((g) => g.title)).toEqual(['已驳回（未生效）', '未盘']);
    expect(groups[0].lines.map((l) => l.name)).toEqual(['猪肝', '胡萝卜']);
    expect(getStocktakeLineBadge(sampleLines[0], ctx)).toEqual({
      text: '已驳回',
      tone: 'danger',
    });
    expect(getStocktakeLineBadge(sampleLines[1], ctx)).toEqual({
      text: '已驳回',
      tone: 'danger',
    });
    expect(
      getStocktakeResultStatusSummary({
        ...ctx,
        overCount: 1,
        reviewNote: '猪肝称重有误',
      }),
    ).toBe('已驳回（未生效）：猪肝称重有误');
  });

  it('shows 期初已入账 for opening stocktake results and 期初入账 in preview', () => {
    const resultCtx = {
      mode: 'result' as const,
      status: 'APPLIED',
      isOpening: true,
    };
    const resultGroups = buildStocktakeResultGroups(sampleLines, resultCtx);
    expect(resultGroups.map((g) => g.title)).toEqual(['期初已入账', '未盘']);
    expect(getStocktakeLineBadge(sampleLines[0], resultCtx)).toEqual({
      text: '期初已入账',
      tone: 'ok',
    });
    expect(
      getStocktakeResultStatusSummary({ ...resultCtx, overCount: 1 }),
    ).toBe('期初盘点：已按实称全部入账。');

    const previewCtx = {
      mode: 'preview' as const,
      status: 'DRAFT',
      isOpening: true,
    };
    const previewGroups = buildStocktakeResultGroups(sampleLines, previewCtx);
    expect(previewGroups.map((g) => g.title)).toEqual([
      '期初按实称入账',
      '未盘',
    ]);
    expect(getStocktakeLineBadge(sampleLines[0], previewCtx)).toEqual({
      text: '期初入账',
      tone: 'ok',
    });
  });

  it('keeps preview labels for routine drafts before submission', () => {
    const ctx = { mode: 'preview' as const, status: 'DRAFT', isOpening: false };
    const groups = buildStocktakeResultGroups(sampleLines, ctx);

    expect(groups.map((g) => g.title)).toEqual([
      '大差异，待复核',
      '小差异，自动入账',
      '未盘',
    ]);
    expect(getStocktakeLineBadge(sampleLines[0], ctx)).toEqual({
      text: '待复核',
      tone: 'warn',
    });
    expect(getStocktakeLineBadge(sampleLines[1], ctx)).toEqual({
      text: '自动入账',
      tone: 'ok',
    });
    expect(
      getStocktakeResultStatusSummary({ ...ctx, overCount: 1 }),
    ).toBe('');
  });
});
