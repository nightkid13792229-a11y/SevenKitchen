import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  buildHealthVisitPayload,
  buildHealthVisitSummary,
  defaultMedicationTimesForFreq,
  isFollowUpPendingOnDate,
  isMedicationActiveOnDate,
  mergeScannedReportDrafts,
  normalizeStructuredMedicationItems,
  resolveHealthAttachmentPreviewType,
  resolveHealthAttachmentSelectionError,
  resolveMedicationCourseDates,
  sanitizeCheckupSummaryText,
} from './health-records'
import { formatStructuredLabItemsToText } from './lab-values'
import { resolveMedicationCalendarTiming } from './phone-calendar'

describe('Health UX V2 — 用药日历精准到期与防多喂药底线', () => {
  it('5天疗程严格锚定到第5天 23:59:59 结束，绝不多响1天', () => {
    const nowMs = Date.parse('2026-12-15T08:00:00+08:00')
    const res = resolveMedicationCalendarTiming({
      startHour: 9,
      startMinute: 0,
      days: 5,
      startDate: '2026-12-15',
      nowMs,
    })

    expect(res.expired).toBe(false)
    expect(res.isSingleOccurrence).toBe(false)
    expect(res.startDate).toBe('2026-12-15')
    expect(res.endDate).toBe('2026-12-19')
    expect(res.firstRingDate).toBe('2026-12-15')
    expect(res.repeatEndTime).toBe(Math.floor(Date.parse('2026-12-19T23:59:59+08:00') / 1000))
  })

  it('中途补加日历不顺延原始停药日，最后一天补加走单次提醒', () => {
    const nowMs = Date.parse('2026-12-19T08:00:00+08:00')
    const res = resolveMedicationCalendarTiming({
      startHour: 9,
      startMinute: 0,
      days: 5,
      startDate: '2026-12-15',
      nowMs,
    })

    expect(res.expired).toBe(false)
    expect(res.endDate).toBe('2026-12-19')
    expect(res.firstRingDate).toBe('2026-12-19')
    expect(res.isSingleOccurrence).toBe(true)
  })

  it('已过停药日（或最后一天钟点已过）明确标记 expired，拒绝写入过时提醒', () => {
    const nowMs = Date.parse('2026-12-19T10:00:00+08:00')
    const res = resolveMedicationCalendarTiming({
      startHour: 9,
      startMinute: 0,
      days: 5,
      startDate: '2026-12-15',
      nowMs,
    })

    expect(res.expired).toBe(true)
    expect(res.toastText).toContain('12-19')
  })

  it('支持超过 30 天的长期疗程并封顶 365 天，且默认频次仅支持每日 1/2/3 次', () => {
    const nowMs = Date.parse('2026-12-15T08:00:00+08:00')
    const longRes = resolveMedicationCalendarTiming({
      startHour: 9,
      days: 60,
      startDate: '2026-12-15',
      nowMs,
    })
    expect(longRes.expired).toBe(false)
    expect(longRes.endDate).toBe('2027-02-12')

    expect(defaultMedicationTimesForFreq(1)).toEqual(['09:00'])
    expect(defaultMedicationTimesForFreq(2)).toEqual(['08:00', '20:00'])
    expect(defaultMedicationTimesForFreq(3)).toEqual(['08:00', '13:00', '20:00'])
  })
})

describe('Health UX V2 — 提醒自动过期与首页无事隐身过滤', () => {
  it('已痊愈记录的在吃药与复诊全部隐身；超过疗程结束日的药物自动隐身', () => {
    const med = {
      name: '速诺',
      freq: 2 as const,
      days: 5,
      startDate: '2026-12-10',
      times: ['08:00', '20:00'],
    }
    expect(isMedicationActiveOnDate(med, '2026-12-14', '2026-12-10', 'TREATING')).toBe(true)
    expect(isMedicationActiveOnDate(med, '2026-12-15', '2026-12-10', 'TREATING')).toBe(false)
    expect(isMedicationActiveOnDate(med, '2026-12-12', '2026-12-10', 'RECOVERED')).toBe(false)

    // 老数据无天数：非慢性病超 30 天自动隐身，慢性观察持续有效
    const legacy = { name: '保肝片' }
    expect(isMedicationActiveOnDate(legacy, '2026-12-15', '2026-10-01', 'TREATING')).toBe(false)
    expect(isMedicationActiveOnDate(legacy, '2026-12-15', '2026-10-01', 'CHRONIC')).toBe(true)
  })

  it('复诊/复查超过 7 天逾期或已痊愈自动隐身', () => {
    expect(isFollowUpPendingOnDate('2026-12-15', '2026-12-20', 'medical', 'TREATING')).toBe(true)
    expect(isFollowUpPendingOnDate('2026-12-15', '2026-12-22', 'checkup')).toBe(true)
    expect(isFollowUpPendingOnDate('2026-12-15', '2026-12-23', 'checkup')).toBe(false)
    expect(isFollowUpPendingOnDate('2026-12-20', '2026-12-15', 'medical', 'RECOVERED')).toBe(false)
  })

  it('resolveMedicationCourseDates 精准计算起止日期', () => {
    expect(resolveMedicationCourseDates({ name: '速诺', days: 7 }, '2026-12-15')).toEqual({
      startDate: '2026-12-15',
      endDate: '2026-12-21',
      days: 7,
    })
  })
})

describe('Health UX V2 — 多页扫描合并、全格式文档、化验分组与载荷', () => {
  it('mergeScannedReportDrafts 按药名合并结构化 medicationItems，不产生 [object Object]', () => {
    const [merged] = mergeScannedReportDrafts([
      {
        visitDate: '2026-12-15',
        diagnosis: '急性胃肠炎',
        medications: ['速诺'],
        medicationItems: [{ name: '速诺', freq: 2, days: 5 }],
      },
      {
        medications: ['速诺', '益生菌'],
        medicationItems: [
          { name: '速诺', freq: 2, days: 7 },
          { name: '益生菌', freq: 1, days: 14 },
        ],
      },
    ])

    const items = normalizeStructuredMedicationItems(merged.medicationItems, merged.medications, '2026-12-15')
    expect(items.map((x) => x.name)).toEqual(['速诺', '益生菌'])
    expect(items[0].freq).toBe(2)
    expect(items[0].days).toBe(5)
    expect(items[1].days).toBe(14)
    expect(JSON.stringify(merged.medicationItems)).not.toContain('[object Object]')
  })

  it('Word / Excel / PDF 附件识别与校验兼容大小写、query 与 hash', () => {
    expect(resolveHealthAttachmentPreviewType('https://cdn.test/a/Report.DOCX?sign=1#p2')).toBe('docx')
    expect(resolveHealthAttachmentPreviewType('https://cdn.test/a/legacy.DOC')).toBe('doc')
    expect(resolveHealthAttachmentPreviewType('https://cdn.test/a/Lab.XLSX?v=2')).toBe('xlsx')
    expect(resolveHealthAttachmentPreviewType('https://cdn.test/a/Lab.XLS')).toBe('xls')
    expect(resolveHealthAttachmentSelectionError('document', '检验单.XLSX')).toBeNull()
    expect(resolveHealthAttachmentSelectionError('document', '病历.docx')).toBeNull()
    expect(resolveHealthAttachmentSelectionError('document', 'report.exe')).toContain('PDF / Word / Excel')
  })

  it('formatStructuredLabItemsToText 按 group 合并分组且不再拼接 [参考 ...]', () => {
    const text = formatStructuredLabItemsToText([
      { name: 'ALT', value: '120', unit: 'U/L', flag: '偏高', group: '生化', refRange: '10-100' },
      { name: 'WBC', value: '18.5', unit: '10^9/L', flag: '偏高', group: '血常规', refRange: '6-17' },
      { name: 'AST', value: '45', unit: 'U/L', flag: '正常', group: '生化', refRange: '0-50' },
    ])

    expect(text).not.toContain('[参考')
    // 两个生化项合并到同一个分组下，不再重复输出两个生化标题行
    expect(text.match(/^生化$/gm)?.length).toBe(1)
    expect(text.indexOf('生化')).toBeLessThan(text.indexOf('血常规'))
  })

  it('buildHealthVisitPayload 支持体检 followUpDate、看病 medicationItems 与显式清空 labItems=[]', () => {
    const checkupPayload = buildHealthVisitPayload('checkup', {
      checkupDate: '2026-12-15',
      hospital: '瑞鹏',
      summary: '年度体检正常',
      followUpDate: '2027-06-15',
      labItems: [],
      labValues: '',
    })
    expect(checkupPayload.followUpDate).toBe('2027-06-15')
    expect(checkupPayload.labItems).toEqual([])
    expect(checkupPayload.labValues).toBeNull()

    const medicalPayload = buildHealthVisitPayload('medical', {
      visitDate: '2026-12-15',
      diagnosis: '急性胃肠炎',
      medicationItems: [{ name: '速诺', freq: 2, days: 5 }],
      labItems: [],
      labValues: '',
    })
    expect(medicalPayload.medications).toEqual(['速诺'])
    expect(medicalPayload.medicationItems).toHaveLength(1)
    expect(medicalPayload.medicationItems?.[0]?.startDate).toBe('2026-12-15')
    expect(medicalPayload.medicationItems?.[0]?.days).toBe(5)
    expect(medicalPayload.labItems).toEqual([])
    expect(medicalPayload.labValues).toBeNull()
  })

  it('过滤体检仪器样板注释（如 cCRP:无提示意义或基本正常;），卡片回退为可读的体检大类标题', () => {
    expect(sanitizeCheckupSummaryText('cCRP:无提示意义或基本正常;')).toBe('')
    expect(sanitizeCheckupSummaryText('本结果仅对本次样本负责；轻度脂肪肝')).toBe('轻度脂肪肝')
    expect(sanitizeCheckupSummaryText('血常规与生化未见明显异常')).toBe('血常规与生化未见明显异常')

    const summaryWithGroups = buildHealthVisitSummary('checkup', {
      checkupType: 'ROUTINE',
      summary: 'cCRP:无提示意义或基本正常;',
      labItems: [
        { group: '血常规', name: 'WBC', value: '12' },
        { group: '血生化', name: 'ALT', value: '120', flag: '偏高' },
        { group: '尿常规', name: 'PRO', value: '阴性' },
      ],
      attachments: ['https://cdn.test/1.jpg'],
    })
    expect(summaryWithGroups.title).toBe('常规体检（血常规 · 血生化等）')

    const summaryWithoutGroups = buildHealthVisitSummary('checkup', {
      checkupType: 'ROUTINE',
      summary: 'cCRP:无提示意义或基本正常;',
      attachments: ['https://cdn.test/1.jpg'],
    })
    expect(summaryWithoutGroups.title).toBe('常规体检')
  })

  it('防重复渲染回归：HealthRecordsSection 中 <template v-else> 必须紧跟 isVisitMode 分支关闭，绝不重复画出旧卡片', () => {
    const src = readFileSync(
      resolve(process.cwd(), 'src/components/dog-profile/HealthRecordsSection.vue'),
      'utf-8',
    )
    const elseIdx = src.lastIndexOf('<template v-else>')
    expect(elseIdx).toBeGreaterThan(-1)
    const beforeElse = src.slice(Math.max(0, elseIdx - 120), elseIdx)
    // <template v-else> 前紧邻的闭合标签必须是 </template>，不能被 sibling <view v-if="..."> 劫持
    expect(beforeElse.replace(/<!--[\s\S]*?-->/g, '').trim().endsWith('</template>')).toBe(true)
  })
})
