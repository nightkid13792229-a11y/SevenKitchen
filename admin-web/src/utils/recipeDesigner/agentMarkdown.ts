/**
 * 安全极简 Markdown 渲染器（用于 AI 食谱设计对话助手气泡）。
 *
 * 先对全部原文执行 HTML 转义，杜绝任意原始 HTML / XSS 注入；
 * 再按行解析标题、列表、表格、粗体/斜体、行内代码与段落。
 */

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

function renderInline(escaped: string): string {
  // 先保护行内代码片段，避免里面的 * 被当成斜体/粗体
  const codeSlots: string[] = []
  const withCodePlaceholders = escaped.replace(/`([^`\n]+)`/g, (_, code: string) => {
    const idx = codeSlots.length
    codeSlots.push(`<code class="md-inline-code">${code}</code>`)
    return `\u0000CODE${idx}\u0000`
  })

  const formatted = withCodePlaceholders
    .replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>')
    .replace(/(?<!\*)\*([^*\n]+)\*(?!\*)/g, '<em>$1</em>')

  return formatted.replace(/\u0000CODE(\d+)\u0000/g, (_, i: string) => codeSlots[Number(i)] ?? '')
}

function isTableSeparator(line: string): boolean {
  const trimmed = line.trim()
  if (!trimmed.includes('|') || !trimmed.includes('-')) return false
  return /^\|?(\s*:?-{2,}:?\s*\|)+\s*:?-{2,}:?\s*\|?$/.test(trimmed) || /^\|(\s*:?-{2,}:?\s*\|)+$/.test(trimmed)
}

function splitTableCells(line: string): string[] {
  const trimmed = line.trim().replace(/^\|/, '').replace(/\|$/, '')
  return trimmed.split('|').map((cell) => cell.trim())
}

export function renderAgentMarkdown(raw: string): string {
  const source = String(raw ?? '').replace(/\r\n?/g, '\n')
  if (!source.trim()) return ''

  const lines = source.split('\n')
  const html: string[] = []
  let i = 0

  while (i < lines.length) {
    const line = lines[i]
    const trimmed = line.trim()

    if (!trimmed) {
      i += 1
      continue
    }

    // 标题 # ~ ####
    const headingMatch = /^(#{1,4})\s+(.+)$/.exec(trimmed)
    if (headingMatch) {
      const level = headingMatch[1].length
      html.push(`<h${level} class="md-h${level}">${renderInline(escapeHtml(headingMatch[2]))}</h${level}>`)
      i += 1
      continue
    }

    // 表格：表头行 + 分隔行
    if (
      trimmed.includes('|') &&
      i + 1 < lines.length &&
      isTableSeparator(lines[i + 1])
    ) {
      const headers = splitTableCells(trimmed)
      i += 2
      const rows: string[][] = []
      while (i < lines.length && lines[i].trim().includes('|') && lines[i].trim() !== '') {
        rows.push(splitTableCells(lines[i]))
        i += 1
      }
      const headHtml = headers.map((cell) => `<th>${renderInline(escapeHtml(cell))}</th>`).join('')
      const bodyHtml = rows
        .map(
          (row) =>
            `<tr>${headers.map((_, colIdx) => `<td>${renderInline(escapeHtml(row[colIdx] ?? ''))}</td>`).join('')}</tr>`
        )
        .join('')
      html.push(
        `<div class="md-table-wrap"><table class="md-table"><thead><tr>${headHtml}</tr></thead><tbody>${bodyHtml}</tbody></table></div>`
      )
      continue
    }

    // 无序列表 - / *
    if (/^[-*]\s+/.test(trimmed)) {
      const items: string[] = []
      while (i < lines.length && /^[-*]\s+/.test(lines[i].trim())) {
        items.push(`<li>${renderInline(escapeHtml(lines[i].trim().replace(/^[-*]\s+/, '')))}</li>`)
        i += 1
      }
      html.push(`<ul class="md-ul">${items.join('')}</ul>`)
      continue
    }

    // 有序列表 1. 2.
    if (/^\d+\.\s+/.test(trimmed)) {
      const items: string[] = []
      while (i < lines.length && /^\d+\.\s+/.test(lines[i].trim())) {
        items.push(`<li>${renderInline(escapeHtml(lines[i].trim().replace(/^\d+\.\s+/, '')))}</li>`)
        i += 1
      }
      html.push(`<ol class="md-ol">${items.join('')}</ol>`)
      continue
    }

    // 普通段落（连续非空且非特殊块的行合并为同一段，内部 <br>）
    const paraLines: string[] = []
    while (i < lines.length) {
      const cur = lines[i].trim()
      if (
        !cur ||
        /^(#{1,4})\s+/.test(cur) ||
        /^[-*]\s+/.test(cur) ||
        /^\d+\.\s+/.test(cur) ||
        (cur.includes('|') && i + 1 < lines.length && isTableSeparator(lines[i + 1]))
      ) {
        break
      }
      paraLines.push(renderInline(escapeHtml(lines[i])))
      i += 1
    }
    if (paraLines.length > 0) {
      html.push(`<p class="md-p">${paraLines.join('<br>')}</p>`)
    }
  }

  return html.join('')
}
