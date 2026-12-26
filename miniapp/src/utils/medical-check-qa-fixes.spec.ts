import { describe, expect, it } from 'vitest'
import {
  buildAllergyReportSyncPayload,
  buildSingleScannedRecord,
  normalizeSharedSafetyAlerts,
  normalizeStructuredAttachmentItems,
  reattachLabRefRanges,
  shouldIncludeMedInHomeReminder,
} from './health-records'

describe('小程序看病/检查与分享质检修复 · 前后端真实契约 TDD 测试', () => {
  it('C1: 后端扁平 ALLERGY_REPORT 草稿（含大量 NEGATIVE + 少量 POSITIVE + reportMeta）绝不能把阴性翻成阳性', () => {
    const backendLikeGroups = [
      {
        type: 'ALLERGY_REPORT',
        drafts: [
          {
            allergen: '牛肉',
            level: 'NEGATIVE',
            notes: '0级',
            group: 'FOOD',
            testDate: '2026-12-10',
            testMethod: 'SERUM',
            institution: '宠爱检验中心',
            attachments: ['https://cdn.example.com/allergy.jpg'],
          },
          {
            allergen: '鸡肉',
            level: 'NEGATIVE',
            notes: '0级',
            group: 'FOOD',
            attachments: ['https://cdn.example.com/allergy.jpg'],
          },
          {
            allergen: '羊肉',
            level: 'STRONG_POSITIVE',
            notes: '4级',
            group: 'FOOD',
            attachments: ['https://cdn.example.com/allergy.jpg'],
          },
          {
            allergen: '三文鱼',
            level: 'WEAK_POSITIVE',
            notes: '1级',
            group: 'FOOD',
            attachments: ['https://cdn.example.com/allergy.jpg'],
          },
        ],
      },
    ]

    const built = buildSingleScannedRecord(backendLikeGroups, 'CHECKUP_REPORT')
    expect(built.draft).not.toBeNull()
    expect(built.draft?.checkupType).toBe('ALLERGY')
    expect(built.draft?.checkupDate).toBe('2026-12-10')
    expect(built.draft?.hospitalName).toBe('宠爱检验中心')
    expect(built.draft?.specialMeta?.testMethod).toBe('SERUM')

    const results = built.draft?.specialMeta?.results || []
    expect(results.find((r: any) => r.allergen === '牛肉')?.level).toBe('NEGATIVE')
    expect(results.find((r: any) => r.allergen === '鸡肉')?.level).toBe('NEGATIVE')
    expect(results.find((r: any) => r.allergen === '羊肉')?.level).toBe('STRONG_POSITIVE')
    // 摘要只能包含阳性项，绝不能把阴性的牛肉/鸡肉写进阳性摘要
    expect(built.draft?.findings).toContain('羊肉')
    expect(built.draft?.findings).not.toContain('牛肉')
    expect(built.draft?.findings).not.toContain('鸡肉')

    // 同步到忌口库的 payload 只能包含阳性项（羊肉、三文鱼），阴性绝不能入黑名单
    const syncPayload = buildAllergyReportSyncPayload(built.draft)
    expect(syncPayload).not.toBeNull()
    expect(syncPayload?.results.map((r) => r.allergen)).toEqual(['羊肉', '三文鱼'])
  })

  it('C2: 后端 GENETIC_REPORT 草稿（outcome / rawResult / safetyAlert）无损保留，转诊单对象型 safetyAlerts 正确渲染 MDR1 红线', () => {
    const geneticGroups = [
      {
        type: 'GENETIC_REPORT',
        drafts: [
          {
            checkupDate: '2026-11-20',
            checkupType: 'GENETIC',
            hospitalName: '中农基因',
            findings: 'MDR1 纯合突变',
            recommendations: '禁用伊维菌素',
            specialMeta: {
              kind: 'GENETIC',
              items: [
                {
                  gene: 'MDR1',
                  label: '多药耐药基因(MDR1)',
                  outcome: 'HIGH_RISK',
                  rawResult: '纯合突变 (-/-)',
                  safetyAlert: '禁用伊维菌素等大环内酯类药物',
                },
                {
                  gene: 'DM',
                  label: '退行性脊髓病(DM)',
                  outcome: 'CLEAR',
                  rawResult: '正常 (+/+)',
                },
              ],
            },
          },
        ],
      },
    ]

    const built = buildSingleScannedRecord(geneticGroups, 'CHECKUP_REPORT')
    const items = built.draft?.specialMeta?.items || []
    expect(items[0]).toMatchObject({
      gene: 'MDR1',
      outcome: 'HIGH_RISK',
      rawResult: '纯合突变 (-/-)',
      safetyAlert: '禁用伊维菌素等大环内酯类药物',
    })

    // 后端 getPublicShare 实际返回的是对象型 safetyAlerts
    const backendShareSnapshot = {
      safetyAlerts: {
        foodAllergies: [{ allergen: '牛肉', certainty: 'CONFIRMED' }],
        vaccineReactions: [
          {
            id: 'v1',
            date: '2026-05-01',
            vaccineName: '卫佳捌',
            reactionTags: ['脸部水肿'],
            notes: '',
          },
        ],
        geneticAlerts: [
          {
            recordId: 'c1',
            date: '2026-11-20',
            gene: 'MDR1',
            label: '多药耐药基因(MDR1)',
            outcome: 'HIGH_RISK',
            rawResult: '纯合突变 (-/-)',
            safetyAlert: '禁用伊维菌素等大环内酯类药物',
          },
        ],
      },
      summary: {},
    }

    const alerts = normalizeSharedSafetyAlerts(backendShareSnapshot)
    expect(alerts.some((a) => a.kind === 'GENETIC' && a.title.includes('MDR1'))).toBe(true)
    expect(alerts.some((a) => a.kind === 'ALLERGY' && a.title.includes('牛肉'))).toBe(true)
    expect(alerts.some((a) => a.kind === 'VACCINE_REACTION' && a.title.includes('卫佳捌'))).toBe(true)
  })

  it('C6: 原文编辑/单行切换重新解析化验单时，无损回填原始仪器参考范围 refRange', () => {
    const originalItems = [
      {
        group: '生化',
        name: 'ALT',
        value: '144',
        unit: 'U/L',
        refRange: '10-100',
        flag: '偏高',
        abnormal: true,
      },
      {
        group: '生化',
        name: 'CREA',
        value: '1.1',
        unit: 'mg/dL',
        refRange: '0.5-1.8',
      },
    ]

    const reparsedWithoutRef = [
      { group: '生化', name: 'ALT', value: '120', unit: 'U/L', flag: '偏高', abnormal: true },
      { group: '生化', name: 'CREA', value: '1.1', unit: 'mg/dL' },
    ]

    const restored = reattachLabRefRanges(reparsedWithoutRef, originalItems)
    expect(restored[0].refRange).toBe('10-100')
    expect(restored[1].refRange).toBe('0.5-1.8')
  })

  it('I3 & I5: 院内打针与按需用药绝不进入居家用药提醒；附件双向保留 label/name 与合法时长', () => {
    expect(shouldIncludeMedInHomeReminder({ name: '赛瑞宁', mode: 'IN_CLINIC' })).toBe(false)
    expect(shouldIncludeMedInHomeReminder({ name: '蒙脱石散', mode: 'AS_NEEDED' })).toBe(false)
    expect(shouldIncludeMedInHomeReminder({ name: '匹莫苯丹', mode: 'LONG_TERM' })).toBe(true)
    expect(shouldIncludeMedInHomeReminder({ name: '泼尼松龙', mode: 'EVERY_OTHER_DAY' })).toBe(true)
    expect(shouldIncludeMedInHomeReminder({ name: '多西环素', mode: 'DAILY' })).toBe(true)

    const atts = normalizeStructuredAttachmentItems([
      {
        url: 'https://cdn.example.com/xray.jpg',
        category: 'IMAGING',
        label: '胸部X光侧位',
      },
      {
        url: 'https://cdn.example.com/cough.mp4',
        category: 'SYMPTOM_VIDEO',
        name: '夜间咳嗽',
        durationSec: 0.6,
      },
    ])
    expect(atts[0]).toMatchObject({ label: '胸部X光侧位', name: '胸部X光侧位' })
    expect(atts[1]).toMatchObject({ label: '夜间咳嗽', name: '夜间咳嗽', durationSec: 1 })
  })
})
