export type StocktakeResultMode = 'preview' | 'result';

export type StocktakeDisplayStatus =
  | 'DRAFT'
  | 'SUBMITTED'
  | 'APPLIED'
  | 'REJECTED'
  | string;

export interface StocktakeDisplayLine {
  isCounted: boolean;
  withinTolerance: boolean | null;
}

export interface StocktakeDisplayContext {
  mode: StocktakeResultMode;
  status: StocktakeDisplayStatus;
  isOpening: boolean;
}

export interface StocktakeDisplayGroup<T extends StocktakeDisplayLine> {
  key: string;
  title: string;
  lines: T[];
}

export interface StocktakeLineBadge {
  text: string;
  tone: 'ok' | 'warn' | 'muted' | 'danger';
}

export function buildStocktakeResultGroups<T extends StocktakeDisplayLine>(
  lines: T[],
  ctx: StocktakeDisplayContext,
): Array<StocktakeDisplayGroup<T>> {
  const over = lines.filter(
    (line) => line.isCounted && line.withinTolerance !== true,
  );
  const auto = lines.filter(
    (line) => line.isCounted && line.withinTolerance === true,
  );
  const skipped = lines.filter((line) => !line.isCounted);

  if (ctx.isOpening) {
    const counted = [...over, ...auto];
    const countedTitle =
      ctx.mode === 'preview'
        ? '期初按实称入账'
        : ctx.status === 'REJECTED'
          ? '已驳回（未生效）'
          : '期初已入账';
    return [
      { key: 'opening', title: countedTitle, lines: counted },
      { key: 'skipped', title: '未盘', lines: skipped },
    ].filter((group) => group.lines.length > 0);
  }

  if (ctx.mode === 'result' && ctx.status === 'REJECTED') {
    return [
      {
        key: 'rejected',
        title: '已驳回（未生效）',
        lines: [...over, ...auto],
      },
      { key: 'skipped', title: '未盘', lines: skipped },
    ].filter((group) => group.lines.length > 0);
  }

  if (ctx.mode === 'result' && ctx.status === 'APPLIED') {
    return [
      { key: 'over', title: '已复核入账', lines: over },
      { key: 'auto', title: '已自动入账', lines: auto },
      { key: 'skipped', title: '未盘', lines: skipped },
    ].filter((group) => group.lines.length > 0);
  }

  return [
    {
      key: 'over',
      title: ctx.mode === 'preview' ? '大差异，待复核' : '待复核',
      lines: over,
    },
    {
      key: 'auto',
      title: ctx.mode === 'preview' ? '小差异，自动入账' : '已自动入账',
      lines: auto,
    },
    {
      key: 'skipped',
      title: '未盘',
      lines: skipped,
    },
  ].filter((group) => group.lines.length > 0);
}

export function getStocktakeLineBadge(
  line: StocktakeDisplayLine,
  ctx: StocktakeDisplayContext,
): StocktakeLineBadge {
  if (!line.isCounted) {
    return { text: '未盘', tone: 'muted' };
  }

  if (ctx.mode === 'result' && ctx.status === 'REJECTED') {
    return { text: '已驳回', tone: 'danger' };
  }

  if (ctx.isOpening) {
    return {
      text: ctx.mode === 'preview' ? '期初入账' : '期初已入账',
      tone: 'ok',
    };
  }

  if (line.withinTolerance === true) {
    return { text: '自动入账', tone: 'ok' };
  }

  if (ctx.mode === 'result' && ctx.status === 'APPLIED') {
    return { text: '已复核入账', tone: 'ok' };
  }

  return { text: '待复核', tone: 'warn' };
}

export function getStocktakeResultStatusSummary(
  ctx: StocktakeDisplayContext & {
    overCount: number;
    reviewNote?: string | null;
  },
): string {
  if (ctx.mode !== 'result') return '';

  if (ctx.status === 'REJECTED') {
    const note = String(ctx.reviewNote || '').trim();
    return note ? `已驳回（未生效）：${note}` : '已驳回（本次盘点未生效）';
  }

  if (ctx.status === 'APPLIED') {
    if (ctx.isOpening) return '期初盘点：已按实称全部入账。';
    return ctx.overCount > 0
      ? '已复核通过：全部差异已入账。'
      : '已自动入账：全部差异在容差内。';
  }

  if (ctx.status === 'SUBMITTED') {
    return '待管理员复核：容差内差异已自动入账，大差异等复核。';
  }

  return '';
}
