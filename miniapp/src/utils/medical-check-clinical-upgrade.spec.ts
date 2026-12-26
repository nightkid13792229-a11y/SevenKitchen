import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { dogApi } from '../api/dogs'
import * as healthRecords from './health-records'

function readSrc(relPath: string): string {
  return readFileSync(resolve(process.cwd(), relPath), 'utf-8')
}

function stripTemplateAndScriptComments(src: string): string {
  return src
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/^\s*\/\/.*$/gm, '')
}

describe('看病/检查板块与双模式分享全面临床升级（TDD 契约）', () => {
  describe('1. 全面更名「看病 / 检查」与 7 类大白话检查场景', () => {
    it('提供 7 类检查场景选项并兼容历史体检类型编码', () => {
      const getScenarios = (healthRecords as any).getHealthVisitCheckupScenarioOptions
      expect(typeof getScenarios).toBe('function')

      const options = getScenarios()
      expect(options).toEqual([
        { value: 'ROUTINE', label: '常规体检' },
        { value: 'PRE_OP', label: '术前检查' },
        { value: 'FOLLOW_UP', label: '专项复查' },
        { value: 'IMAGING', label: 'X光/B超影像' },
        { value: 'ALLERGY', label: '过敏检查' },
        { value: 'GENETIC', label: '基因检查' },
        { value: 'INFECTIOUS', label: '传染病筛查' },
      ])

      expect(healthRecords.HEALTH_VISIT_KIND_LABELS.checkup).toBe('检查')
      expect(healthRecords.resolveHealthCheckupTypeValue('PRE_OP')).toBe('PRE_OP')
      expect(healthRecords.resolveHealthCheckupTypeValue('术前检查')).toBe('PRE_OP')
      expect(healthRecords.resolveHealthCheckupTypeValue('IMAGING')).toBe('IMAGING')
      expect(healthRecords.resolveHealthCheckupTypeValue('ALLERGY')).toBe('ALLERGY')
      expect(healthRecords.resolveHealthCheckupTypeValue('GENETIC')).toBe('GENETIC')
      expect(healthRecords.resolveHealthCheckupTypeValue('INFECTIOUS')).toBe('INFECTIOUS')
      expect(healthRecords.resolveHealthCheckupTypeValue('SENIOR_WELLNESS')).toBe('SENIOR_WELLNESS')
      expect(healthRecords.formatHealthCheckupTypeLabel('GENETIC')).toBe('基因检查')
      expect(healthRecords.formatHealthCheckupTypeLabel('ALLERGY')).toBe('过敏检查')
      expect(healthRecords.formatHealthCheckupTypeLabel('PRE_OP')).toBe('术前检查')
      expect(healthRecords.getHealthTabEmptyTitle('checkup')).toBe('还没有检查记录')
    })

    it('主页页签、核对台、编辑器与列表胶囊全部更名为「看病 / 检查」与「检查」', () => {
      const pageSrc = readSrc('src/pages/dog-profile-health/index.vue')
      const sectionSrc = readSrc('src/components/dog-profile/HealthRecordsSection.vue')
      const editorSrc = readSrc('src/components/dog-profile/HealthVisitEditor.vue')
      const workbenchSrc = readSrc('src/components/dog-profile/HealthScanWorkbench.vue')

      expect(pageSrc).toContain("label: '看病 / 检查'")
      expect(sectionSrc).toContain('检查 (${checkupVisitCount.value})')
      expect(editorSrc).toContain('<text>检查</text>')
      expect(workbenchSrc).toContain('<text>检查</text>')
    })
  })

  describe('2. 过敏检查报告与基因检测报告识别归档与联动', () => {
    it('buildSingleScannedRecord 将 ALLERGY_REPORT 转为过敏检查草稿并提取可同步阳性项，不再当废页丢弃', () => {
      const single = healthRecords.buildSingleScannedRecord(
        [
          {
            type: 'ALLERGY_REPORT',
            drafts: [
              {
                testDate: '2026-12-18',
                testMethod: 'SERUM',
                institution: '美联众合动物医院',
                results: [
                  { allergen: '牛肉', level: 'STRONG_POSITIVE', category: 'FOOD' },
                  { allergen: '鸡肉', level: 'POSITIVE', category: 'FOOD' },
                  { allergen: '尘螨', level: 'WEAK_POSITIVE', category: 'ENV' },
                  { allergen: '鸭肉', level: 'NEGATIVE', category: 'FOOD' },
                ],
                attachments: ['https://cdn.test/allergy-report.jpg'],
              },
            ],
          },
        ],
        'CHECKUP_REPORT',
      )

      expect(single.ignored).toEqual([])
      expect(single.draft).toBeTruthy()
      expect(single.draft?.checkupType).toBe('ALLERGY')
      expect(single.draft?.checkupDate).toBe('2026-12-18')
      expect(single.draft?.hospitalName).toBe('美联众合动物医院')
      expect(single.draft?.findings).toContain('牛肉')
      expect(single.draft?.findings).toContain('鸡肉')
      expect(single.draft?.specialMeta?.kind).toBe('ALLERGY')

      const buildSyncPayload = (healthRecords as any).buildAllergyReportSyncPayload
      expect(typeof buildSyncPayload).toBe('function')
      const syncPayload = buildSyncPayload(single.draft)
      expect(syncPayload).toMatchObject({
        testDate: '2026-12-18',
        institution: '美联众合动物医院',
        attachments: ['https://cdn.test/allergy-report.jpg'],
      })
      expect(syncPayload.results.map((r: any) => r.allergen)).toEqual(['牛肉', '鸡肉', '尘螨'])
    })

    it('buildSingleScannedRecord 将 GENETIC_REPORT 转为基因检查草稿并保留 MDR1 等高风险标记', () => {
      const single = healthRecords.buildSingleScannedRecord(
        [
          {
            type: 'GENETIC_REPORT',
            drafts: [
              {
                checkupDate: '2026-12-19',
                hospitalName: '宠因基因实验室',
                findings: 'MDR1 药物敏感基因突变纯合（高风险）',
                specialMeta: {
                  kind: 'GENETIC',
                  items: [
                    {
                      gene: 'MDR1',
                      label: '多药耐药基因 MDR1',
                      genotype: '突变纯合 (-/-)',
                      riskLevel: 'HIGH_RISK',
                      clinicalNote: '禁用/慎用伊维菌素、洛哌丁胺等药物',
                    },
                  ],
                },
                attachments: ['https://cdn.test/genetic-mdr1.pdf'],
              },
            ],
          },
        ],
        'CHECKUP_REPORT',
      )

      expect(single.ignored).toEqual([])
      expect(single.draft?.checkupType).toBe('GENETIC')
      expect(single.draft?.findings).toContain('MDR1')
      expect(single.draft?.specialMeta?.kind).toBe('GENETIC')
      expect(single.draft?.specialMeta?.items?.[0]?.riskLevel).toBe('HIGH_RISK')
    })
  })

  describe('3. 零专业术语门槛录入、来源分级（entrySource）与复诊串联（parentRecordId）', () => {
    it('提供大白话常见症状快捷标签，且不填医生诊断/检查结论也能通过校验并生成合法载荷', () => {
      const getChips = (healthRecords as any).getHealthSymptomQuickChips
      expect(typeof getChips).toBe('function')
      expect(getChips()).toContain('呕吐/拉稀')
      expect(getChips()).toContain('皮肤痒/红疹')

      // 仅填症状、不填医生诊断 → 校验通过
      expect(
        healthRecords.getHealthVisitValidationError(
          'medical',
          {
            visitDate: '2026-12-20',
            chiefComplaint: '呕吐/拉稀',
            diagnosis: '',
          },
          Date.parse('2026-12-25T10:00:00+08:00'),
        ),
      ).toBeNull()

      // 仅填了用药或上传了症状视频、不填医生诊断 → 校验也通过
      expect(
        healthRecords.getHealthVisitValidationError(
          'medical',
          {
            visitDate: '2026-12-20',
            medicationItems: [{ name: '速诺', freq: 2, days: 5 }],
          },
          Date.parse('2026-12-25T10:00:00+08:00'),
        ),
      ).toBeNull()

      const medPayload: any = healthRecords.buildHealthVisitPayload('medical', {
        visitDate: '2026-12-20',
        chiefComplaint: '呕吐/拉稀',
        diagnosis: '',
        entrySource: 'OWNER',
        parentRecordId: 'med_root_1',
        attachmentItems: [{ url: 'https://cdn.test/cough.mp4', category: 'SYMPTOM_VIDEO', durationSec: 11 }],
        attachments: ['https://cdn.test/cough.mp4'],
      })
      expect(medPayload.entrySource).toBe('OWNER')
      expect(medPayload.parentRecordId).toBe('med_root_1')
      expect(medPayload.attachmentItems).toEqual([
        { url: 'https://cdn.test/cough.mp4', category: 'SYMPTOM_VIDEO', durationSec: 11 },
      ])

      const chkPayload: any = healthRecords.buildHealthVisitPayload('checkup', {
        checkupDate: '2026-12-20',
        checkupType: 'GENETIC',
        entrySource: 'REPORT_AI',
        specialMeta: { kind: 'GENETIC', items: [{ gene: 'MDR1', riskLevel: 'HIGH_RISK' }] },
        attachments: ['https://cdn.test/mdr1.pdf'],
      })
      expect(chkPayload.checkupType).toBe('GENETIC')
      expect(chkPayload.entrySource).toBe('REPORT_AI')
      expect(chkPayload.specialMeta?.kind).toBe('GENETIC')
    })

    it('编辑器去掉医生诊断与检查结论的必填红星 *，并升级为高清原图采样（不再用 compressed 压糊 X 光片）', () => {
      const editorClean = stripTemplateAndScriptComments(
        readSrc('src/components/dog-profile/HealthVisitEditor.vue'),
      )

      // 医生诊断与检查结论旁不得再挂必填红星
      expect(editorClean).not.toMatch(/医生诊断<\/text>\s*<text class="hve-req">\*/)
      expect(editorClean).not.toMatch(/检查结论<\/text>\s*<text class="hve-req">\*/)
      // 图片选择不能再用 ['compressed'] 把 X 光片/化验单压糊
      expect(editorClean).not.toContain("sizeType: ['compressed']")
      expect(editorClean).toContain('SCAN_IMAGE_SIZE_TYPE')
    })
  })

  describe('4. 用药临床用法（mode）与单次剂量（dose）升级', () => {
    it('支持医院已打针、长期维持、隔天1次、按需使用及单次用量，且医院打针不触发回家喂药提醒', () => {
      const items = healthRecords.normalizeStructuredMedicationItems(
        [
          { name: '马罗匹坦注射液', mode: 'IN_CLINIC', dose: '0.8ml' },
          { name: '匹莫苯丹', mode: 'LONG_TERM', freq: 2, dose: '半片' },
          { name: '泼尼松龙', mode: 'EVERY_OTHER_DAY', days: 14, dose: '5mg' },
        ],
        undefined,
        '2026-10-01',
      )

      expect(items).toHaveLength(3)
      expect((items[0] as any).mode).toBe('IN_CLINIC')
      expect((items[0] as any).dose).toBe('0.8ml')
      expect((items[1] as any).mode).toBe('LONG_TERM')
      expect((items[1] as any).dose).toBe('半片')

      // 医院当场打的针：绝不能算进回家在吃药提醒
      expect(
        healthRecords.isMedicationActiveOnDate(items[0], '2026-10-02', '2026-10-01', 'TREATING'),
      ).toBe(false)

      // 长期维持药：过了 60 天且未康复时仍然保持在吃状态
      expect(
        healthRecords.isMedicationActiveOnDate(items[1], '2026-12-15', '2026-10-01', 'CHRONIC'),
      ).toBe(true)

      expect(healthRecords.formatMedicationCompactLabel(items[0])).toContain('医院已打针')
      expect(healthRecords.formatMedicationCompactLabel(items[1])).toContain('半片')
      expect(healthRecords.formatMedicationCompactLabel(items[1])).toContain('长期维持')
    })
  })

  describe('5. 高清原件 25MB、15 秒症状短视频 30MB 与附件分类', () => {
    it('支持 mp4/mov/m4v/webm 症状短视频识别、15 秒时长校验、25MB/30MB 体积上限与附件分类对齐', () => {
      expect(healthRecords.resolveHealthAttachmentPreviewType('https://cdn.test/cough.mp4')).toBe('video')
      expect(healthRecords.resolveHealthAttachmentPreviewType('https://cdn.test/gait.MOV?x=1')).toBe('video')

      // 文档/高清大图放宽到 25MB
      expect(healthRecords.resolveHealthAttachmentFileSizeError(20 * 1024 * 1024)).toBeNull()
      expect(healthRecords.resolveHealthAttachmentFileSizeError(26 * 1024 * 1024)).toContain('25MB')

      // 症状短视频放宽到 30MB、时长不超过 15 秒
      const checkVideoSize = (healthRecords as any).resolveHealthAttachmentFileSizeError
      expect(checkVideoSize(28 * 1024 * 1024, 'video')).toBeNull()
      expect(checkVideoSize(32 * 1024 * 1024, 'video')).toContain('30MB')

      const checkDuration = (healthRecords as any).resolveHealthVideoDurationError
      expect(typeof checkDuration).toBe('function')
      expect(checkDuration(14.8)).toBeNull()
      expect(checkDuration(18)).toContain('15')

      const normalizeAttItems = (healthRecords as any).normalizeStructuredAttachmentItems
      expect(typeof normalizeAttItems).toBe('function')
      const aligned = normalizeAttItems(
        [{ url: 'https://cdn.test/xray.jpg', category: 'IMAGING', name: '胸部正侧位' }],
        ['https://cdn.test/xray.jpg', 'https://cdn.test/cough.mp4'],
        'MEDICAL_DOC',
      )
      expect(aligned).toEqual([
        { url: 'https://cdn.test/xray.jpg', category: 'IMAGING', name: '胸部正侧位', label: '胸部正侧位' },
        { url: 'https://cdn.test/cough.mp4', category: 'SYMPTOM_VIDEO' },
      ])
    })

    it('化验展示组件支持仪器参考范围（refRange），核对台默认收起密集四列表格并支持微信文字后补传原件', () => {
      const labViewSrc = readSrc('src/components/dog-profile/LabValuesView.vue')
      const workbenchClean = stripTemplateAndScriptComments(
        readSrc('src/components/dog-profile/HealthScanWorkbench.vue'),
      )

      expect(labViewSrc).toContain('refRange')
      expect(workbenchClean).toContain('refRange')
      expect(workbenchClean).not.toContain('v-if="sourceKind === \'scan\'"')
    })
  })

  describe('6. 转诊单 / 朋友照护卡双模式分享（无二维码，支持微信直发与递手机只读预览）', () => {
    it('dogApi 提供分享配置更新与本机只读预览接口，且分享配置页与落地页无二维码、区分双视图', () => {
      expect(typeof (dogApi as any).updateHealthShare).toBe('function')
      expect(typeof (dogApi as any).previewHealthShare).toBe('function')

      const shareClean = stripTemplateAndScriptComments(readSrc('src/pages/dog-health/share.vue'))
      const sharedViewClean = stripTemplateAndScriptComments(readSrc('src/pages/shared-health/index.vue'))

      // 双视图 + 范围选择 + 微信 open-type="share" 一键直发 + 本机只读递给医生看
      expect(shareClean).toContain('audienceMode')
      expect(shareClean).toContain('scopeMode')
      expect(shareClean).toContain('open-type="share"')
      expect(shareClean).toContain('previewHealthShare')

      // 严格遵循老板要求：不搞让医生扫码的二维码交互
      const shareTemplate = shareClean.slice(0, shareClean.indexOf('<script'))
      expect(shareTemplate).not.toContain('二维码')
      expect(shareTemplate).not.toContain('扫码')
      expect(shareTemplate.toLowerCase()).not.toContain('qrcode')

      // 落地页区分 VET 临床转诊单（安全红线、完整病程、参考范围、视频播放）与 FRIEND 照护交代卡
      expect(sharedViewClean).toContain('normalizeSharedSafetyAlerts')
      expect(sharedViewClean).toContain('clinicalFeed')
      expect(sharedViewClean).toContain('refRange')
      expect(sharedViewClean).toContain('previewMedia')
      expect(sharedViewClean).toContain("audienceMode === 'FRIEND'")
    })
  })
})
