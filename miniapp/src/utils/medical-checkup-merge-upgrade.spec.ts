import { afterEach, describe, expect, it, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import {
  dedupeStructuredLabItems,
  evaluateCrossPageEntityConsistency,
  evaluateLabDoubts,
  formatStructuredLabItemsToText,
  isAbnormalLabFlag,
  isLabTitleLine,
  normalizeLabFlag,
  normalizeLabItemKey,
  parseLabRow,
  summarizeStructuredLabItems,
} from './lab-values'
import {
  buildHealthVisitPayload,
  buildSingleScannedRecord,
  dedupeLabValues,
  getBeijingTodayDateString,
  getHealthVisitValidationError,
  mergeHealthVisitRecords,
  resolveMedicalStatusToggle,
} from './health-records'
import {
  addFollowUpPhoneCalendar,
  addMedicationPhoneCalendar,
  resolveMedicationCalendarTiming,
} from './phone-calendar'
import {
  fetchFollowUpReminderSummary,
  requestFollowUpSubscribe,
} from './followup-reminder'
import { dogApi } from '../api/dogs'

function readSrc(relPath: string): string {
  return readFileSync(resolve(process.cwd(), relPath), 'utf-8')
}

describe('看病/体检合并升级：化验准确性与结构化工具', () => {
  it('isAbnormalLabFlag 完整覆盖各类高低/阳性/星号异常标记，并排除正常阴性标记', () => {
    const abnormalCases = [
      'H',
      'L',
      'HIGH',
      'LOW',
      '↑',
      '↓',
      '+',
      '++',
      '+++',
      '阳性',
      '弱阳性',
      '强阳性',
      '异常',
      '*',
    ]
    for (const flag of abnormalCases) {
      expect(isAbnormalLabFlag(flag)).toBe(true)
    }

    const normalCases = ['', 'N', 'NORMAL', '阴性', '正常', '-']
    for (const flag of normalCases) {
      expect(isAbnormalLabFlag(flag)).toBe(false)
    }

    expect(normalizeLabFlag('high')).toBe('偏高')
    expect(normalizeLabFlag('low')).toBe('偏低')
    expect(normalizeLabFlag('阳性')).toBe('阳性')
    expect(normalizeLabFlag('阴性')).toBe('阴性')
  })

  it('定性化验行不被误判为分组小标题且能完整解析，而带括号大标题仍识别为分组标题', () => {
    expect(isLabTitleLine('血常规（五分类52项）')).toBe(true)
    expect(isLabTitleLine('生化检测（肝肾功12项）')).toBe(true)

    const qualitativeLines = [
      '犬胰腺炎试纸(cPL) 阳性',
      '尿蛋白(PRO) 阴性',
      '尿潜血 +++',
      '弓形虫抗体(IgM) 弱阳性',
    ]
    for (const line of qualitativeLines) {
      expect(isLabTitleLine(line)).toBe(false)
      const parsed = parseLabRow(line)
      expect(parsed.name.length).toBeGreaterThan(0)
      expect(parsed.value.length).toBeGreaterThan(0)
    }
  })

  it('dedupeLabValues 保留括号语义区分总钙与离子钙，并保留有效异常标记', () => {
    const input = [
      '血钙(总钙) 2.55 mmol/L',
      '血钙(离子钙) 1.12 mmol/L L',
      '血钙(总钙) 2.55 mmol/L',
      '尿蛋白(PRO) 阴性',
      '尿潜血 +++',
    ].join('\n')

    const deduped = dedupeLabValues(input)
    const lines = deduped.split('\n').filter(Boolean)
    expect(lines).toContain('血钙(总钙) 2.55 mmol/L')
    expect(lines).toContain('血钙(离子钙) 1.12 mmol/L L')
    expect(lines.filter((line) => line.includes('血钙(总钙)')).length).toBe(1)
    expect(lines).toContain('尿蛋白(PRO) 阴性')
    expect(lines).toContain('尿潜血 +++')
    expect(normalizeLabItemKey('血钙(总钙)')).not.toBe(
      normalizeLabItemKey('血钙(离子钙)'),
    )
  })

  it('dedupeStructuredLabItems 合并重复指标并优先保留异常标记与参考范围', () => {
    const merged = dedupeStructuredLabItems([
      {
        name: 'ALT(谷丙转氨酶)',
        value: '145',
        unit: 'U/L',
        flag: '',
        refRange: '',
        abnormal: false,
      },
      {
        name: 'ALT(谷丙转氨酶)',
        value: '145',
        unit: 'U/L',
        flag: 'H',
        refRange: '10-125',
        abnormal: true,
      },
    ])
    expect(merged).toHaveLength(1)
    expect(merged[0].flag).toBe('偏高')
    expect(merged[0].abnormal).toBe(true)
    expect(merged[0].refRange).toBe('10-125')

    const text = formatStructuredLabItemsToText(merged)
    expect(text).toContain('ALT(谷丙转氨酶)')
    expect(text).toContain('145')
    const summary = summarizeStructuredLabItems(merged)
    expect(summary.abnormalCount).toBe(1)
  })

  it('evaluateLabDoubts 标出数值范围冲突/缺标志等疑点项，正常合规项不被误标', () => {
    const evaluated = evaluateLabDoubts(
      [
        // 1. 在参考范围内却带 H 异常标记 -> 矛盾疑点
        {
          name: 'ALT',
          value: '55',
          unit: 'U/L',
          refRange: '10-125',
          flag: 'H',
          abnormal: true,
        },
        // 2. 超出参考范围却无标记 -> 矛盾疑点
        {
          name: 'CREA',
          value: '260',
          unit: 'umol/L',
          refRange: '44-159',
          flag: '',
          abnormal: false,
        },
        // 3. 完整正常的指标 -> 无疑点
        {
          name: 'ALP',
          value: '60',
          unit: 'U/L',
          refRange: '20-150',
          flag: '',
          abnormal: false,
        },
        // 4. 缺失数值 -> 疑点
        {
          name: 'TBIL',
          value: '',
          unit: 'umol/L',
          refRange: '0-15',
          flag: '',
          abnormal: false,
        },
      ],
      ['第1页：RBC 数值附近有反光请核对'],
    )

    expect(Boolean(evaluated[0].doubtReason)).toBe(true)
    expect(Boolean(evaluated[1].doubtReason)).toBe(true)
    expect(evaluated[2].doubtReason).toBeFalsy()
    expect(Boolean(evaluated[3].doubtReason)).toBe(true)
  })

  it('evaluateCrossPageEntityConsistency 检测跨页宠物名不一致与跨页日期跨度过长', () => {
    const warnings = evaluateCrossPageEntityConsistency({
      dogName: '豆包',
      pages: [
        { page: 1, patientName: '球球', date: '2026-10-01' },
        { page: 2, patientName: '球球', date: '2026-12-01' },
      ],
    })
    expect(warnings.length).toBeGreaterThanOrEqual(2)
    expect(warnings.some((w) => w.kind === 'patient_name_mismatch')).toBe(true)
    expect(warnings.some((w) => w.kind === 'date_mismatch')).toBe(true)
  })
})

describe('看病/体检合并升级：日期防呆、抗体拦截与无损切类', () => {
  it('getHealthVisitValidationError 拦截未来日期及复诊早于就诊日期', () => {
    const fixedNow = Date.parse('2026-12-10T10:00:00+08:00')
    expect(getBeijingTodayDateString(fixedNow)).toBe('2026-12-10')

    expect(
      getHealthVisitValidationError(
        'medical',
        { visitDate: '2026-12-12', diagnosis: '急性肠胃炎' },
        fixedNow,
      ),
    ).toContain('不能晚于今天')

    expect(
      getHealthVisitValidationError(
        'medical',
        {
          visitDate: '2026-12-10',
          diagnosis: '急性肠胃炎',
          followUpDate: '2026-12-08',
        },
        fixedNow,
      ),
    ).toContain('不能早于')

    expect(
      getHealthVisitValidationError(
        'medical',
        {
          visitDate: '2026-12-09',
          diagnosis: '急性肠胃炎',
          followUpDate: '2026-12-16',
        },
        fixedNow,
      ),
    ).toBeNull()
  })

  it('buildSingleScannedRecord 支持入库前看病/体检无损互切，并拦截抗体报告进疫苗板块', () => {
    const groups = [
      {
        type: 'MEDICAL_RECORD',
        drafts: [
          {
            visitDate: '2026-12-09',
            hospitalName: '芭比堂动物医院',
            diagnosis: '轻度胰腺炎',
            symptoms: '软便、食欲差',
            vitals: '体温 38.9℃',
            medications: '奥美拉唑',
            followUpDate: '2026-12-16',
            labValues: '犬胰腺炎试纸(cPL) 阳性',
            labItems: [
              {
                name: '犬胰腺炎试纸(cPL)',
                value: '阳性',
                unit: '',
                flag: '阳性',
                abnormal: true,
              },
            ],
            recommendations: '低脂饮食 7 天后复查',
          },
        ],
      },
      {
        type: 'ANTIBODY_REPORT',
        drafts: [{ antibodyDate: '2026-12-09', summary: '狂犬抗体 2.0 IU/ml' }],
      },
    ]

    const asMedical = buildSingleScannedRecord(groups, 'MEDICAL_RECORD')
    expect(asMedical.draft?.diagnosis).toBe('轻度胰腺炎')
    expect(asMedical.draft?.hospitalName).toBe('芭比堂动物医院')
    expect(asMedical.draft?.followUpDate).toBe('2026-12-16')
    expect(asMedical.ignored.some((i) => i.type === 'ANTIBODY_REPORT')).toBe(
      true,
    )

    // 同一份结果切换为体检时不丢医院、建议、化验与复诊日期
    const asCheckup = buildSingleScannedRecord(groups, 'CHECKUP_REPORT')
    expect(asCheckup.draft?.checkupDate).toBe('2026-12-09')
    expect(asCheckup.draft?.hospitalName).toBe('芭比堂动物医院')
    expect(asCheckup.draft?.recommendations).toBe('低脂饮食 7 天后复查')
    expect(asCheckup.draft?.labValues).toContain('犬胰腺炎试纸(cPL)')
    expect(asCheckup.draft?.followUpDate).toBe('2026-12-16')
    expect(asCheckup.draft?.notes).toContain('症状：软便、食欲差')
    expect(asCheckup.draft?.notes).toContain('体征：体温 38.9℃')
  })

  it('mergeHealthVisitRecords、状态快捷切换与载荷构建保持双表隔离与默认治疗中', () => {
    const merged = mergeHealthVisitRecords(
      [{ id: 'm1', visitDate: '2026-12-09', diagnosis: '皮肤感染', status: 'TREATING' }],
      [{ id: 'c1', checkupDate: '2026-12-10', labValues: 'ALT 160 H', recommendations: '护肝饮食' }],
    )
    expect(merged[0].__visitKind).toBe('checkup')
    expect(merged[1].__visitKind).toBe('medical')

    expect(resolveMedicalStatusToggle({ status: 'TREATING' }).status).toBe(
      'RECOVERED',
    )
    expect(resolveMedicalStatusToggle({ status: 'RECOVERED' }).status).toBe(
      'TREATING',
    )

    const payload = buildHealthVisitPayload('medical', {
      visitDate: '2026-12-09',
      diagnosis: '肠胃炎',
      hospitalName: '瑞派宠物医院',
    })
    expect(payload.status).toBe('TREATING')
    expect(payload.hospitalName).toBe('瑞派宠物医院')
  })
})

describe('看病/体检合并升级：手机日历与微信订阅提醒', () => {
  const originalWx = (globalThis as any).wx
  const originalUni = (globalThis as any).uni

  afterEach(() => {
    ;(globalThis as any).wx = originalWx
    ;(globalThis as any).uni = originalUni
    vi.restoreAllMocks()
  })

  it('resolveMedicationCalendarTiming 在已过当天提醒点时顺延到明天', () => {
    const before9 = Date.parse('2026-12-10T08:15:00+08:00')
    const after9 = Date.parse('2026-12-10T10:15:00+08:00')
    const t1 = resolveMedicationCalendarTiming(9, 7, before9)
    const t2 = resolveMedicationCalendarTiming(9, 7, after9)
    expect(t2.startTime - t1.startTime).toBe(86400)
    expect(t1.toastText).toContain('今日起')
    expect(t2.toastText).toContain('明日起')
  })

  it('addMedicationPhoneCalendar 优先写重复日历并在不支持时降级单次日历', async () => {
    const showToast = vi.fn()
    const addPhoneRepeatCalendar = vi.fn(({ success }) => success?.())
    const addPhoneCalendar = vi.fn(({ success }) => success?.())
    ;(globalThis as any).uni = { showToast }
    ;(globalThis as any).wx = { addPhoneRepeatCalendar, addPhoneCalendar }

    const okRepeat = await addMedicationPhoneCalendar({
      dogName: '豆包',
      medicationName: '速诺',
      days: 5,
      nowMs: Date.parse('2026-12-10T08:00:00+08:00'),
    })
    expect(okRepeat).toBe(true)
    expect(addPhoneRepeatCalendar).toHaveBeenCalledTimes(1)
    expect(addPhoneRepeatCalendar.mock.calls[0][0].repeatInterval).toBe('day')

    // 当重复日历接口缺失时自动降级 addPhoneCalendar
    ;(globalThis as any).wx = { addPhoneCalendar }
    const okSingle = await addMedicationPhoneCalendar({
      dogName: '豆包',
      medicationName: '莫比新',
    })
    expect(okSingle).toBe(true)
    expect(addPhoneCalendar).toHaveBeenCalledTimes(1)
  })

  it('addFollowUpPhoneCalendar 写入复诊日程并附带响铃', async () => {
    const showToast = vi.fn()
    const addPhoneCalendar = vi.fn(({ success }) => success?.())
    ;(globalThis as any).uni = { showToast }
    ;(globalThis as any).wx = { addPhoneCalendar }

    const ok = await addFollowUpPhoneCalendar({
      dogName: '豆包',
      followUpDate: '2026-12-20',
      diagnosis: '复查血常规',
      hospitalName: '芭比堂动物医院',
      nowMs: Date.parse('2026-12-10T09:00:00+08:00'),
    })
    expect(ok).toBe(true)
    expect(addPhoneCalendar).toHaveBeenCalledTimes(1)
    expect(addPhoneCalendar.mock.calls[0][0].alarm).toBe(true)
    expect(addPhoneCalendar.mock.calls[0][0].title).toContain('复诊提醒')
  })

  it('fetchFollowUpReminderSummary 与 requestFollowUpSubscribe 正确处理模板订阅与同步', async () => {
    const showToast = vi.fn()
    const requestSubscribeMessage = vi.fn(({ tmplIds, success }) =>
      success?.({ [tmplIds[0]]: 'accept' }),
    )
    ;(globalThis as any).uni = { showToast, requestSubscribeMessage }
    vi.spyOn(dogApi, 'getFollowUpReminderSummary').mockResolvedValue({
      code: 0,
      data: {
        templateId: 'tmpl_followup_001',
        items: [
          {
            medicalRecordId: 'rec_1',
            dogId: 'dog_1',
            dogName: '豆包',
            diagnosis: '耳道炎',
            followUpDate: '2026-12-15',
            medications: ['耳肤灵'],
            hospitalName: '芭比堂',
            daysUntil: 5,
            remainingQuota: 0,
          },
        ],
      },
    } as any)
    vi.spyOn(dogApi, 'subscribeFollowUpReminder').mockResolvedValue({
      code: 0,
      data: { remainingQuota: 1 },
    } as any)

    const summary = await fetchFollowUpReminderSummary()
    expect(summary.templateId).toBe('tmpl_followup_001')
    expect(summary.items).toHaveLength(1)

    const res = await requestFollowUpSubscribe({
      dogId: 'dog_1',
      templateId: summary.templateId,
    })
    expect(res.accepted).toBe(true)
    expect(res.remainingQuota).toBe(1)
  })
})

describe('看病/体检合并升级：8大交互闭环与底线静态契约', () => {
  it('顶部4变3页签、子筛选、轻胶囊、3层卡片、详情抽屉与专属无跨类编辑器齐全', () => {
    const pageSrc = readSrc('src/pages/dog-profile-health/index.vue')
    const listSrc = readSrc('src/components/dog-profile/HealthRecordsSection.vue')
    const editorSrc = readSrc('src/components/dog-profile/HealthVisitEditor.vue')
    const scanSrc = readSrc('src/components/dog-profile/HealthDocumentScan.vue')
    const workbenchSrc = readSrc('src/components/dog-profile/HealthScanWorkbench.vue')

    // 1. 顶部3页签（「看病 / 体检」合并，无独立 checkup 一级 tab）
    expect(pageSrc).toContain("label: '看病 / 体检'")
    expect(pageSrc).not.toContain("{ key: 'checkup', label:")

    // 2. 详情抽屉、状态快捷切换、右上角编辑直开锁定表单、+ 记复诊、复诊提醒抽屉、三选一菜单
    expect(listSrc).toContain('openRecordDetail')
    expect(listSrc).toContain('openEditFromDetail')
    expect(listSrc).toContain('openFollowUpFromRecord')
    expect(listSrc).toContain('openReminderManager')
    expect(listSrc).toContain('openManualMenu')
    expect(listSrc).toContain('extractHealthText')

    // 3. 编辑器去掉独立体检类型与接诊兽医输入、无跨类切换、清理临时附件
    const editorNoComments = editorSrc
      .replace(/<!--[\s\S]*?-->/g, '')
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/\/\/.*/g, '')
    expect(editorNoComments).not.toContain('接诊兽医')
    expect(editorNoComments).not.toContain('体检类型')
    expect(editorSrc).toContain('cleanupTempHealthAttachments')

    // 4. V2 90% 聚焦核对台与多图并发/混传（支持 看病/体检 切换与全链路 Word/Excel）
    expect(workbenchSrc).toContain('原图(')
    expect(workbenchSrc).toContain('selectTargetType')
    expect(workbenchSrc).toContain("emit('discard')")
    expect(listSrc).toContain('onWorkbenchDiscard')
    expect(listSrc).toContain('cleanupTempHealthAttachments')
    expect(scanSrc).toContain('startMixedAppend')
    expect(scanSrc).toContain('workbench-ready')
    expect(scanSrc).toContain('no-text-ready')

    // 5. 全链路支持 PDF / Word / Excel 且去掉中二「影像直通车」命名
    expect(scanSrc).toContain("'docx'")
    expect(scanSrc).toContain("'xlsx'")
    for (const src of [pageSrc, listSrc, editorSrc, scanSrc, workbenchSrc]) {
      expect(src).not.toContain('影像直通车')
    }
  })

  it('独立审查修复契约：编辑器结构化化验单行编辑与清空、核对台无损切类与补传、正常化验不误标橙警、消息图标样式正常', () => {
    const editorSrc = readSrc('src/components/dog-profile/HealthVisitEditor.vue')
    const workbenchSrc = readSrc('src/components/dog-profile/HealthScanWorkbench.vue')
    const scanSrc = readSrc('src/components/dog-profile/HealthDocumentScan.vue')
    const listSrc = readSrc('src/components/dog-profile/HealthRecordsSection.vue')
    const sharedSrc = readSrc('src/pages/shared-health/index.vue')
    const staffSrc = readSrc('src/pages/staff-dog-profile/index.vue')
    const messagesSrc = readSrc('src/pages/messages/index.vue')
    const dogsApiSrc = readSrc('src/api/dogs.ts')

    // C1: 编辑器编辑/清空 labItems 与 labValues 时显式提交空数组，不再被旧 props.record.labItems 静默覆盖
    expect(editorSrc).toContain('resolvedLabItems')
    expect(editorSrc).toContain('rawLabMode')
    expect(editorSrc).toContain("emit('convert'")

    // C2: dogs.ts 无重复 AllergyRecordCreatePayload 且 CheckupRecordCreatePayload 透传 CheckupRecordPayload
    expect(dogsApiSrc.match(/type AllergyRecordCreatePayload =/g)?.length || 0).toBe(1)
    expect(dogsApiSrc).toContain('type CheckupRecordCreatePayload = CheckupRecordPayload')

    // I1 & I2: 轻核对台 dirty 保护与扫描器并发 + append + partialBatchWarnings
    expect(workbenchSrc).toContain('dirtyFields')
    expect(workbenchSrc).toContain('cachedByType')
    expect(scanSrc).toContain('deferConfirm?: boolean')
    expect(scanSrc).toContain('partialBatchWarnings')
    expect(scanSrc).toContain('async function scanAll(filePaths: string[], append = false)')

    // I3: 医生分享页与员工页仅当 abnormalCount > 0 时渲染异常警报样式
    expect(sharedSrc).toContain('item.labSummary.abnormalCount > 0')
    expect(staffSrc).toContain('item.labSummary.abnormalCount > 0')

    // I6 & M2: 时间线重复跳同一条、工作台放弃确认与消息中心 iconKey('HEALTH') 修复
    expect(listSrc).toContain('() => props.preferredExpandedSeq')
    expect(listSrc).toContain('confirmDiscardTransientWork')
    expect(listSrc).toContain("emit('refresh-reminders')")
    const iconKeyBlock = messagesSrc.slice(
      messagesSrc.indexOf('function iconKey('),
      messagesSrc.indexOf('function iconText('),
    )
    expect(iconKeyBlock).not.toContain("return '🩺'")
    expect(iconKeyBlock).toContain("return 'health'")
  })
})
