import { describe, expect, it } from 'vitest'
import { renderAgentMarkdown } from '../agentMarkdown'

describe('renderAgentMarkdown (safe XSS-escaped markdown renderer)', () => {
  it('escapes raw HTML tags and script injection attempts', () => {
    const out = renderAgentMarkdown(
      '<script>alert(1)</script><img src=x onerror="alert(2)"> **安全加粗**'
    )
    expect(out).not.toContain('<script>')
    expect(out).not.toContain('<img')
    expect(out).toContain('&lt;script&gt;alert(1)&lt;/script&gt;')
    expect(out).toContain('<strong>安全加粗</strong>')
  })

  it('renders headings, lists, inline code and markdown tables', () => {
    const md = [
      '## 营养评估结论',
      '- **粗蛋白**：`32%` 达标',
      '- **脂肪**：控制到位',
      '',
      '1. 第一步预煮紫薯',
      '2. 第二步拌入鱼油',
      '',
      '| 营养素 | 当前值 | 目标 |',
      '| --- | --- | --- |',
      '| 粗脂肪 | 10% | ≤14% |',
    ].join('\n')

    const html = renderAgentMarkdown(md)
    expect(html).toContain('<h2 class="md-h2">营养评估结论</h2>')
    expect(html).toContain('<ul class="md-ul">')
    expect(html).toContain('<ol class="md-ol">')
    expect(html).toContain('<code class="md-inline-code">32%</code>')
    expect(html).toContain('<table class="md-table">')
    expect(html).toContain('<td>10%</td>')
  })
})
