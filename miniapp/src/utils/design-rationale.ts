/**
 * 「设计思路」纯文本 → 段落数组（2026-11-29）
 *
 * 后端交付快照里是一段面向顾客的纯文本，顾客端不渲染富文本：
 *   · 空行（连续 1 个以上换行）分段；
 *   · 没有空行的老内容退回按单换行分 —— 老板在后台一行一行写也不会挤成一段；
 *   · 每段去掉首尾空白，空段丢弃；空串 / 纯空白 / null 一律返回空数组，
 *     页面据此整块不渲染。
 *
 * 换行先统一成 `\n`：库里的历史内容可能带 Windows 的 `\r\n`。
 */
export function splitDesignRationale(value: string | null | undefined): string[] {
  const normalized = String(value ?? '')
    .replace(/\r\n?/g, '\n')
    .trim();
  if (!normalized) return [];

  const blocks = normalized
    .split(/\n{2,}/)
    .map((part) => part.trim())
    .filter(Boolean);
  if (blocks.length > 1) return blocks;

  return normalized
    .split(/\n/)
    .map((part) => part.trim())
    .filter(Boolean);
}
