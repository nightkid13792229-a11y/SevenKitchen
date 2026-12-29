import {
  dedupeStructuredLabItems,
  formatStructuredLabItemsToText,
  isLabTitleLine,
  normalizeLabItemKey,
  normalizeStructuredLabItems,
  parseLabBlocks,
  summarizeLabHighlights,
  type LabHighlightSummary,
  type StructuredLabItem,
} from './lab-values'

export type HealthRecordType = 'medical' | 'checkup' | 'allergy'

/**
 * 附件上传的类别。
 *
 * 比 HealthRecordType 多一个 `vaccine`：疫苗本也要能上传照片，
 * 而它走的是通用图片上传口（`/health/upload-image`，与过敏同一支）——
 * 见 buildHealthAttachmentUploadUrl 的兜底分支。
 * 之前这里的类型比实际支持的范围窄，扫描疫苗本时类型对不上。
 */
export type HealthAttachmentUploadType = HealthRecordType | 'vaccine'
export type HealthAttachmentSelectionType = 'image' | 'pdf' | 'document' | 'video'
export type HealthAttachmentPreviewType =
  | 'image'
  | 'video'
  | 'pdf'
  | 'doc'
  | 'docx'
  | 'xls'
  | 'xlsx'
  | 'file'

export type HealthAttachmentCategory =
  | 'MEDICAL_DOC'
  | 'LAB_REPORT'
  | 'IMAGING'
  | 'SPECIAL_REPORT'
  | 'SYMPTOM_VIDEO'
  | 'OTHER'

export type HealthEntrySourceType = 'REPORT_AI' | 'MIXED' | 'OWNER'

export interface StructuredAttachmentItem {
  url: string
  category: HealthAttachmentCategory
  name?: string
  label?: string
  durationSec?: number
}

export type MedicationDailyFreq = 1 | 2 | 3
export type MedicationMode =
  | 'DAILY'
  | 'IN_CLINIC'
  | 'LONG_TERM'
  | 'EVERY_OTHER_DAY'
  | 'AS_NEEDED'

export interface StructuredMedicationItem {
  name: string
  mode?: MedicationMode | null
  dose?: string | null
  freq?: MedicationDailyFreq | null
  days?: number | null
  startDate?: string | null
  times?: string[] | null
}
export interface HealthRecordSummary {
  title: string
  detail: string
}

export interface HealthRecordTypeMeta {
  type: HealthRecordType
  label: string
  addLabel: string
  emptyTitle: string
  accentClass: string
}

export interface HealthCheckupTypeOption {
  value: string
  label: string
}

export interface DogHealthStateSnapshot {
  medicalRecords: any[]
  checkupRecords: any[]
  allergyRecords: any[]
  pickyFoods: string
}

export const HEALTH_RECORD_TYPES: HealthRecordType[] = ['medical', 'checkup', 'allergy']
export const HEALTH_ATTACHMENT_MAX_SIZE_BYTES = 25 * 1024 * 1024
export const HEALTH_ATTACHMENT_MAX_SIZE_LABEL = '25MB'
export const HEALTH_VIDEO_MAX_SIZE_BYTES = 30 * 1024 * 1024
export const HEALTH_VIDEO_MAX_SIZE_LABEL = '30MB'
export const HEALTH_VIDEO_MAX_DURATION_SECONDS = 15
/**
 * 附件区的说明：支持高清原图、文档与 15 秒内症状短视频。
 */
export const HEALTH_ATTACHMENT_HINT_TEXT =
  '支持高清原图、PDF / Word / Excel（≤25MB）及 15 秒内症状短视频（≤30MB）'
const HEALTH_RECORD_ATTACHMENT_CACHE_PREFIX = 'dog-health-record-attachments'

const HEALTH_CHECKUP_TYPE_OPTIONS: HealthCheckupTypeOption[] = [
  { value: 'ROUTINE', label: '常规体检' },
  { value: 'PRE_PURCHASE', label: '购前体检' },
  { value: 'SENIOR_WELLNESS', label: '老年健康检查' },
  { value: 'PRE_ANESTHESIA', label: '麻醉前检查' },
  { value: 'EMERGENCY', label: '急诊检查' },
  { value: 'FOLLOW_UP', label: '复查' },
]

/** 「看病 / 检查」板块面向普通家长的 7 类大白话检查场景 */
const HEALTH_VISIT_CHECKUP_SCENARIO_OPTIONS: HealthCheckupTypeOption[] = [
  { value: 'ROUTINE', label: '常规体检' },
  { value: 'PRE_OP', label: '术前检查' },
  { value: 'FOLLOW_UP', label: '专项复查' },
  { value: 'IMAGING', label: 'X光/B超影像' },
  { value: 'ALLERGY', label: '过敏检查' },
  { value: 'GENETIC', label: '基因检查' },
  { value: 'INFECTIOUS', label: '传染病筛查' },
]

const HEALTH_SYMPTOM_QUICK_CHIPS = [
  '呕吐/拉稀',
  '精神差/不吃',
  '咳嗽/打喷嚏',
  '皮肤痒/红疹',
  '耳朵发炎',
  '走路瘸/腿疼',
  '排尿异常',
  '外伤/误食',
] as const

const HEALTH_ATTACHMENT_CATEGORY_OPTIONS: Array<{
  value: HealthAttachmentCategory
  label: string
}> = [
  { value: 'MEDICAL_DOC', label: '病历处方' },
  { value: 'LAB_REPORT', label: '化验单' },
  { value: 'IMAGING', label: 'X光/B超' },
  { value: 'SPECIAL_REPORT', label: '专项报告' },
  { value: 'SYMPTOM_VIDEO', label: '症状视频' },
  { value: 'OTHER', label: '其他原件' },
]

const LEGACY_CHECKUP_TYPE_VALUE_MAP: Record<string, string> = {
  annual: 'ROUTINE',
  routine: 'ROUTINE',
  年度体检: 'ROUTINE',
  常规体检: 'ROUTINE',
  普通体检: 'ROUTINE',
  购前体检: 'PRE_PURCHASE',
  购犬体检: 'PRE_PURCHASE',
  购买前体检: 'PRE_PURCHASE',
  老年体检: 'SENIOR_WELLNESS',
  老年健康检查: 'SENIOR_WELLNESS',
  麻醉前检查: 'PRE_ANESTHESIA',
  术前检查: 'PRE_OP',
  术前筛查: 'PRE_OP',
  急诊: 'EMERGENCY',
  急诊检查: 'EMERGENCY',
  复查: 'FOLLOW_UP',
  专项复查: 'FOLLOW_UP',
  术后复查: 'FOLLOW_UP',
  牙齿复查: 'FOLLOW_UP',
  影像检查: 'IMAGING',
  'X光/B超': 'IMAGING',
  'X光/B超影像': 'IMAGING',
  过敏检查: 'ALLERGY',
  过敏原检测: 'ALLERGY',
  基因检查: 'GENETIC',
  基因检测: 'GENETIC',
  传染病筛查: 'INFECTIOUS',
  传染病检查: 'INFECTIOUS',
}

type HealthRecordShape = Record<string, any>

function normalizeOptionalText(value: unknown) {
  const normalized = typeof value === 'string' ? value.trim() : ''
  return normalized || null
}

/**
 * 附件列表归一化（2026-10-01 第九期起对外共用）。
 *
 * 后端存的是 URL 字符串数组，但历史数据/中间层有时给的是 { url } 对象，
 * 两种都认，读不到的一律丢掉（不返回空串、不返回 null）。
 * 疫苗记录的卡片与病历/检查的记录卡都调它，避免两处各写一套过滤规则。
 */
export function normalizeHealthAttachmentList(value: unknown): string[] {
  return normalizeAttachments(value)
}

function normalizeAttachments(value: unknown) {
  if (!Array.isArray(value)) {
    return []
  }

  return value
    .map((item) => {
      if (typeof item === 'string') {
        return item.trim()
      }

      if (item && typeof item === 'object' && typeof item.url === 'string') {
        return item.url.trim()
      }

      return ''
    })
    .filter(Boolean)
}

const HEALTH_RECORD_TYPE_META: Record<HealthRecordType, HealthRecordTypeMeta> = {
  medical: {
    type: 'medical',
    label: '病史',
    addLabel: '新增病史',
    emptyTitle: '还没有病史记录',
    accentClass: 'health-records--medical',
  },
  checkup: {
    type: 'checkup',
    label: '体检',
    addLabel: '新增体检',
    emptyTitle: '还没有体检记录',
    accentClass: 'health-records--checkup',
  },
  allergy: {
    type: 'allergy',
    label: '过敏',
    addLabel: '新增过敏',
    emptyTitle: '还没有过敏记录',
    accentClass: 'health-records--allergy',
  },
}

export function getHealthRecordTypeMeta(type: HealthRecordType) {
  return HEALTH_RECORD_TYPE_META[type]
}

export function getHealthCheckupTypeOptions() {
  return HEALTH_CHECKUP_TYPE_OPTIONS.map(option => ({ ...option }))
}

export function getHealthVisitCheckupScenarioOptions(): HealthCheckupTypeOption[] {
  return HEALTH_VISIT_CHECKUP_SCENARIO_OPTIONS.map(option => ({ ...option }))
}

export function getHealthSymptomQuickChips(): string[] {
  return [...HEALTH_SYMPTOM_QUICK_CHIPS]
}

export function getHealthAttachmentCategoryOptions(): Array<{
  value: HealthAttachmentCategory
  label: string
}> {
  return HEALTH_ATTACHMENT_CATEGORY_OPTIONS.map(option => ({ ...option }))
}

export function formatHealthAttachmentCategoryLabel(category: unknown): string {
  const upper = String(category || '').trim().toUpperCase()
  return (
    HEALTH_ATTACHMENT_CATEGORY_OPTIONS.find(option => option.value === upper)?.label ||
    '其他原件'
  )
}

const ALL_KNOWN_CHECKUP_TYPE_OPTIONS: HealthCheckupTypeOption[] = [
  ...HEALTH_VISIT_CHECKUP_SCENARIO_OPTIONS,
  ...HEALTH_CHECKUP_TYPE_OPTIONS.filter(
    legacy => !HEALTH_VISIT_CHECKUP_SCENARIO_OPTIONS.some(sc => sc.value === legacy.value),
  ),
]

export function resolveHealthCheckupTypeValue(value: unknown) {
  const normalized = typeof value === 'string' ? value.trim() : ''
  if (!normalized) {
    return ''
  }

  const upperValue = normalized.toUpperCase()
  if (ALL_KNOWN_CHECKUP_TYPE_OPTIONS.some(option => option.value === upperValue)) {
    return upperValue
  }

  return LEGACY_CHECKUP_TYPE_VALUE_MAP[normalized] || ''
}

export function formatHealthCheckupTypeLabel(value: unknown) {
  const resolvedValue = resolveHealthCheckupTypeValue(value)
  const matchedOption = ALL_KNOWN_CHECKUP_TYPE_OPTIONS.find(option => option.value === resolvedValue)
  return matchedOption?.label || (typeof value === 'string' ? value.trim() : '')
}

export function createHealthRecordDraft(type: HealthRecordType): HealthRecordShape {
  const baseRecord: HealthRecordShape = {
    __localId: `${type}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    notes: '',
    attachments: [],
  }

  if (type === 'medical') {
    return {
      ...baseRecord,
      chiefComplaint: '',
      visitDate: '',
      diagnosis: '',
      status: 'PENDING_CONFIRMATION',
    }
  }

  if (type === 'checkup') {
    return {
      ...baseRecord,
      checkupType: '',
      checkupDate: '',
    }
  }

  return {
    ...baseRecord,
    allergen: '',
  }
}

export function getHealthRecordValidationError(
  type: HealthRecordType,
  record: HealthRecordShape,
) {
  if (type === 'medical') {
    if (!normalizeOptionalText(record.chiefComplaint)) {
      return '请补充症状或疾病'
    }

    if (!normalizeOptionalText(record.visitDate)) {
      return '请补充发病日期'
    }

    if (!normalizeOptionalText(record.diagnosis)) {
      return '请补充诊断结果'
    }

    return null
  }

  if (type === 'checkup') {
    if (!resolveHealthCheckupTypeValue(record.checkupType)) {
      return '请选择体检类型'
    }

    if (!normalizeOptionalText(record.checkupDate)) {
      return '请补充体检日期'
    }

    return null
  }

  if (!normalizeOptionalText(record.allergen)) {
    return '请补充过敏原'
  }

  return null
}

/** 病史状态（与后端枚举一致） */
export type MedicalStatusValue =
  | 'PENDING_CONFIRMATION'
  | 'TREATING'
  | 'RECOVERED'
  | 'CHRONIC'

/**
 * 三类记录的提交结构（2026-10-01 自查补）。
 *
 * 原来这几套结构在 `api/dogs.ts` 里另写了一份，两边字段与可选性对不上：
 * 类型检查一跑到"按类型分派保存"就报错，实际运行时却没问题。
 * 现在以这里为唯一来源，接口层直接引用。
 *
 * 字段可选性与后端 DTO 对齐：新建时前端一定会带上这些字段，
 * 但更新接口用的是 `Partial<>`，所以结构上允许缺省。
 */
export interface MedicalRecordPayload {
  chiefComplaint: string
  visitDate: string
  diagnosis?: string
  treatment?: string | null
  medications?: string[]
  /** 结构化用药明细（2026-12-15 健康管理优化） */
  medicationItems?: StructuredMedicationItem[]
  status?: MedicalStatusValue
  followUpDate?: string | null
  veterinarian?: string | null
  notes?: string | null
  attachments?: string[]
  /** 结构化附件分类（病历/化验单/影像/症状短视频） */
  attachmentItems?: StructuredAttachmentItem[]
  /** 录入来源分级 */
  entrySource?: HealthEntrySourceType
  /** 复诊串联父病历 ID */
  parentRecordId?: string | null
  /** 这次就诊做的化验数据（2026-10-02 新增） */
  labValues?: string | null
  /** 结构化化验指标（2026-12-11 看病/体检合并升级） */
  labItems?: StructuredLabItem[]
  /** 就诊医院 */
  hospitalName?: string | null
  /** 这次做的检查（2026-10-02 新增） */
  exams?: string | null
  /** 体征：体温、体重、BCS（2026-10-02 新增） */
  vitals?: string | null
}

export interface CheckupRecordPayload {
  checkupType: string
  checkupDate: string
  findings?: string | null
  /** 化验数据原文（2026-10-02 从 findings 里拆出来的一栏） */
  labValues?: string | null
  /** 结构化化验指标（2026-12-11 看病/体检合并升级） */
  labItems?: StructuredLabItem[]
  /** 机构/医院 */
  hospitalName?: string | null
  recommendations?: string | null
  /** 建议复查日期（2026-12-15 健康管理优化） */
  followUpDate?: string | null
  veterinarian?: string | null
  attachments?: string[]
  /** 结构化附件分类 */
  attachmentItems?: StructuredAttachmentItem[]
  /** 录入来源分级 */
  entrySource?: HealthEntrySourceType
  /** 专项检查元数据（过敏原阳性结果 / 基因突变风险等） */
  specialMeta?: Record<string, any> | null
  notes?: string | null
}

export interface AllergyRecordPayload {
  allergen: string
  notes?: string | null
  attachments?: string[]
}

export type HealthRecordPayload =
  | MedicalRecordPayload
  | CheckupRecordPayload
  | AllergyRecordPayload

export function buildHealthRecordPayload(type: 'medical', record: HealthRecordShape): MedicalRecordPayload
export function buildHealthRecordPayload(type: 'checkup', record: HealthRecordShape): CheckupRecordPayload
export function buildHealthRecordPayload(type: 'allergy', record: HealthRecordShape): AllergyRecordPayload
export function buildHealthRecordPayload(type: HealthRecordType, record: HealthRecordShape): HealthRecordPayload
export function buildHealthRecordPayload(
  type: HealthRecordType,
  record: HealthRecordShape,
): HealthRecordPayload {
  if (type === 'medical') {
    const status = String(record.status || '').trim()

    return {
      chiefComplaint: normalizeOptionalText(record.chiefComplaint) || '',
      visitDate: normalizeOptionalText(record.visitDate) || '',
      diagnosis: normalizeOptionalText(record.diagnosis) || '',
      status: (getMedicalStatusOptions().some(option => option.value === status)
        ? status
        : 'TREATING') as MedicalStatusValue,
      notes: normalizeOptionalText(record.notes),
      attachments: normalizeAttachments(record.attachments),
    }
  }

  if (type === 'checkup') {
    return {
      checkupType: resolveHealthCheckupTypeValue(record.checkupType),
      checkupDate: normalizeOptionalText(record.checkupDate) || '',
      notes: normalizeOptionalText(record.notes),
      attachments: normalizeAttachments(record.attachments),
    }
  }

  return {
    allergen: normalizeOptionalText(record.allergen) || '',
    notes: normalizeOptionalText(record.notes),
    attachments: normalizeAttachments(record.attachments),
  }
}

export function buildCrudHealthRecordPayload(type: 'medical', record: HealthRecordShape): MedicalRecordPayload
export function buildCrudHealthRecordPayload(type: 'checkup', record: HealthRecordShape): CheckupRecordPayload
export function buildCrudHealthRecordPayload(type: 'allergy', record: HealthRecordShape): AllergyRecordPayload
export function buildCrudHealthRecordPayload(type: HealthRecordType, record: HealthRecordShape): HealthRecordPayload
export function buildCrudHealthRecordPayload(
  type: HealthRecordType,
  record: HealthRecordShape,
): HealthRecordPayload {
  const payload = buildHealthRecordPayload(type, record)

  if (type !== 'checkup') {
    return payload
  }

  const { notes, ...checkupPayload } = payload
  return {
    ...checkupPayload,
    findings: notes,
  }
}

/**
 * 把服务器返回的一条记录整理成界面能直接用的形状。
 *
 * @param recordType 这条记录是从哪张表读出来的（medical / checkup / allergy）。
 *   **必须传**：就诊与体检在界面上是同一个列表（合并模式），一条记录该按
 *   "就诊"还是"体检"渲染，全靠 `__visitKind` 这个章 —— 而服务器记录没有章。
 *   不盖章的后果（2026-10-03 老板实测发现）：
 *   体检记录被当成就诊记录渲染，卡片标题写「就诊记录」、字段是症状/医生诊断/医嘱，
 *   日期读的是 visitDate（体检存的是 checkupDate）→ 明明存过日期却显示「未填日期」。
 */
export function normalizeHealthRecordResponse(
  record: HealthRecordShape,
  recordType?: HealthRecordType,
) {
  const source = record && typeof record === 'object' && !Array.isArray(record) && record.record
    ? record.record
    : record

  const normalized = {
    ...source,
    notes: source?.notes ?? '',
    attachments: normalizeAttachments(source?.attachments),
  }

  // 记录自己的归属章：就诊/体检各盖各的；过敏与其它类型不参与这个合并列表
  if (recordType === 'medical' || recordType === 'checkup') {
    return { ...normalized, [HEALTH_VISIT_KIND_FIELD]: recordType }
  }

  return normalized
}

export function normalizeSavedHealthRecordResponse(
  responseRecord: HealthRecordShape,
  submittedRecord: HealthRecordShape,
  recordType?: HealthRecordType,
) {
  const normalizedRecord = normalizeHealthRecordResponse(responseRecord, recordType)
  const submittedAttachments = normalizeAttachments(submittedRecord?.attachments)

  if (submittedAttachments.length === 0 || normalizedRecord.attachments.length > 0) {
    return normalizedRecord
  }

  return {
    ...normalizedRecord,
    attachments: submittedAttachments,
  }
}

export function normalizeHealthRecordListResponse(
  response: Record<string, any> | null | undefined,
  recordType?: HealthRecordType,
) {
  const records = response?.data?.records
  if (!Array.isArray(records)) {
    return []
  }

  return records.map(record => normalizeHealthRecordResponse(record, recordType))
}

export function replaceHealthRecordInList(
  records: HealthRecordShape[],
  nextRecord: HealthRecordShape,
) {
  if (!nextRecord?.id) {
    return records
  }

  const existingIndex = records.findIndex(record => record?.id === nextRecord.id)
  if (existingIndex < 0) {
    return [nextRecord, ...records]
  }

  return records.map((record, index) => (index === existingIndex ? nextRecord : record))
}

export function removeHealthRecordFromList(
  records: HealthRecordShape[],
  recordId: string,
) {
  return records.filter(record => record?.id !== recordId)
}

function getHealthRecordAttachmentCacheKey(dogId: string, type: HealthRecordType) {
  return `${HEALTH_RECORD_ATTACHMENT_CACHE_PREFIX}:${dogId}:${type}`
}

function hasMiniProgramStorage() {
  return typeof uni !== 'undefined' &&
    typeof uni.getStorageSync === 'function' &&
    typeof uni.setStorageSync === 'function'
}

function readHealthRecordAttachmentCache(
  dogId: string,
  type: HealthRecordType,
): Record<string, string[]> {
  if (!dogId || !hasMiniProgramStorage()) {
    return {}
  }

  try {
    const cached = uni.getStorageSync(getHealthRecordAttachmentCacheKey(dogId, type))
    return cached && typeof cached === 'object' && !Array.isArray(cached)
      ? cached as Record<string, string[]>
      : {}
  } catch {
    return {}
  }
}

function writeHealthRecordAttachmentCacheEntries(
  dogId: string,
  type: HealthRecordType,
  cache: Record<string, string[]>,
) {
  if (!dogId || !hasMiniProgramStorage()) {
    return
  }

  const key = getHealthRecordAttachmentCacheKey(dogId, type)
  const hasEntries = Object.keys(cache).length > 0

  try {
    if (hasEntries) {
      uni.setStorageSync(key, cache)
      return
    }

    if (typeof uni.removeStorageSync === 'function') {
      uni.removeStorageSync(key)
    } else {
      uni.setStorageSync(key, {})
    }
  } catch {
    // Ignore cache failures; remote health records remain the source of truth.
  }
}

function getHealthRecordAttachmentCacheIdentities(
  type: HealthRecordType,
  record: HealthRecordShape,
) {
  return [
    typeof record?.id === 'string' && record.id ? `id:${record.id}` : '',
    buildHealthRecordFocusIdentity(type, record),
  ].filter(Boolean)
}

export function writeHealthRecordAttachmentCache(
  dogId: string,
  type: HealthRecordType,
  record: HealthRecordShape,
) {
  const cache = readHealthRecordAttachmentCache(dogId, type)
  const attachments = normalizeAttachments(record?.attachments)
  const identities = getHealthRecordAttachmentCacheIdentities(type, record)

  for (const identity of identities) {
    if (attachments.length > 0) {
      cache[identity] = attachments
    } else {
      delete cache[identity]
    }
  }

  writeHealthRecordAttachmentCacheEntries(dogId, type, cache)
}

export function removeHealthRecordAttachmentCache(
  dogId: string,
  type: HealthRecordType,
  record: HealthRecordShape,
) {
  const cache = readHealthRecordAttachmentCache(dogId, type)
  for (const identity of getHealthRecordAttachmentCacheIdentities(type, record)) {
    delete cache[identity]
  }
  writeHealthRecordAttachmentCacheEntries(dogId, type, cache)
}

export function mergeHealthRecordListWithCachedAttachments(
  dogId: string,
  type: HealthRecordType,
  records: HealthRecordShape[],
) {
  const cache = readHealthRecordAttachmentCache(dogId, type)

  return records.map((record) => {
    const attachments = normalizeAttachments(record?.attachments)
    if (attachments.length > 0) {
      writeHealthRecordAttachmentCache(dogId, type, record)
      return record
    }

    const cachedAttachments = getHealthRecordAttachmentCacheIdentities(type, record)
      .map(identity => cache[identity])
      .find(value => Array.isArray(value) && value.length > 0)

    return cachedAttachments
      ? { ...record, attachments: cachedAttachments }
      : record
  })
}

export function buildHealthRecordSectionPayload(
  type: HealthRecordType,
  records: HealthRecordShape[],
) {
  if (type === 'medical') {
    return {
      medicalRecords: records.map((record) => buildHealthRecordPayload(type, record)),
    }
  }

  if (type === 'checkup') {
    return {
      checkupRecords: records.map((record) => buildHealthRecordPayload(type, record)),
    }
  }

  return {
    allergyRecords: records.map((record) => buildHealthRecordPayload(type, record)),
  }
}

export function doHealthRecordsMatchPersistedPayload(
  type: HealthRecordType,
  localRecord: HealthRecordShape,
  persistedRecord: HealthRecordShape,
) {
  return (
    JSON.stringify(buildHealthRecordPayload(type, localRecord)) ===
    JSON.stringify(buildHealthRecordPayload(type, persistedRecord))
  )
}

export function findPersistedHealthRecordMatch(
  type: HealthRecordType,
  profileRecords: HealthRecordShape[],
  localRecord: HealthRecordShape,
  otherKnownIds: unknown[] = [],
) {
  if (!Array.isArray(profileRecords)) {
    return null
  }

  if (localRecord?.id) {
    const sameIdRecord = profileRecords.find((item) => item?.id === localRecord.id)
    if (sameIdRecord) {
      return sameIdRecord
    }
  }

  const knownIds = new Set(
    otherKnownIds.filter((id): id is string => typeof id === 'string' && Boolean(id)),
  )

  return (
    profileRecords.find((item) => {
      const itemId = typeof item?.id === 'string' ? item.id : ''
      return (
        !knownIds.has(itemId) &&
        doHealthRecordsMatchPersistedPayload(type, localRecord, item)
      )
    }) || null
  )
}

export function buildDietRemindersPayload(form: {
  allergyFoods?: unknown
  preferredFoods?: unknown
  pickyFoods?: unknown
}) {
  const payload: Record<string, string | null> = {}

  if (Object.prototype.hasOwnProperty.call(form, 'allergyFoods')) {
    payload.allergyFoods = normalizeOptionalText(form.allergyFoods)
  }

  // 喜欢吃的食材（2026-09-27）：这一列配方设计器与 AI 早就在读，
  // 但顾客端一直没有入口，生产 4544 只狗整列为空。
  if (Object.prototype.hasOwnProperty.call(form, 'preferredFoods')) {
    payload.preferredFoods = normalizeOptionalText(form.preferredFoods)
  }

  if (Object.prototype.hasOwnProperty.call(form, 'pickyFoods')) {
    payload.pickyFoods = normalizeOptionalText(form.pickyFoods)
  }

  return payload
}

export function hasUnsavedDietReminderChange(current: unknown, saved: unknown) {
  return normalizeOptionalText(current) !== normalizeOptionalText(saved)
}

export function resolveDogHealthSelectionState(
  /**
   * 只用到 id，但调用方传进来的往往是完整的狗对象（还带 name 等字段），
   * 所以这里允许额外字段 —— 否则测试与调用方每次都得先裁一遍对象。
   */
  dogs: Array<{ id?: string; [key: string]: unknown }>,
  preferredDogId = '',
) {
  if (!Array.isArray(dogs) || dogs.length === 0) {
    return {
      hasNoDogs: true,
      selectedIndex: -1,
      selectedDogId: '',
    }
  }

  const preferredIndex = preferredDogId
    ? dogs.findIndex(dog => dog?.id === preferredDogId)
    : -1
  const selectedIndex = preferredIndex >= 0 ? preferredIndex : 0

  return {
    hasNoDogs: false,
    selectedIndex,
    selectedDogId: dogs[selectedIndex]?.id || '',
  }
}

export function shouldDiscardDogHealthProfileResponse({
  requestedDogId,
  latestRequestedDogId,
}: {
  requestedDogId: string
  latestRequestedDogId: string
}) {
  return !requestedDogId || requestedDogId !== latestRequestedDogId
}

function cloneHealthStateValue<T>(value: T): T {
  return JSON.parse(JSON.stringify(value))
}

function normalizeHealthStateRecords(value: unknown) {
  return Array.isArray(value) ? cloneHealthStateValue(value) : []
}

function mergeHealthStateRecordSection(
  current: any[],
  incoming: Record<string, any> | null | undefined,
  key: 'medicalRecords' | 'checkupRecords' | 'allergyRecords',
) {
  if (!Object.prototype.hasOwnProperty.call(incoming || {}, key)) {
    return cloneHealthStateValue(current)
  }

  const nextValue = incoming?.[key]
  if (nextValue == null) {
    return cloneHealthStateValue(current)
  }

  return normalizeHealthStateRecords(nextValue)
}

function normalizeHealthStatePickyFoods(value: unknown) {
  return typeof value === 'string' ? value : ''
}

export function buildDogHealthStateSnapshot(source: Record<string, any> | null | undefined): DogHealthStateSnapshot {
  return {
    medicalRecords: normalizeHealthStateRecords(source?.medicalRecords),
    checkupRecords: normalizeHealthStateRecords(source?.checkupRecords),
    allergyRecords: normalizeHealthStateRecords(source?.allergyRecords),
    pickyFoods: normalizeHealthStatePickyFoods(source?.pickyFoods),
  }
}

export function mergeDogHealthStateSnapshot(
  current: DogHealthStateSnapshot,
  incoming: Record<string, any> | null | undefined,
): DogHealthStateSnapshot {
  return {
    medicalRecords: mergeHealthStateRecordSection(current.medicalRecords, incoming, 'medicalRecords'),
    checkupRecords: mergeHealthStateRecordSection(current.checkupRecords, incoming, 'checkupRecords'),
    allergyRecords: mergeHealthStateRecordSection(current.allergyRecords, incoming, 'allergyRecords'),
    pickyFoods: Object.prototype.hasOwnProperty.call(incoming || {}, 'pickyFoods')
      ? normalizeHealthStatePickyFoods(incoming?.pickyFoods)
      : normalizeHealthStatePickyFoods(current.pickyFoods),
  }
}

export function getDogHealthStateCacheKey(dogId: string) {
  return `dog-health-state:${dogId}`
}

export function readDogHealthStateSnapshotCache(dogId: string): DogHealthStateSnapshot | null {
  if (!dogId || typeof uni === 'undefined') {
    return null
  }

  try {
    const cached = uni.getStorageSync(getDogHealthStateCacheKey(dogId))
    if (!cached || typeof cached !== 'object') {
      return null
    }

    return buildDogHealthStateSnapshot(cached as Record<string, any>)
  } catch {
    return null
  }
}

export function writeDogHealthStateSnapshotCache(
  dogId: string,
  snapshot: DogHealthStateSnapshot,
) {
  if (!dogId || typeof uni === 'undefined') {
    return
  }

  try {
    uni.setStorageSync(getDogHealthStateCacheKey(dogId), cloneHealthStateValue(snapshot))
  } catch {
    // Ignore storage failures in health-state cache fallback.
  }
}

export function shouldUseRemoteHealthRecordSync(dogId: unknown) {
  return typeof dogId === 'string' && dogId.trim().length > 0
}

export function buildHealthAttachmentUploadUrl(
  baseUrl: string,
  type: HealthAttachmentUploadType,
) {
  const normalizedBaseUrl = baseUrl.replace(/\/+$/, '')

  if (type === 'medical') {
    return `${normalizedBaseUrl}/dogs/medical-records/upload-attachment`
  }

  if (type === 'checkup') {
    return `${normalizedBaseUrl}/dogs/checkup-records/upload-attachment`
  }

  return `${normalizedBaseUrl}/health/upload-image`
}

export function buildHealthAttachmentDeletePath(
  type: HealthRecordType | 'checkup' | 'vaccine',
) {
  if (type === 'medical') {
    return '/dogs/medical-records/attachments'
  }

  if (type === 'checkup') {
    return '/dogs/checkup-records/attachments'
  }

  // 过敏与疫苗（疫苗本原图，第九期）都走通用删除口
  return '/health/attachments'
}

/**
 * 从 URL 里取 pathname —— **不用 `URL` 全局**。
 *
 * 为什么不用：`URL` 在小程序基础库里不是必备全局（同一份代码在开发者工具里
 * 能跑、到真机基础库版本低一点就可能没有），而这里只是取路径，
 * 正则足够且没有环境依赖。非绝对地址一律返回空串，与改前行为一致
 * （改前 `new URL('a/b')` 会抛错，被 catch 成空）。
 */
function extractUrlPathname(url: string) {
  const text = String(url || '').trim()
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(text)) {
    return ''
  }

  return text
    .replace(/^[a-z][a-z0-9+.-]*:\/\/[^/?#]*/i, '')
    .split(/[?#]/)[0] || ''
}

export function extractHealthAttachmentKey(url: string) {
  const normalized = extractUrlPathname(url).replace(/^\/+/, '')
  return normalized || null
}

function resolveHealthAttachmentUploadParseError(uploadRes: {
  statusCode: number
  data: string | Record<string, any>
}) {
  const rawText = typeof uploadRes.data === 'string' ? uploadRes.data.trim() : ''

  if (
    uploadRes.statusCode === 413 ||
    /Request Entity Too Large/i.test(rawText)
  ) {
    return new Error('服务器当前上传上限过小，请联系管理员调整')
  }

  if (rawText.startsWith('<')) {
    return new Error('上传服务暂时异常，请稍后再试')
  }

  return new Error(`上传失败: ${uploadRes.statusCode}`)
}

export function parseHealthAttachmentUploadResponse(uploadRes: {
  statusCode: number
  data: string | Record<string, any>
}) {
  let payload: Record<string, any>

  if (typeof uploadRes.data === 'string') {
    try {
      payload = JSON.parse(uploadRes.data)
    } catch {
      throw resolveHealthAttachmentUploadParseError(uploadRes)
    }
  } else {
    payload = uploadRes.data
  }

  if (
    (uploadRes.statusCode === 200 || uploadRes.statusCode === 201) &&
    payload?.code === 0 &&
    payload?.data?.url
  ) {
    return {
      url: payload.data.url,
      key: payload.data.key || extractHealthAttachmentKey(payload.data.url),
    }
  }

  throw new Error(payload?.message || `上传失败: ${uploadRes.statusCode}`)
}

/**
 * 识别失败时给顾客看的文案（2026-10-01）。
 *
 * 为什么需要：识别走的是腾讯云 OCR，**它自己的报错会被后端原样抛出来**，
 * 例如服务没开通时是「服务未开通，请前往控制台开通相应服务」——
 * 这句话是给运维看的，弹给顾客只会让人一头雾水。
 * 这里只把"基础设施类"的报错换成顾客能懂、且知道下一步怎么做的话；
 * 其余后端文案（"没识别到内容，请换一张更清晰的图片"这类）本来就是说给顾客的，照原样显示。
 */
export function resolveHealthScanErrorMessage(raw: unknown): string {
  const text = String(raw ?? '').trim()
  if (!text) {
    return '识别失败，可以手工填写'
  }

  // 腾讯云 OCR：服务未开通 / 密钥没配 / 鉴权失败 —— 都属于"功能还没准备好"
  if (/未开通|UnOpenError|AuthFailure|密钥未配置|未配置密钥/.test(text)) {
    return '图片识别功能正在开通中，这次先用「手动填写」吧'
  }

  // 调用频率或额度超限：让顾客等一会儿再来
  if (/频率|超限|LimitExceeded|RequestLimitExceeded/.test(text)) {
    return '识别的人有点多，稍等一会儿再试'
  }

  if (/超时|timeout/i.test(text)) {
    return '这次识别超时了，可以再试一次，或直接手工填写'
  }

  /**
   * 我们自己代码里的报错（2026-10-04 线上事故）。
   *
   * 老板传完 7 张报告，界面上写的是「Cannot read properties of undefined (reading '0')」——
   * 这是我们程序的 bug，不是顾客做错了什么，更不该把英文堆栈甩到家长脸上。
   * 这类"程序崩了"的报错统一换成一句能行动的话，真正的原因留在日志里给开发查。
   */
  if (/Cannot read propert|is not a function|is not defined|of undefined|of null|Minified React|Script error/i.test(text)) {
    return '识别时出了点问题，请再传一次；如果还是不行，先用「手动填写」'
  }

  // 后端已经写成顾客能懂的话（"没识别到内容…"等），照原样
  return text
}

export function resolveHealthAttachmentUploadErrorMessage(error: unknown): string {
  const rawMessage = error instanceof Error ? error.message.trim() : ''

  if (!rawMessage) {
    return '附件上传失败，请稍后再试'
  }

  if (
    rawMessage.includes('COS credentials not configured') ||
    rawMessage.includes('Failed to upload attachment') ||
    rawMessage.includes('Failed to upload file') ||
    rawMessage.includes('Failed to upload image to COS')
  ) {
    return '附件上传功能暂未配置，请稍后再试'
  }

  if (
    rawMessage.includes('File size exceeds 30MB limit') ||
    rawMessage.includes('单个症状视频不能超过 30MB')
  ) {
    return `单个症状视频不能超过 ${HEALTH_VIDEO_MAX_SIZE_LABEL}`
  }

  if (
    rawMessage.includes('File size exceeds 25MB limit') ||
    rawMessage.includes('File size exceeds 10MB limit') ||
    rawMessage.includes('单个附件不能超过 25MB') ||
    rawMessage.includes('单个附件不能超过 10MB')
  ) {
    return `单个附件不能超过 ${HEALTH_ATTACHMENT_MAX_SIZE_LABEL}`
  }

  if (rawMessage.includes('服务器当前上传上限过小')) {
    return '服务器当前上传上限过小，请联系管理员调整'
  }

  if (rawMessage.includes('上传服务暂时异常')) {
    return '附件上传失败，请稍后再试'
  }

  if (rawMessage.includes('Invalid file type')) {
    return '仅支持图片、PDF / Word / Excel 或 MP4 / MOV 短视频'
  }

  return rawMessage
}

export function readHealthAttachmentFileSize(filePath: string): Promise<number | null> {
  if (!filePath || typeof uni === 'undefined' || typeof uni.getFileInfo !== 'function') {
    return Promise.resolve(null)
  }

  return new Promise((resolve) => {
    uni.getFileInfo({
      filePath,
      success: (res: any) => {
        const resolvedSize = typeof res?.size === 'number' ? res.size : null
        resolve(resolvedSize)
      },
      fail: () => resolve(null),
    })
  })
}

export function resolveHealthAttachmentFileSizeError(
  size: number | null | undefined,
  kind: HealthAttachmentSelectionType = 'image',
) {
  if (typeof size !== 'number' || !Number.isFinite(size) || size <= 0) {
    return null
  }

  if (kind === 'video') {
    return size > HEALTH_VIDEO_MAX_SIZE_BYTES
      ? `单个症状视频不能超过 ${HEALTH_VIDEO_MAX_SIZE_LABEL}`
      : null
  }

  return size > HEALTH_ATTACHMENT_MAX_SIZE_BYTES
    ? `单个附件不能超过 ${HEALTH_ATTACHMENT_MAX_SIZE_LABEL}`
    : null
}

export function resolveHealthVideoDurationError(
  durationSec: number | null | undefined,
): string | null {
  if (typeof durationSec !== 'number' || !Number.isFinite(durationSec) || durationSec <= 0) {
    return null
  }
  if (durationSec > HEALTH_VIDEO_MAX_DURATION_SECONDS + 0.5) {
    return `症状视频请控制在 ${HEALTH_VIDEO_MAX_DURATION_SECONDS} 秒以内，拍下关键发作片段即可`
  }
  return null
}

export function buildHealthAttachmentFieldHint() {
  return HEALTH_ATTACHMENT_HINT_TEXT
}

function normalizeHealthAttachmentValue(value: string) {
  return String(value || '').split('?')[0].split('#')[0].trim().toLowerCase()
}

export const SUPPORTED_HEALTH_DOCUMENT_EXTENSIONS = [
  'pdf',
  'doc',
  'docx',
  'xls',
  'xlsx',
] as const

export const SUPPORTED_HEALTH_VIDEO_EXTENSIONS = [
  'mp4',
  'mov',
  'm4v',
  'webm',
] as const

export function isHealthDocumentPreviewType(
  previewType: HealthAttachmentPreviewType,
): previewType is 'pdf' | 'doc' | 'docx' | 'xls' | 'xlsx' {
  return (
    previewType === 'pdf' ||
    previewType === 'doc' ||
    previewType === 'docx' ||
    previewType === 'xls' ||
    previewType === 'xlsx'
  )
}

export function isHealthVideoAttachment(value: string): boolean {
  return resolveHealthAttachmentPreviewType(value) === 'video'
}

export function resolveHealthAttachmentSelectionError(
  type: HealthAttachmentSelectionType,
  fileName: string,
) {
  const normalized = normalizeHealthAttachmentValue(fileName)
  if (!normalized) {
    if (type === 'pdf') return '请选择 PDF 文件'
    if (type === 'document') return '请选择 PDF / Word / Excel 文档'
    if (type === 'video') return '请选择 MP4 / MOV 症状短视频'
    return '请选择图片文件'
  }

  const isPdf = normalized.endsWith('.pdf')
  const isDoc = /\.(pdf|docx?|xlsx?)$/.test(normalized)
  const isVideo = /\.(mp4|mov|m4v|webm)$/.test(normalized)
  const isImage = /\.(png|jpe?g|gif|webp|bmp|heic|heif)$/i.test(normalized)

  if (type === 'pdf') {
    return isPdf ? null : '请选择 PDF 文件'
  }
  if (type === 'document') {
    return isDoc ? null : '仅支持 PDF / Word / Excel 文档'
  }
  if (type === 'video') {
    return isVideo ? null : '仅支持 MP4 / MOV / M4V / WEBM 短视频'
  }

  return isImage ? null : '请选择图片文件'
}

export function resolveHealthAttachmentPreviewType(
  value: string,
): HealthAttachmentPreviewType {
  const normalized = normalizeHealthAttachmentValue(value)
  if (normalized.endsWith('.pdf')) return 'pdf'
  if (normalized.endsWith('.docx')) return 'docx'
  if (normalized.endsWith('.doc')) return 'doc'
  if (normalized.endsWith('.xlsx')) return 'xlsx'
  if (normalized.endsWith('.xls')) return 'xls'

  if (/\.(mp4|mov|m4v|webm)$/.test(normalized)) {
    return 'video'
  }

  if (/\.(png|jpe?g|gif|webp|bmp|heic|heif)$/i.test(normalized)) {
    return 'image'
  }

  return 'file'
}

const VALID_ATTACHMENT_CATEGORIES = new Set<HealthAttachmentCategory>([
  'MEDICAL_DOC',
  'LAB_REPORT',
  'IMAGING',
  'SPECIAL_REPORT',
  'SYMPTOM_VIDEO',
  'OTHER',
])

export function normalizeStructuredAttachmentItems(
  rawItems: unknown,
  fallbackUrls?: unknown,
  defaultCategory: HealthAttachmentCategory = 'OTHER',
): StructuredAttachmentItem[] {
  const byUrl = new Map<string, StructuredAttachmentItem>()
  const order: string[] = []

  const inferCategory = (url: string, explicit?: unknown): HealthAttachmentCategory => {
    if (isHealthVideoAttachment(url)) {
      return 'SYMPTOM_VIDEO'
    }
    const upper = String(explicit || '').trim().toUpperCase() as HealthAttachmentCategory
    if (VALID_ATTACHMENT_CATEGORIES.has(upper)) {
      return upper
    }
    return defaultCategory
  }

  if (Array.isArray(rawItems)) {
    for (const entry of rawItems) {
      if (!entry || typeof entry !== 'object') continue
      const obj = entry as Record<string, any>
      const url = typeof obj.url === 'string' ? obj.url.trim() : ''
      if (!url) continue
      const category = inferCategory(url, obj.category)
      const rawName =
        typeof obj.label === 'string' && obj.label.trim()
          ? obj.label.trim()
          : typeof obj.name === 'string' && obj.name.trim()
            ? obj.name.trim()
            : undefined
      const dur = Number(obj.durationSec)
      const durationSec = Number.isFinite(dur) && dur > 0 ? Math.min(300, Math.max(1, Math.round(dur))) : undefined
      const item: StructuredAttachmentItem = { url, category }
      if (rawName) {
        item.name = rawName
        item.label = rawName
      }
      if (durationSec !== undefined) item.durationSec = durationSec
      if (!byUrl.has(url)) order.push(url)
      byUrl.set(url, item)
    }
  }

  const urls = normalizeAttachments(fallbackUrls)
  if (urls.length > 0) {
    const aligned: StructuredAttachmentItem[] = []
    const seen = new Set<string>()
    for (const url of urls) {
      if (seen.has(url)) continue
      seen.add(url)
      const existing = byUrl.get(url)
      if (existing) {
        aligned.push(existing)
      } else {
        aligned.push({ url, category: inferCategory(url) })
      }
    }
    return aligned
  }

  return order.map(url => byUrl.get(url)!).filter(Boolean)
}

/**
 * 打开附件（支持图片大图预览与 PDF / Word / Excel 微信文档直开）。
 */
export async function previewHealthAttachment(
  url: string,
  allUrls?: string[],
): Promise<void> {
  const previewType = resolveHealthAttachmentPreviewType(url)

  if (previewType === 'image') {
    const imageUrls = Array.isArray(allUrls)
      ? allUrls.filter((item) => resolveHealthAttachmentPreviewType(item) === 'image')
      : []
    uni.previewImage({
      urls: imageUrls.length > 0 ? imageUrls : [url],
      current: url,
    })
    return
  }

  if (previewType === 'video') {
    const previewMedia = (uni as any).previewMedia
    if (typeof previewMedia === 'function') {
      previewMedia({
        sources: [{ url, type: 'video' }],
        current: 0,
      })
      return
    }
    uni.showToast({ title: '请点击卡片上的视频直接播放', icon: 'none' })
    return
  }

  if (isHealthDocumentPreviewType(previewType)) {
    try {
      uni.showLoading({ title: '打开中...' })
      const downloadRes: any = await new Promise((resolve, reject) => {
        uni.downloadFile({
          url,
          success: resolve,
          fail: reject,
        })
      })

      if (downloadRes.statusCode !== 200 || !downloadRes.tempFilePath) {
        throw new Error('文件下载失败')
      }

      await new Promise((resolve, reject) => {
        uni.openDocument({
          filePath: downloadRes.tempFilePath,
          fileType: previewType,
          showMenu: true,
          success: resolve,
          fail: reject,
        })
      })
      uni.hideLoading()
    } catch (error: any) {
      uni.hideLoading()
      uni.showToast({ title: error?.message || '暂时无法预览该附件', icon: 'none' })
    }
    return
  }

  uni.showToast({ title: '暂时无法预览该附件', icon: 'none' })
}

function readHealthAttachmentFileName(value: string) {
  const fileName = extractUrlPathname(value).split('/').filter(Boolean).pop() || ''
  if (!fileName) {
    return ''
  }

  try {
    return decodeURIComponent(fileName)
  } catch {
    return fileName
  }
}

export function buildHealthAttachmentDisplayMeta(
  value: string,
  index: number,
  structuredItem?: StructuredAttachmentItem | null,
) {
  const previewType = resolveHealthAttachmentPreviewType(value)
  const typeLabel = previewType === 'pdf'
    ? 'PDF 文档'
    : previewType === 'doc' || previewType === 'docx'
      ? 'Word 文档'
      : previewType === 'xls' || previewType === 'xlsx'
        ? 'Excel 表格'
        : previewType === 'video'
          ? '症状视频'
          : previewType === 'image'
            ? '图片附件'
            : '附件'
  const fileName = structuredItem?.name || readHealthAttachmentFileName(value)
  const fallbackIndex = Number.isFinite(index) && index >= 0 ? index + 1 : 1
  const categoryText = structuredItem?.category
    ? formatHealthAttachmentCategoryLabel(structuredItem.category)
    : ''

  return {
    title: structuredItem?.name || (categoryText && previewType === 'video' ? categoryText : `${typeLabel} ${fallbackIndex}`),
    detail: fileName ? `${fileName} · 点击预览` : '点击预览',
    shortExt: isHealthDocumentPreviewType(previewType)
      ? previewType.toUpperCase()
      : previewType === 'video'
        ? '视频'
        : 'IMG',
  }
}

export function resolveHealthRecordSecondaryActionText(
  isSaved: boolean,
  isDirty: boolean,
) {
  if (!isSaved) {
    return '取消新增记录'
  }

  if (isDirty) {
    return '撤销修改'
  }

  return null
}

export function buildHealthRecordFocusIdentity(
  type: HealthRecordType,
  record: Record<string, any>,
) {
  const persistedId = typeof record?.id === 'string' ? record.id.trim() : ''
  if (persistedId) {
    return `id:${persistedId}`
  }

  if (type === 'medical') {
    return `medical:${String(record?.chiefComplaint || '').trim()}|${String(record?.visitDate || '').trim()}|${String(record?.diagnosis || '').trim()}`
  }

  if (type === 'checkup') {
    return `checkup:${resolveHealthCheckupTypeValue(record?.checkupType)}|${String(record?.checkupDate || '').trim()}|${String(record?.notes || '').trim()}`
  }

  return `allergy:${String(record?.allergen || '').trim()}|${String(record?.notes || '').trim()}`
}

export function findHealthRecordFocusIndex(
  type: HealthRecordType,
  records: Record<string, any>[],
  identity: string | null | undefined,
) {
  if (!identity) {
    return -1
  }

  return records.findIndex(record => buildHealthRecordFocusIdentity(type, record) === identity)
}

/**
 * 疾病状态选项。
 *
 * 2026-09-28 新增 PENDING_CONFIRMATION（待确认）：
 * 顾客自述的疾病（例如在食谱定制页填的）一律先记为"待确认"，
 * 由顾客/客服在「健康管理」页改成实际情况 —— 系统不替兽医下结论。
 */
export function getMedicalStatusOptions(): HealthCheckupTypeOption[] {
  return [
    { value: 'PENDING_CONFIRMATION', label: '待确认' },
    { value: 'TREATING', label: '治疗中' },
    { value: 'RECOVERED', label: '已康复' },
    { value: 'CHRONIC', label: '慢性' },
  ]
}

export type MedicalStatusTone = 'treating' | 'chronic' | 'recovered'

export interface SelectableMedicalStatusOption {
  value: 'TREATING' | 'CHRONIC' | 'RECOVERED'
  label: string
  tone: MedicalStatusTone
}

const SELECTABLE_MEDICAL_STATUS_OPTIONS: SelectableMedicalStatusOption[] = [
  { value: 'TREATING', label: '治疗中', tone: 'treating' },
  { value: 'CHRONIC', label: '慢性观察', tone: 'chronic' },
  { value: 'RECOVERED', label: '已康复', tone: 'recovered' },
]

export function getSelectableMedicalStatusOptions(): SelectableMedicalStatusOption[] {
  return SELECTABLE_MEDICAL_STATUS_OPTIONS.map((item) => ({ ...item }))
}

export function getMedicalStatusBadge(status: unknown): SelectableMedicalStatusOption | null {
  const normalized = String(status || '').trim()
  return SELECTABLE_MEDICAL_STATUS_OPTIONS.find((item) => item.value === normalized) || null
}

export function isCheckupImagingOnly(record: Record<string, any> | null | undefined): boolean {
  if (!record) return false
  const hasFindings = Boolean(String(record.findings || '').trim())
  const hasLabValues = Boolean(String(record.labValues || '').trim())
  const hasRecommendations = Boolean(String(record.recommendations || '').trim())
  const hasAttachments = normalizeAttachments(record.attachments).length > 0
  return !hasFindings && !hasLabValues && !hasRecommendations && hasAttachments
}

export function summarizeCheckupLabHighlights(
  text: string | null | undefined,
  labItems?: unknown,
): LabHighlightSummary {
  const rawText = String(text || '')
  if (Array.isArray(labItems) && labItems.length > 0) {
    const normalizedItems = normalizeStructuredLabItems(labItems, rawText)
    const generated = formatStructuredLabItemsToText(normalizedItems)
    return summarizeLabHighlights(dedupeLabValues(generated || rawText))
  }
  return summarizeLabHighlights(dedupeLabValues(rawText))
}

const TIMELINE_EVENT_TYPE_LABELS: Record<string, string> = {
  visit: '就诊',
  checkup: '体检',
  vaccine: '疫苗',
  weight: '体重',
}

export function formatTimelineShortcutLatest(
  events: Array<{ type?: string; date?: string; title?: string }> | null | undefined,
  options: { vaccineEnabled: boolean; currentYear?: number },
): string {
  const list = Array.isArray(events) ? events : []
  const visible = list.filter((item) => {
    const type = String(item?.type || '')
    if (!TIMELINE_EVENT_TYPE_LABELS[type]) return false
    if (!options.vaccineEnabled && type === 'vaccine') return false
    return true
  })
  const latest = visible[0]
  if (!latest) return ''

  const rawDate = String(latest.date || '').trim()
  const yearPrefix = `${options.currentYear ?? new Date().getFullYear()}-`
  const dateText = rawDate.startsWith(yearPrefix) ? rawDate.slice(5) : rawDate
  const typeLabel = TIMELINE_EVENT_TYPE_LABELS[String(latest.type || '')] || '记录'
  const title = String(latest.title || '').trim() || '健康记录'
  const head = [dateText, typeLabel].filter(Boolean).join(' ')
  return head ? `最近：${head} · ${title}` : `最近：${title}`
}

export function formatMedicalStatusLabel(status: unknown): string {
  const normalized = String(status || '').trim()
  return getMedicalStatusOptions().find(option => option.value === normalized)?.label || ''
}

export function buildHealthRecordSummary(
  type: HealthRecordType,
  record: Record<string, any>,
): HealthRecordSummary {
  const attachmentCount = normalizeAttachments(record?.attachments).length
  const attachmentSummary = attachmentCount > 0 ? `含 ${attachmentCount} 个附件` : ''
  const joinDetailParts = (parts: string[]) => (
    [...parts, attachmentSummary].filter(Boolean).join(' · ')
  )

  if (type === 'medical') {
    const title = String(record?.chiefComplaint || '').trim() || '未填写症状'
    const parts = [
      // 状态放在最前面：顾客自述来的记录要先让人看到"待确认"
      formatMedicalStatusLabel(record?.status),
      String(record?.visitDate || '').trim(),
      String(record?.diagnosis || '').trim(),
    ].filter(Boolean)

    return {
      title,
      detail: joinDetailParts(parts),
    }
  }

  if (type === 'checkup') {
    const title = formatHealthCheckupTypeLabel(record?.checkupType) || '未填写体检类型'
    const detail = String(record?.checkupDate || '').trim()

    return {
      title,
      detail: joinDetailParts([detail]),
    }
  }

  const title = String(record?.allergen || '').trim() || '未填写过敏原'
  const detail = String(record?.notes || '').trim()

  return {
    title,
    detail: joinDetailParts([detail]),
  }
}

/* ==========================================================================
 * 「病例」板块：病史 + 体检合并（2026-10-01，老板第 1 条要求）
 *
 * 背景：病史和体检在顾客眼里就是一件事——"带狗去看了一次医生"。
 * 分成两个板块，家长要先想"这算病史还是体检"才能动手记，是负担。
 *
 * ★ 合并只发生在界面层：
 *   · 数据库的 medical_record / checkup_record 两张表原样保留；
 *   · 保存时按记录的「类型」分别调原来的两个接口；
 *   · 顾客已经存进去的记录一条都不动、不迁移，将来要拆回来随时可以。
 * ========================================================================== */

/** 合并板块里一条记录的真实归属：它到底存在哪张表里 */
export type HealthVisitKind = 'medical' | 'checkup'

/** 健康管理页的五个板块 */
export type HealthSectionKey = 'visit' | 'allergy' | 'vaccine' | 'diet' | 'weight'

export const HEALTH_VISIT_KINDS: HealthVisitKind[] = ['medical', 'checkup']

/** 给顾客看的类型叫法（不叫"病史/体检"，而是他填的时候选的那两个词） */
export const HEALTH_VISIT_KIND_LABELS: Record<HealthVisitKind, string> = {
  medical: '就诊',
  checkup: '检查',
}

/** 合并列表里挂在每条记录上的归属标记（只在内存里用，不落库） */
export const HEALTH_VISIT_KIND_FIELD = '__visitKind'

/** 体检类型缺省值：默认「常规体检」，家长不用先做选择题 */
export const HEALTH_VISIT_DEFAULT_CHECKUP_TYPE = 'ROUTINE'

/**
 * 「病历/检查」表单的字段对照表（2026-10-02 按老板要求精简过一版）。
 *
 * 精简的原则（老板定的，也是审计结论）：
 *   · **状态字段从表单里拿掉** —— 家长填表时不该做"待确认/治疗中/已康复/慢性"
 *     这种系统选择题。库里仍然有 status（缺省待确认，算作"还没好"进 AI 分析），
 *     记录存好之后卡片上给一个一键切换「已经好了」。
 *   · **必填只剩两件**：日期 +（症状 或 医生诊断）至少一条。
 *     很多家长拿不到明确诊断（医生只说"可能是肠胃炎"），不该被卡住。
 *   · **备注改名「补充说明」**（2026-10-02 老板要求更专业）——
 *     原来的"备注"后端/营养师端/AI 都不读，是个纯废字段；
 *     改名之后它是"家长还想补充的话"，并且已经接进 AI 分析（第九期）。
 *   · 体检类型、用药这些"能一眼答上来"的字段从「更多」里提到明面；
 *     只有复查日期、兽医这种少数情况才有的收进「选填」。
 *
 * 每个字段的 key 就是接口/数据库的字段名，不另造一套。
 */
export interface HealthVisitFieldConfig {
  kind: HealthVisitKind
  kindLabel: string
  dateKey: string
  dateLabel: string
  /** 主内容字段：就诊=医生诊断；体检=检查结论 */
  primaryKey: string
  primaryLabel: string
  primaryPlaceholder: string
  /**
   * 就诊独有的「主要问题」（症状）。
   * 它和 primaryKey **至少填一个**：它是饮食标签派生的输入之一，
   * 也是家长最容易答上来的那一项（体检为 null）。
   */
  complaintKey: string | null
  complaintLabel: string
  complaintPlaceholder: string
  /**
   * 化验数据（只有体检有，2026-10-02 从 findings 里拆出来）。
   * 一张化验单几十项数值，混在「检查结论」里家长看到的是数字墙。
   */
  labValuesKey: string | null
  labValuesLabel: string
  /** 医嘱/建议：就诊=医嘱（回家注意，treatment）；体检=医生建议（recommendations） */
  adviceKey: string
  adviceLabel: string
  advicePlaceholder: string
  /**
   * 这次做的检查（exams，只有就诊有，2026-10-02 新增）。
   * 从处置处方照抄的检查项目清单 —— 原来它被塞进"处理与提醒"，
   * 和医嘱、其它想说的三样挤在一起（老板实测提的）。
   */
  examsKey: string | null
  examsLabel: string
  examsPlaceholder: string
  /** 体征（vitals，只有就诊有，2026-10-02 新增）：体温/体重/BCS */
  vitalsKey: string | null
  vitalsLabel: string
  vitalsPlaceholder: string
  /** 用药：只有就诊有这一列（体检表没有） */
  medicationKey: string | null
  medicationLabel: string
  /** 补充说明（notes，两张表都有；曾用名「备注」「其它想说的」） */
  notesKey: string
  notesLabel: string
  notesPlaceholder: string
  /**
   * 兽医 / 复查日期：**2026-10-02 老板要求从表单里去掉**，不再有输入框。
   * key 仍然留着 —— 拍报告识别出来的值照旧存进记录、保存时照旧提交，
   * 只是不许顾客手填（想补也只能通过识别或以后另开入口）。
   */
  vetKey: string
  vetLabel: string
  followUpKey: string | null
  followUpLabel: string
  /**
   * 体检类型：**2026-10-02 老板要求从表单里删掉**（家长不该被问这个）。
   * 手工记的体检记录一律用缺省「常规体检」（接口这一栏必填，由 payload 兜底）；
   * 拍报告识别出来的类型照旧存进记录。
   */
  checkupTypeKey: string | null
  checkupTypeLabel: string
}

const HEALTH_VISIT_FIELD_CONFIG: Record<HealthVisitKind, HealthVisitFieldConfig> = {
  medical: {
    kind: 'medical',
    kindLabel: HEALTH_VISIT_KIND_LABELS.medical,
    dateKey: 'visitDate',
    dateLabel: '就诊日期',
    primaryKey: 'diagnosis',
    // 2026-10-02 老板定稿：「医生怎么说」改回专业说法「医生诊断」
    primaryLabel: '医生诊断',
    primaryPlaceholder: '例如：急性肠胃炎、胆汁淤积',
    complaintKey: 'chiefComplaint',
    // 2026-10-02 老板：文案就叫「症状」，家长一眼就懂
    complaintLabel: '症状',
    complaintPlaceholder: '例如：呕吐、拉稀、精神差',
    // 2026-10-02 老板定：一次就诊里的化验单/检查报告，数字就落在这条就诊记录里
    labValuesKey: 'labValues',
    labValuesLabel: '化验数据',
    adviceKey: 'treatment',
    // 2026-10-02 老板定稿：这一栏收窄成"医生交代回家要做的"，
    // 检查项目清单挪去 exams（原来三样挤一栏，家长看到的是"无 + 一长串"）。
    // 老板第二次实测：标签就叫「医嘱」，不要括弧说明
    adviceLabel: '医嘱',
    advicePlaceholder: '例如：清淡饮食，按时吃药，两周后复查',
    examsKey: 'exams',
    examsLabel: '这次做的检查',
    examsPlaceholder: '例如：全腹部彩超、血常规、生化、CRP',
    vitalsKey: 'vitals',
    vitalsLabel: '体征',
    vitalsPlaceholder: '例如：体温 38.4℃、体重 6.7kg、BCS 3',
    medicationKey: 'medications',
    medicationLabel: '用药',
    notesKey: 'notes',
    notesLabel: '补充说明',
    notesPlaceholder: '报告上还有该记下来的？例如：样本存在异常：溶血+',
    vetKey: 'veterinarian',
    vetLabel: '兽医',
    followUpKey: 'followUpDate',
    followUpLabel: '复查日期',
    checkupTypeKey: null,
    checkupTypeLabel: '',
  },
  checkup: {
    kind: 'checkup',
    kindLabel: HEALTH_VISIT_KIND_LABELS.checkup,
    dateKey: 'checkupDate',
    dateLabel: '检查日期',
    primaryKey: 'findings',
    // 检查没有"诊断"：措辞上不能让家长以为检查也能下诊断
    primaryLabel: '检查结论',
    primaryPlaceholder: '例如：血常规正常，生化轻度升高',
    complaintKey: null,
    complaintLabel: '',
    complaintPlaceholder: '',
    labValuesKey: 'labValues',
    labValuesLabel: '化验数据',
    adviceKey: 'recommendations',
    adviceLabel: '医生建议',
    advicePlaceholder: '例如：两周后复查，注意饮水',
    examsKey: null,
    examsLabel: '',
    examsPlaceholder: '',
    vitalsKey: null,
    vitalsLabel: '',
    vitalsPlaceholder: '',
    medicationKey: null,
    medicationLabel: '',
    notesKey: 'notes',
    notesLabel: '补充说明',
    notesPlaceholder: '报告上还有该记下来的？例如：样本存在异常：溶血+',
    vetKey: 'veterinarian',
    vetLabel: '兽医',
    followUpKey: null,
    followUpLabel: '',
    checkupTypeKey: 'checkupType',
    checkupTypeLabel: '检查类型',
  },
}

export function getHealthVisitFieldConfig(kind: HealthVisitKind): HealthVisitFieldConfig {
  return HEALTH_VISIT_FIELD_CONFIG[kind === 'checkup' ? 'checkup' : 'medical']
}

/** 从合并列表里的记录反查它属于哪张表 */
/** 记录属于哪个标签（就诊/体检/过敏）——切标签时判断"这条草稿该不该留在这儿" */
export const HEALTH_RECORD_TAB_FIELD = '__tabKind'

/**
 * 这条（未保存的）草稿属不属于当前标签（2026-10-03 老板报的 bug）。
 *
 * 现象：在「就诊」标签下新建一个空的**手动填写**表单，切到「体检」和「过敏」
 * 也能看到它。
 *
 * 原因：三个记录标签共用一个组件，而组件里"当前类型"在合并模式下**恒等于
 * medical**（`baseType`），于是"保留未保存草稿"那段逻辑认为体检/过敏列表里
 * 的草稿也都属于自己，把新建的空草稿原样带了过去 —— 空草稿永远是"未保存"，
 * 于是一路跟着走。
 *
 * 判定顺序：
 *   ① 有 `__tabKind`（新建/识别/从服务器载入时盖的章）→ 必须与当前标签一致；
 *   ② 没有标签章但有 `__visitKind`（本地草稿）→ 与当前标签的就诊/体检归属比；
 *   ③ 两者都没有（服务器来的记录）→ 它本来就只出现在当前标签的列表里，算本标签。
 */
export function doesDraftBelongToTab(
  record: Record<string, any> | null | undefined,
  options: { tabKind: HealthRecordType; visitKind?: 'medical' | 'checkup' },
): boolean {
  const tabKind = options.tabKind
  const tabMarker = String(record?.[HEALTH_RECORD_TAB_FIELD] || '').trim()
  if (tabMarker) {
    return tabMarker === tabKind
  }

  const visitMarker = String(record?.[HEALTH_VISIT_KIND_FIELD] || '').trim()
  if (tabKind === 'allergy') {
    // 过敏标签只装过敏记录：带就诊/体检章的草稿一律不属于它
    return !visitMarker
  }

  if (visitMarker) {
    return visitMarker === (options.visitKind || 'medical')
  }

  return true
}

export function resolveHealthVisitKind(record: Record<string, any> | null | undefined): HealthVisitKind {
  return record?.[HEALTH_VISIT_KIND_FIELD] === 'checkup' ? 'checkup' : 'medical'
}

/**
 * 某个书签该用哪套表单模板（2026-10-04 老板报的 bug）。
 *
 * 老板原话："过敏标签分类下，现在用的也是就诊的模板。请修复回过敏分类自身的模板。"
 *
 * 原因：就诊与体检共用一个列表（`'visit'` 合并模式），拆标签时图省事，
 * 把**三个记录类书签全按 `'visit'`** 传给了组件 —— 于是过敏也跟着走
 * 「日期 / 症状 / 医生诊断 / 医嘱」那套模板，过敏原和过敏反应反而没地方填。
 *
 * 规则：
 *   · 就诊 / 体检 → `'visit'`（两类记录同一个列表，逐条按自己的章渲染）
 *   · 过敏       → `'allergy'`（单一类型，走它自己的字段：过敏原 + 过敏反应/说明）
 */
export function resolveHealthTabRecordType(tab: string): HealthRecordType | 'visit' {
  if (tab === 'medical' || tab === 'checkup') {
    return 'visit'
  }

  if (tab === 'allergy') {
    return 'allergy'
  }

  // 疫苗 / 体重不走这个组件；万一传进来也别渲染成空白
  return 'medical'
}

export function createHealthVisitDraft(kind: HealthVisitKind): HealthRecordShape {
  const base: HealthRecordShape = {
    __localId: `visit-${kind}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    [HEALTH_VISIT_KIND_FIELD]: kind,
    attachments: [],
  }

  if (kind === 'checkup') {
    return {
      ...base,
      checkupType: HEALTH_VISIT_DEFAULT_CHECKUP_TYPE,
      checkupDate: '',
      findings: '',
      recommendations: '',
      veterinarian: '',
    }
  }

  return {
    ...base,
    visitDate: '',
    hospitalName: '',
    diagnosis: '',
    treatment: '',
    veterinarian: '',
    chiefComplaint: '',
    medications: '',
    status: 'TREATING',
    followUpDate: '',
    labValues: '',
    labItems: [],
    notes: '',
  }
}

/** 接口返回的记录 → 合并列表里的一条（补上归属标记，字段名与接口保持一致） */
export function normalizeHealthVisitRecord(
  kind: HealthVisitKind,
  record: Record<string, any> | null | undefined,
): HealthRecordShape {
  const source = record && typeof record === 'object' && !Array.isArray(record) && record.record
    ? record.record
    : (record || {})

  const normalizedAttachments = normalizeAttachments(source.attachments)
  const defaultAttCategory: HealthAttachmentCategory =
    kind === 'checkup' ? 'LAB_REPORT' : 'MEDICAL_DOC'
  const normalizedAttachmentItems = normalizeStructuredAttachmentItems(
    source.attachmentItems,
    normalizedAttachments,
    defaultAttCategory,
  )

  const base: HealthRecordShape = {
    ...source,
    [HEALTH_VISIT_KIND_FIELD]: kind,
    attachments: normalizedAttachments,
    attachmentItems: normalizedAttachmentItems,
    entrySource:
      source.entrySource === 'REPORT_AI' ||
      source.entrySource === 'MIXED' ||
      source.entrySource === 'OWNER'
        ? source.entrySource
        : undefined,
    hospitalName: source.hospitalName ?? '',
    veterinarian: source.veterinarian ?? '',
    labItems: Array.isArray(source.labItems)
      ? normalizeStructuredLabItems(source.labItems, source.labValues)
      : [],
  }

  if (kind === 'checkup') {
    return {
      ...base,
      checkupType: resolveHealthCheckupTypeValue(source.checkupType) || HEALTH_VISIT_DEFAULT_CHECKUP_TYPE,
      checkupDate: source.checkupDate ?? '',
      findings: source.findings ?? '',
      labValues: source.labValues ?? '',
      recommendations: source.recommendations ?? '',
      followUpDate: source.followUpDate ?? '',
      notes: source.notes ?? '',
      specialMeta:
        source.specialMeta && typeof source.specialMeta === 'object' && !Array.isArray(source.specialMeta)
          ? source.specialMeta
          : null,
    }
  }

  const normalizedMedItems = normalizeStructuredMedicationItems(
    source.medicationItems,
    source.medications,
    source.visitDate ? String(source.visitDate).slice(0, 10) : undefined,
  )
  return {
    ...base,
    visitDate: source.visitDate ?? '',
    diagnosis: source.diagnosis ?? '',
    treatment: source.treatment ?? '',
    chiefComplaint: source.chiefComplaint ?? '',
    // 用药在接口里是数组，表单里按顿号串成一行更好填
    medications: normalizedMedItems.length > 0
      ? normalizedMedItems.map((m) => m.name).join('、')
      : Array.isArray(source.medications)
        ? source.medications.join('、')
        : (source.medications ?? ''),
    medicationItems: normalizedMedItems,
    status: source.status || 'TREATING',
    followUpDate: source.followUpDate ?? '',
    labValues: source.labValues ?? '',
    notes: source.notes ?? '',
    parentRecordId:
      typeof source.parentRecordId === 'string' && source.parentRecordId.trim()
        ? source.parentRecordId.trim()
        : null,
  }
}

/**
 * 一次选了多张图 → 合成一条记录（2026-10-01 第九期，老板定的）。
 *
 * 老板问"一次能传几张"时确认的规则：**一次选中的多张图当成同一份资料**。
 * 一份 3 页的体检报告应该是 1 条记录、3 张原图，而不是 3 条各说一半的记录。
 *
 * 合并规则（保守，只做"合"不做"猜"）：
 *   · 日期、类型、兽医这类**只有一个答案**的字段：以第一页为准，后面只补空
 *   · 结论、建议、症状、诊断、处理、备注这类**一段话**的字段：
 *     后面的页接着往下写（已经出现过的整段不重复抄）
 *   · 用药是清单：去重合并
 *   · 附件：每一页的原图都留下，按页序排列、去重
 *
 * ⚠️ 疫苗本不走这里 —— 一张疫苗本读出的是**多条独立的接种记录**，
 *    合并会把几针并成一针（那是数据错误，不是省事）。
 */
const MULTILINE_DRAFT_KEYS = new Set([
  'findings',
  'recommendations',
  'chiefComplaint',
  'diagnosis',
  'treatment',
  'notes',
  /**
   * 化验数据必须能跨页拼起来（2026-10-02 修的一个**数据丢失** bug）。
   *
   * 一次化验常常是好几张单子：生化一张、血常规一张、CRP 一张。
   * 它们各自成一页草稿，而这一栏原来不在"可拼接"名单里 ——
   * 合并时"只有一个答案的字段保留第一页的值"，于是**后面几页的数值全被丢掉**，
   * 家长看到的是"化验数据只有生化"（老板这次传的 5 张里，血常规与 CRP 就是这么没的）。
   * 同一份报告的复印件/双面扫描重复时，下面已有的 includes 判断会去重。
   */
  'labValues',
  /** 这次做的检查同理：处置单可能分两页写 */
  'exams',
  /** 体征可能分散在多页病历中 */
  'vitals',
])

function isFilledDraftValue(value: unknown) {
  if (Array.isArray(value)) {
    return value.length > 0
  }

  return String(value ?? '').trim() !== ''
}

/**
 * 把一次拍的多页纸合成**一条记录**：**入口决定记录类型**（2026-10-02 老板定稿）。
 *
 * ── 为什么改成这样 ─────────────────────────────────────────
 *
 *   老板实测：从「就诊」进去传了 2 页病历 + 3 张化验单，结果裂成两条记录
 *   （一条就诊、一条体检），他的疑问是"我走的不是就诊吗？为什么识别成体检报告？"
 *   —— 记录类型原来是由 AI 的**文档类型**决定的，而化验单天然会被判成体检类。
 *
 *   现在：**你从哪个入口进，这一批就合成那个入口的一条记录**。
 *   AI 的判断只用来决定"这页的字往哪个字段填"：
 *     · 从就诊进：化验页 → 化验数据；影像页 → 检查项/附件；病历页 → 诊断/医嘱/用药…
 *     · 从体检进：化验页 → 化验数据；病历页的文字 → 归到「补充说明」并标明来源
 *   目标类型那一类的内容永远优先，另一类的文字**不丢**，而是带前缀并进「补充说明」。
 *
 *   疫苗本 / 过敏报告不属于这两类：不并进来，单独回报（各自的板块有更合适的表单）。
 */
/**
 * 多页合并之后再筛一遍提示（2026-10-02 老板第二次实测提的）。
 *
 * 实例：病历第 1 页的"检查结果"表格里 CRP 那一行是空的，模型如实写了一句
 * 「检查结果表格中 CRP C反应蛋白的结果值未填写，无法读取」—— 单看那一页没错，
 * 后端也按"页内有没有值"放行了。但 5 页合并成一条记录之后，CRP 的数值就来自
 * 另一页（CRP 报告单 9.373），家长看到的就成了"明明有值，你还说读不到"。
 *
 * 规则：**只要合并后的记录里已经有了这项内容，就不再提示"没读到"**。
 * 与后端 filterContradictoryWarnings 同一套思路，只是这里比对的是合并结果。
 */
export function filterWarningsAgainstRecord(
  warnings: string[],
  draft: Record<string, any> | null | undefined,
): string[] {
  const list = Array.isArray(warnings) ? warnings.filter(Boolean) : []
  if (!draft) return list.slice(0, 3)

  const labValues = String(draft.labValues || '')
  const patientName = String(draft.patientName || '').trim()
  const date = String(draft.visitDate || draft.checkupDate || '').trim()

  const missingPattern = /(未填写|未写|没法读|无法读取|读不到|未显示|没读到|缺失|空白)/
  const filtered = list.filter((warning) => {
    const text = String(warning || '')
    if (!text) return false

    if (labValues && /(化验|数值|结果值|指标|检查结果|检验)/.test(text) && missingPattern.test(text)) {
      return false
    }
    if (patientName && /(动物名|宠物名|狗名|名字|昵称)/.test(text)) {
      return false
    }
    if (date && /(日期|时间)/.test(text) && missingPattern.test(text)) {
      return false
    }
    // 提到了具体项目（CRP/ALT…）而这行数值其实抄到了 → 也不算数
    const mentioned = text.match(/[A-Za-z][A-Za-z0-9-]{1,9}/g) || []
    if (
      labValues &&
      mentioned.some((token) => labValues.toUpperCase().includes(token.toUpperCase()))
    ) {
      return false
    }

    return true
  })

  // 去重 + 限量：一次传 5 张时提示会堆起来，家长看不过来
  return Array.from(new Set(filtered)).slice(0, 3)
}

/**
 * 化验数据行去重（2026-10-03 老板实测：8 张报告合并后"看着很多项都不准"）。
 *
 * 实测里两种重复：
 *   · **同一份报告被拍了两张**（生化 0715-1 拍了两次）→ 同一段数值抄两遍；
 *   · **两份报告测了同一个项目**（血涂片形态学 vs 血常规九分类都写了
 *     "中性杆状核粒细胞 0.25"）→ 同一件事在列表里出现两次，
 *     家长看到的就是"重复、对不上"。
 *
 * 规则（保守，只删**看起来就是同一件事**的行）：
 *   ① 同一段（同一个报告名）里，**项目名归一后相同** → 只留第一次出现的；
 *   ② 跨段时，**项目名 + 数值都相同**才删（数值不同的必须都留 ——
 *      那可能是两次不同时间的检查，是真信息）。
 * 归一：去掉编号前缀（"1-2."）、括号里的英文缩写、单位大小写与空格差异，
 * 只用于**比较**，不改动抄下来的原文。
 */
export function dedupeLabValues(text: string): string {
  const lines = String(text || '').split('\n')
  const normalizeName = (value: string) => normalizeLabItemKey(value)
  const normalizeValue = (value: string) => String(value || '')
    .replace(/\s+/g, '')
    .toLowerCase()
    .replace(/[（(](偏高|偏低|高|低|正常|阴性|阳性|强阳性|弱阳性|异常|H|L|HIGH|LOW)[）)]/gi, '')

  /** 把一行拆成 项目名 / 数值+单位 */
  const splitRow = (line: string): { name: string; value: string } | null => {
    const match = line.match(/\s(?=[<>≤≥]?[-+]?[\d.])/)
    if (!match || match.index === undefined) {
      const qualMatch = line.match(
        /^(.+?)\s+(强阳性|弱阳性|阳性|阴性|未见异常|未检出|正常|微量|少量|中量|大量|[+\-±]{1,4}|NEG|NEGATIVE|POS|POSITIVE|TRACE)(?:\s+.*)?$/i,
      )
      if (!qualMatch) {
        return null
      }
      return { name: qualMatch[1].trim(), value: line.slice(qualMatch[1].length).trim() }
    }
    const name = line.slice(0, match.index).trim()
    const value = line.slice(match.index).trim()
    return name ? { name, value } : null
  }

  const result: string[] = []
  const seenInBlock = new Set<string>()
  const seenNameValue = new Set<string>()
  /** 上一段的报告名 —— 用来识别"同一份报告被拍了两次"（连着出现同名报告） */
  let lastTitle = ''
  /** 这一段是不是上一段的重复（连着同名报告）→ 只按"项目名+数值"去重，避免误删 */
  let continuation = false

  for (const raw of lines) {
    const line = raw.trim()
    if (!line) {
      continue
    }

    // 报告名那一行 → 换段（使用 isLabTitleLine 确保定性结果行不会错判为标题）
    const isTitle = isLabTitleLine(line)
    if (isTitle) {
      if (line === lastTitle) {
        // 同一份报告拍了两张：不再重复写报告名，按"接着上一段"处理
        // （只去重完全相同的行 —— 万一是两次抽血，数值不同就都留着）
        continuation = true
        continue
      }
      result.push(raw)
      seenInBlock.clear()
      lastTitle = line
      continuation = false
      continue
    }

    const row = splitRow(line)
    if (!row) {
      result.push(raw)
      continue
    }

    const nameKey = normalizeName(row.name)
    const valueKey = normalizeValue(row.value)
    // 非重复段：同一段里项目名相同就只留一次（同一份报告不该出现两次同一项）
    if (nameKey && !continuation && seenInBlock.has(nameKey)) {
      continue
    }
    const globalKey = `${nameKey}|${valueKey}`
    if (nameKey && valueKey && seenNameValue.has(globalKey)) {
      continue
    }

    if (nameKey) {
      seenInBlock.add(nameKey)
    }
    if (nameKey && valueKey) {
      seenNameValue.add(globalKey)
    }
    result.push(raw)
  }

  return result.join('\n')
}

const ALLERGY_LEVEL_DISPLAY_LABELS: Record<string, string> = {
  STRONG_POSITIVE: '强阳性',
  POSITIVE: '阳性',
  WEAK_POSITIVE: '弱阳性',
  SUSPECTED: '疑似',
}

export function convertAllergyDraftsToCheckupDraft(
  allergyDrafts: Record<string, any>[],
): Record<string, any> | null {
  if (!Array.isArray(allergyDrafts) || allergyDrafts.length === 0) return null
  const merged = mergeScannedReportDrafts(allergyDrafts)[0] || {}
  const rawResults: Array<Record<string, any>> = []
  for (const d of allergyDrafts) {
    if (Array.isArray(d?.results)) {
      rawResults.push(...d.results)
    } else if (typeof d?.allergen === 'string' && d.allergen.trim()) {
      const explicitLevel = String(d?.level || '').trim().toUpperCase()
      const rowCategory = d?.category || d?.group
      const rowNotes = d?.notes
      for (const token of d.allergen.split(/[、,，;；\n]/).map((s: string) => s.trim()).filter(Boolean)) {
        rawResults.push({
          allergen: token,
          level: explicitLevel || 'UNKNOWN',
          ...(rowCategory ? { category: rowCategory } : {}),
          ...(rowNotes ? { notes: rowNotes } : {}),
        })
      }
    }
  }

  const dedupedResults: Array<{
    allergen: string
    level: string
    category?: string
    notes?: string
  }> = []
  const seen = new Set<string>()
  for (const item of rawResults) {
    const allergen = String(item?.allergen || '').trim()
    if (!allergen) continue
    const key = allergen.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    const level = String(item?.level || 'UNKNOWN').trim().toUpperCase() || 'UNKNOWN'
    const resolvedCategory = String(item?.category || item?.group || '').trim().toUpperCase()
    dedupedResults.push({
      allergen,
      level,
      ...(resolvedCategory ? { category: resolvedCategory } : {}),
      ...(item?.notes ? { notes: String(item.notes).trim() } : {}),
    })
  }

  const positiveLevels = new Set(['STRONG_POSITIVE', 'POSITIVE', 'WEAK_POSITIVE', 'SUSPECTED'])
  const positiveItems = dedupedResults.filter((r) => positiveLevels.has(r.level))
  const positiveSummary =
    positiveItems.length > 0
      ? `检出阳性/可疑过敏原：${positiveItems
          .slice(0, 10)
          .map((r) => {
            const lvl = ALLERGY_LEVEL_DISPLAY_LABELS[r.level]
            return lvl ? `${r.allergen}（${lvl}）` : r.allergen
          })
          .join('、')}${positiveItems.length > 10 ? ` 等 ${positiveItems.length} 项` : ''}`
      : String(merged.summary || merged.findings || '过敏原检测未见明显阳性项').trim()

  return {
    checkupType: 'ALLERGY',
    checkupDate: String(merged.testDate || merged.checkupDate || '').slice(0, 10),
    hospitalName: String(merged.institution || merged.hospitalName || '').trim(),
    findings: String(merged.summary || positiveSummary).trim() || positiveSummary,
    notes: String(merged.notes || '').trim(),
    patientName: merged.patientName,
    attachments: Array.isArray(merged.attachments) ? merged.attachments : [],
    specialMeta: {
      kind: 'ALLERGY',
      testMethod: String(merged.testMethod || 'UNKNOWN').trim().toUpperCase() || 'UNKNOWN',
      results: dedupedResults,
    },
  }
}

function convertGeneticDraftsToCheckupDraft(
  geneticDrafts: Record<string, any>[],
): Record<string, any> | null {
  if (!Array.isArray(geneticDrafts) || geneticDrafts.length === 0) return null
  const merged = mergeScannedReportDrafts(geneticDrafts)[0] || {}
  const items: Array<Record<string, any>> = []
  const seen = new Set<string>()
  for (const d of geneticDrafts) {
    const rawList = Array.isArray(d?.specialMeta?.items)
      ? d.specialMeta.items
      : Array.isArray(d?.geneticItems)
        ? d.geneticItems
        : Array.isArray(d?.items)
          ? d.items
          : []
    for (const rawItem of rawList) {
      if (!rawItem || typeof rawItem !== 'object') continue
      const gene = String(rawItem.gene || rawItem.name || '').trim()
      if (!gene) continue
      const key = gene.toLowerCase()
      if (seen.has(key)) continue
      seen.add(key)
      const outcome = String(rawItem.outcome || rawItem.riskLevel || 'CLEAR').trim().toUpperCase()
      const rawResult = String(rawItem.rawResult || rawItem.genotype || rawItem.result || '').trim()
      const safetyAlert = String(rawItem.safetyAlert || rawItem.clinicalNote || '').trim()
      items.push({
        gene,
        label: String(rawItem.label || gene).trim(),
        outcome,
        riskLevel: outcome,
        ...(rawResult ? { rawResult, genotype: rawResult } : {}),
        ...(safetyAlert ? { safetyAlert, clinicalNote: safetyAlert } : {}),
      })
    }
  }

  const autoFindings =
    items.length > 0
      ? items
          .map((it) => `${it.label || it.gene}${it.rawResult ? `：${it.rawResult}` : ''}`)
          .join('；')
      : ''

  return {
    checkupType: 'GENETIC',
    checkupDate: String(merged.checkupDate || merged.testDate || '').slice(0, 10),
    hospitalName: String(merged.hospitalName || merged.institution || '').trim(),
    findings: String(merged.findings || merged.summary || autoFindings).trim(),
    recommendations: String(merged.recommendations || '').trim(),
    notes: String(merged.notes || '').trim(),
    patientName: merged.patientName,
    attachments: Array.isArray(merged.attachments) ? merged.attachments : [],
    specialMeta:
      merged.specialMeta && typeof merged.specialMeta === 'object'
        ? { kind: 'GENETIC', ...merged.specialMeta, ...(items.length > 0 ? { items } : {}) }
        : { kind: 'GENETIC', items },
  }
}

export function buildAllergyReportSyncPayload(
  record: Record<string, any> | null | undefined,
): {
  testDate?: string | null
  testMethod?: 'SERUM' | 'INTRADERMAL' | 'ELIMINATION' | 'OTHER' | 'UNKNOWN'
  institution?: string | null
  summary?: string | null
  attachments?: string[]
  results: Array<{ allergen: string; level?: string; notes?: string | null }>
} | null {
  if (!record || typeof record !== 'object') return null
  const meta = record.specialMeta
  const rawResults = Array.isArray(meta?.results) ? meta.results : []
  const positiveLevels = new Set(['STRONG_POSITIVE', 'POSITIVE', 'WEAK_POSITIVE', 'SUSPECTED'])
  // P0-4 + H-5：同步到食物忌口库时，过滤掉环境类过敏原（尘螨、花粉、霉菌、上皮、树木草籽等），
  // 环境项仍完整保留在检查记录详情中供兽医参考。
  const envAllergenPattern =
    /(螨|花粉|豚草|蒿草|艾蒿|葎草|柳絮|杨絮|桦木|梧桐|杨树|松树|柏树|杉树|蒲公英|木棉|草籽|杂草|树木|霉菌|真菌|曲霉|青霉|链格孢|念珠菌|蟑螂|跳蚤|蚊虫|蚊子|皮屑|上皮|猫毛|狗毛|马毛|羊毛|羽毛|羽绒|乳胶|屋尘|户尘|香烟烟雾|烟雾)/
  const positiveResults = rawResults
    .map((item: any) => ({
      allergen: String(item?.allergen || '').trim(),
      level: String(item?.level || 'UNKNOWN').trim().toUpperCase(),
      category: String(item?.category || item?.group || '').trim().toUpperCase(),
      notes: item?.notes ? String(item.notes).trim() : null,
    }))
    .filter(
      (item: { allergen: string; level: string; category: string }) =>
        Boolean(item.allergen) &&
        positiveLevels.has(item.level) &&
        item.category !== 'ENVIRONMENT' &&
        !(item.category !== 'FOOD' && envAllergenPattern.test(item.allergen)),
    )
    .map(({ allergen, level, notes }) => ({ allergen, level, notes }))

  if (positiveResults.length === 0) return null

  const validMethods = new Set(['SERUM', 'INTRADERMAL', 'ELIMINATION', 'OTHER', 'UNKNOWN'])
  const rawMethod = String(meta?.testMethod || 'UNKNOWN').trim().toUpperCase()
  const testMethod = (validMethods.has(rawMethod) ? rawMethod : 'UNKNOWN') as
    | 'SERUM'
    | 'INTRADERMAL'
    | 'ELIMINATION'
    | 'OTHER'
    | 'UNKNOWN'

  return {
    testDate: normalizeOptionalText(record.checkupDate || record.visitDate),
    testMethod,
    institution: normalizeOptionalText(record.hospitalName),
    summary: normalizeOptionalText(record.findings || record.diagnosis),
    attachments: normalizeAttachments(record.attachments),
    results: positiveResults,
  }
}

export function buildSingleScannedRecord(
  groups: { type: string; drafts: Record<string, any>[] }[],
  targetType: 'MEDICAL_RECORD' | 'CHECKUP_REPORT',
): {
  draft: Record<string, any> | null
  /** 这一批里有没有"入口那一类"的内容（没有 → 卡片上要说明一句） */
  matchedEntryType: boolean
  /** 被排除在外的页（疫苗本 / 抗体报告），用于提示顾客去对应板块 */
  ignored: { type: string; count: number }[]
} {
  const normalized = (value: string) => String(value || '').toUpperCase()
  const byType = new Map<string, Record<string, any>[]>()
  for (const group of groups || []) {
    const key = normalized(group?.type)
    const list = Array.isArray(group?.drafts) ? group.drafts : []
    if (!key || list.length === 0) continue
    byType.set(key, [...(byType.get(key) || []), ...list])
  }

  const allergyConverted = convertAllergyDraftsToCheckupDraft(byType.get('ALLERGY_REPORT') || [])
  const geneticConverted = convertGeneticDraftsToCheckupDraft(byType.get('GENETIC_REPORT') || [])
  const extraCheckupDrafts = [allergyConverted, geneticConverted].filter(
    (item): item is Record<string, any> => Boolean(item),
  )

  if (extraCheckupDrafts.length > 0) {
    byType.set('CHECKUP_REPORT', [...(byType.get('CHECKUP_REPORT') || []), ...extraCheckupDrafts])
  }

  const otherType = targetType === 'MEDICAL_RECORD' ? 'CHECKUP_REPORT' : 'MEDICAL_RECORD'
  const targetDrafts = byType.get(targetType) || []
  const otherDrafts = byType.get(otherType) || []
  const imagingDrafts = byType.get('IMAGING') || []

  const ignored: { type: string; count: number }[] = []
  for (const type of ['VACCINE_BOOK', 'ANTIBODY_REPORT', 'NOT_MEDICAL']) {
    const list = byType.get(type) || []
    if (list.length > 0) ignored.push({ type, count: list.length })
  }

  const base = mergeScannedReportDrafts(targetDrafts)[0] || {}
  const folded = mergeScannedReportDrafts(otherDrafts)[0]
  const imaging = mergeScannedReportDrafts(imagingDrafts)[0]

  const draft: Record<string, any> = { ...base }
  const appendText = (key: string, extra: unknown, prefix = '') => {
    const text = String(extra ?? '').trim()
    if (!text) return
    const line = `${prefix}${text}`
    const current = String(draft[key] ?? '').trim()
    if (current && current.includes(line)) return
    draft[key] = current ? `${current}\n${line}` : line
  }

  if (folded) {
    const foldedDate = folded.visitDate || folded.checkupDate
    if (!draft.visitDate && !draft.checkupDate && foldedDate) {
      draft[targetType === 'MEDICAL_RECORD' ? 'visitDate' : 'checkupDate'] = foldedDate
    }
    if (!draft.hospitalName && folded.hospitalName) {
      draft.hospitalName = folded.hospitalName
    }
    if (!draft.followUpDate && folded.followUpDate) {
      draft.followUpDate = folded.followUpDate
    }

    if (targetType === 'MEDICAL_RECORD') {
      // 化验页的数字进「化验数据」；结论/建议没有对应栏目 → 补充说明（标明来源，不丢）
      appendText('labValues', folded.labValues)
      appendText('notes', folded.findings, '检查结论：')
      appendText('notes', folded.recommendations, '医生建议：')
      appendText('notes', folded.notes)
    } else {
      appendText('labValues', folded.labValues)
      appendText('recommendations', folded.recommendations)
      appendText('notes', folded.diagnosis, '医生诊断：')
      appendText('notes', folded.treatment, '医嘱：')
      appendText(
        'notes',
        Array.isArray(folded.medications) ? folded.medications.join('、') : folded.medications,
        '用药：',
      )
      appendText('notes', folded.chiefComplaint || folded.symptoms, '症状：')
      appendText('notes', folded.vitals, '体征：')
      appendText('notes', folded.notes)
    }

    if (!draft.patientName && folded.patientName) {
      draft.patientName = folded.patientName
    }
  }

  if (imaging) {
    // 影像片只归档、不解读：它的 notes 是"检查部位"，正好属于「这次做的检查」
    if (targetType === 'MEDICAL_RECORD') {
      appendText('exams', imaging.notes)
    } else {
      appendText('notes', imaging.notes)
      if (!draft.checkupType && targetDrafts.length === 0) {
        draft.checkupType = 'IMAGING'
      }
    }
    if (!draft.hospitalName && imaging.hospitalName) {
      draft.hospitalName = imaging.hospitalName
    }
    if (!draft.patientName && imaging.patientName) {
      draft.patientName = imaging.patientName
    }
  }

  const combinedLabItems = dedupeStructuredLabItems([
    ...normalizeStructuredLabItems(base?.labItems, base?.labValues),
    ...normalizeStructuredLabItems(folded?.labItems, folded?.labValues),
    ...normalizeStructuredLabItems(imaging?.labItems, imaging?.labValues),
  ])
  if (combinedLabItems.length > 0) {
    draft.labItems = combinedLabItems
  }

  // 多页合并出来的化验数据去重（同一份报告拍两张、两份报告测同一项目）
  if (draft.labValues) {
    draft.labValues = dedupeLabValues(String(draft.labValues))
  } else if (combinedLabItems.length > 0) {
    draft.labValues = formatStructuredLabItemsToText(combinedLabItems)
  }

  const attachments = [base, folded, imaging]
    .flatMap((item) => (Array.isArray(item?.attachments) ? item.attachments : []))
    .map((url) => String(url || '').trim())
    .filter(Boolean)
  draft.attachments = Array.from(new Set(attachments))
  draft.__documentType = targetType

  const hasContent =
    Object.entries(draft).some(
      ([key, value]) =>
        !key.startsWith('__') && key !== 'attachments' && isFilledDraftValue(value),
    ) || draft.attachments.length > 0

  return {
    draft: hasContent ? draft : null,
    matchedEntryType: targetDrafts.length > 0,
    ignored,
  }
}

export function mergeScannedReportDrafts(
  drafts: Record<string, any>[] | null | undefined,
): Record<string, any>[] {
  const list = Array.isArray(drafts) ? drafts.filter(Boolean) : []
  if (list.length === 0) {
    return []
  }

  const merged: Record<string, any> = { ...list[0] }

  for (const draft of list.slice(1)) {
    for (const [key, value] of Object.entries(draft)) {
      // 附件最后统一合并，避免中途把某一页的图覆盖掉
      if (key === 'attachments') {
        continue
      }

      if (!isFilledDraftValue(value)) {
        continue
      }

      const current = merged[key]

      // 前面几页没读到的字段，用后面这几页补上
      if (!isFilledDraftValue(current)) {
        merged[key] = value
        continue
      }

      if (key === 'labItems' && Array.isArray(current) && Array.isArray(value)) {
        merged.labItems = dedupeStructuredLabItems([
          ...normalizeStructuredLabItems(current),
          ...normalizeStructuredLabItems(value),
        ])
        continue
      }

      if (key === 'medicationItems' && (Array.isArray(current) || Array.isArray(value))) {
        merged.medicationItems = mergeStructuredMedicationItems(current, value)
        continue
      }

      if (Array.isArray(current)) {
        merged[key] = Array.from(
          new Set([
            ...current.map((item) => String(item ?? '').trim()).filter(Boolean),
            ...(Array.isArray(value) ? value : [value])
              .map((item) => String(item ?? '').trim())
              .filter(Boolean),
          ]),
        )
        continue
      }

      if (MULTILINE_DRAFT_KEYS.has(key) && typeof current === 'string' && typeof value === 'string') {
        const next = value.trim()
        const existing = current.trim()
        // 两页写着同一句话时不再抄一遍（复印件、双面扫描很常见）
        if (!next || existing.includes(next)) {
          continue
        }

        merged[key] = `${existing}\n${next}`
      }

      // 其余"只有一个答案"的字段（日期、类型、兽医…）：保留第一页读到的值，
      // 不猜、不拼接 —— 拼出"2026-09-012026-09-02"这种日期只会更糟
    }
  }

  const images = list.flatMap((draft) => (
    Array.isArray(draft?.attachments) ? draft.attachments : []
  ))
  // 一条记录里附件类型是字符串数组；顺序按页走，重复的（同一页被选两次）去掉
  merged.attachments = Array.from(new Set(normalizeAttachments(images)))

  return [merged]
}

/**
 * 多张图各自判了类型 → 按"多数页"定这份资料是哪一类。
 *
 * 后端对每一张图独立判定（AUTO 模式），一页被读成"病历"不该把整份
 * 3 页体检报告带成病历 —— 原来取最后一张的判定，纯看运气。
 * 票数相同时以**先出现**的那类为准（页码顺序），结果稳定、可解释。
 * 一张都没判出来时用调用方给的兜底类型。
 */
export function resolveScannedDocumentType(
  votes: (string | null | undefined)[] | null | undefined,
  fallback: string,
): string {
  const counts = new Map<string, number>()

  for (const vote of votes || []) {
    const key = String(vote || '').trim().toUpperCase()
    if (!key || key === 'AUTO') {
      continue
    }

    counts.set(key, (counts.get(key) || 0) + 1)
  }

  let winner = ''
  let winnerCount = 0

  // Map 按插入顺序遍历：票数相同时先出现的那类胜出
  for (const [key, count] of counts) {
    if (count > winnerCount) {
      winner = key
      winnerCount = count
    }
  }

  return winner || fallback
}

/** 合并列表里这条记录的日期（用于排序与摘要） */
export function resolveHealthVisitDate(record: Record<string, any> | null | undefined): string {
  const kind = resolveHealthVisitKind(record)
  const config = getHealthVisitFieldConfig(kind)
  return String(record?.[config.dateKey] || '').trim()
}

/**
 * 「已经好了」一键切换（2026-10-02 老板定：状态不进表单）。
 *
 * 表单里不再问状态，但库里的 status 仍然决定这条记录算不算"还没结束的问题"
 * （时间线把它喂给 AI 七项分析）。所以给已保存的就诊记录留一个一键开关：
 * 好了点一下 → 已康复（不再进 AI）；点错了再点回来 → 治疗中。
 *
 * 体检没有这个概念（检查是一次性的事实），所以只有就诊有。
 */
export function resolveMedicalStatusToggle(record: Record<string, any> | null | undefined): {
  status: MedicalStatusValue
  label: string
  hint: string
} {
  const current = String(record?.status || '').trim()
  if (current === 'RECOVERED') {
    return {
      status: 'TREATING',
      label: '还在治疗中？点一下改回来',
      hint: '已标记为"已经好了"，不再算进 AI 分析',
    }
  }

  return {
    status: 'RECOVERED',
    label: '已经好了',
    hint: '还没好就别点，没好之前会一直算进 AI 分析',
  }
}

/**
 * 病史 + 体检 → 一条按日期从新到旧的列表。
 *
 * 排序规则：日期倒序；同一天**就诊排在体检前面**（先看病、后体检更符合直觉）；
 * 没填日期的草稿一律排到最前面，免得新建的记录跑到列表底部找不着。
 */
export function mergeHealthVisitRecords(
  medicalRecords: Record<string, any>[] | null | undefined,
  checkupRecords: Record<string, any>[] | null | undefined,
): HealthRecordShape[] {
  const medical = (medicalRecords || []).map((record) => normalizeHealthVisitRecord('medical', record))
  const checkup = (checkupRecords || []).map((record) => normalizeHealthVisitRecord('checkup', record))

  return [...medical, ...checkup].sort((a, b) => {
    const dateA = resolveHealthVisitDate(a)
    const dateB = resolveHealthVisitDate(b)

    if (!dateA && !dateB) return 0
    if (!dateA) return -1
    if (!dateB) return 1
    if (dateA !== dateB) return dateA < dateB ? 1 : -1

    // 同一天：就诊在前
    const kindA = resolveHealthVisitKind(a) === 'medical' ? 0 : 1
    const kindB = resolveHealthVisitKind(b) === 'medical' ? 0 : 1
    return kindA - kindB
  })
}

/**
 * 校验：**必填只剩两件**（2026-10-02 老板定的精简版）。
 *
 *   · 日期必填 —— 它是时间线上唯一的时间锚点
 *   · 就诊：**「症状」和「医生诊断」至少填一个**
 *     （很多家长拿不到明确诊断，医生只说"可能是肠胃炎"；
 *      这两项都是饮食标签派生的输入，填哪个都不亏）
 *   · 体检：检查结论必填（体检的价值就在结论上）
 *
 * 用药、医嘱、这次做的检查、体征、补充说明、复查日期、兽医一律不拦着保存。
 */
export function getBeijingTodayDateString(nowMs: number = Date.now()): string {
  const bj = new Date(nowMs + 8 * 3600 * 1000)
  const y = bj.getUTCFullYear()
  const m = String(bj.getUTCMonth() + 1).padStart(2, '0')
  const d = String(bj.getUTCDate()).padStart(2, '0')
  return `${y}-${m}-${d}`
}

export function getHealthVisitValidationError(
  kind: HealthVisitKind,
  record: Record<string, any>,
  nowMs: number = Date.now(),
): string | null {
  const config = getHealthVisitFieldConfig(kind)
  const dateText = normalizeOptionalText(record?.[config.dateKey])

  if (!dateText) {
    return `请选择${config.dateLabel}`
  }

  const today = getBeijingTodayDateString(nowMs)
  const dateDay = dateText.slice(0, 10)
  if (/^\d{4}-\d{2}-\d{2}$/.test(dateDay) && dateDay > today) {
    return `${config.dateLabel}不能晚于今天`
  }

  if (kind === 'medical') {
    const followUpText = normalizeOptionalText(record?.followUpDate)
    if (followUpText && /^\d{4}-\d{2}-\d{2}$/.test(followUpText.slice(0, 10)) && followUpText.slice(0, 10) < dateDay) {
      return '复查日期不能早于就诊日期'
    }
  }

  // 内容必填：**两个字段填一个就行**（2026-10-02 复审后统一成同一套规则）
  //   · 就诊：症状 / 医生诊断 —— 很多家长拿不到明确诊断
  //   · 体检：检查结论 / 医生建议 —— 有的报告只有一堆指标（写在结论里），
  //     有的只写了几句医嘱；两个都是饮食标签派生与 AI 分析的输入，填哪个都不亏
  const contentKeys = config.complaintKey
    ? [config.complaintKey, config.primaryKey]
    : [config.primaryKey, config.adviceKey]
  const contentLabels = config.complaintKey
    ? [config.complaintLabel, config.primaryLabel]
    : [config.primaryLabel, config.adviceLabel]

  const hasContent = contentKeys.some((key) => normalizeOptionalText(record?.[key]))
  if (hasContent) {
    return null
  }

  // 结构化用药、化验数据、专项检查结果或医嘱建议任一有值也放行，绝不强迫家长编造专业诊断术语
  const hasMeds =
    kind === 'medical' &&
    (normalizeMedicationList(record?.medications).length > 0 ||
      (Array.isArray(record?.medicationItems) &&
        record.medicationItems.some((m: any) => Boolean(String(m?.name || '').trim()))))
  const hasLabData =
    Boolean(normalizeOptionalText(record?.labValues)) ||
    (Array.isArray(record?.labItems) &&
      record.labItems.some((item: any) => Boolean(String(item?.name || item?.value || '').trim())))
  const hasSpecialMeta =
    kind === 'checkup' &&
    record?.specialMeta &&
    typeof record.specialMeta === 'object' &&
    Object.keys(record.specialMeta).length > 0
  const hasTreatmentOrNotes =
    Boolean(normalizeOptionalText(record?.treatment)) ||
    Boolean(normalizeOptionalText(record?.notes))

  if (hasMeds || hasLabData || hasSpecialMeta || hasTreatmentOrNotes) {
    return null
  }

  // 只留了原件/症状短视频的记录也放行
  const hasAttachment = normalizeAttachments(record?.attachments).length > 0
  if (hasAttachment) {
    return null
  }

  return `请至少填写「${contentLabels[0]}」或「${contentLabels[1]}」，或上传报告原件`
}

/** 表单草稿 → 接口载荷（按类型分别对回两张表的字段） */
export function buildHealthVisitPayload(kind: 'checkup', record: Record<string, any>): CheckupRecordPayload
export function buildHealthVisitPayload(kind: 'medical', record: Record<string, any>): MedicalRecordPayload
export function buildHealthVisitPayload(
  kind: HealthVisitKind,
  record: Record<string, any>,
): MedicalRecordPayload | CheckupRecordPayload {
  const config = getHealthVisitFieldConfig(kind)
  const notes = config.notesKey ? normalizeOptionalText(record?.[config.notesKey]) : null

  if (kind === 'checkup') {
    const labValuesText = normalizeOptionalText(record?.labValues)
    const hasExplicitLabItems = Array.isArray(record?.labItems)
    const rawLabItems = hasExplicitLabItems ? record.labItems : []
    const labItems = rawLabItems.length > 0
      ? normalizeStructuredLabItems(rawLabItems, labValuesText)
      : (!hasExplicitLabItems && labValuesText)
        ? normalizeStructuredLabItems([], labValuesText)
        : []
    const finalLabText = hasExplicitLabItems && rawLabItems.length === 0
      ? null
      : (labValuesText || (labItems.length > 0 ? formatStructuredLabItemsToText(labItems) : null))
    const normalizedCheckupType =
      resolveHealthCheckupTypeValue(record?.checkupType) || HEALTH_VISIT_DEFAULT_CHECKUP_TYPE
    const attachments = normalizeAttachments(record?.attachments)
    const defaultCat: HealthAttachmentCategory =
      normalizedCheckupType === 'IMAGING'
        ? 'IMAGING'
        : normalizedCheckupType === 'ALLERGY' || normalizedCheckupType === 'GENETIC'
          ? 'SPECIAL_REPORT'
          : 'LAB_REPORT'
    const attachmentItems = normalizeStructuredAttachmentItems(
      record?.attachmentItems,
      attachments,
      defaultCat,
    )
    const entrySource: HealthEntrySourceType | undefined =
      record?.entrySource === 'REPORT_AI' ||
      record?.entrySource === 'MIXED' ||
      record?.entrySource === 'OWNER'
        ? record.entrySource
        : undefined
    const specialMeta =
      record?.specialMeta &&
      typeof record.specialMeta === 'object' &&
      !Array.isArray(record.specialMeta)
        ? record.specialMeta
        : undefined
    return {
      checkupType: normalizedCheckupType,
      checkupDate: normalizeOptionalText(record?.checkupDate) || '',
      findings: normalizeOptionalText(record?.findings),
      labValues: finalLabText,
      labItems: hasExplicitLabItems ? labItems : (labItems.length > 0 ? labItems : undefined),
      hospitalName: normalizeOptionalText(record?.hospitalName),
      recommendations: normalizeOptionalText(record?.recommendations),
      followUpDate: normalizeOptionalText(record?.followUpDate),
      notes: normalizeOptionalText(record?.notes),
      veterinarian: normalizeOptionalText(record?.veterinarian),
      attachments,
      ...(attachmentItems.length > 0 ? { attachmentItems } : {}),
      ...(entrySource ? { entrySource } : {}),
      ...(specialMeta ? { specialMeta } : {}),
    }
  }

  const status = String(record?.status || '').trim()
  const visitDate = normalizeOptionalText(record?.visitDate) || ''
  const labValuesText = normalizeOptionalText(record?.labValues)
  const hasExplicitLabItems = Array.isArray(record?.labItems)
  const rawLabItems = hasExplicitLabItems ? record.labItems : []
  const labItems = rawLabItems.length > 0
    ? normalizeStructuredLabItems(rawLabItems, labValuesText)
    : (!hasExplicitLabItems && labValuesText)
      ? normalizeStructuredLabItems([], labValuesText)
      : []
  const finalLabText = hasExplicitLabItems && rawLabItems.length === 0
    ? null
    : (labValuesText || (labItems.length > 0 ? formatStructuredLabItemsToText(labItems) : null))

  const hasExplicitMedItems = Array.isArray(record?.medicationItems)
  const medicationItems = hasExplicitMedItems
    ? normalizeStructuredMedicationItems(record.medicationItems, undefined, visitDate || undefined)
    : normalizeStructuredMedicationItems(undefined, record?.medications, visitDate || undefined)
  const medications = hasExplicitMedItems
    ? medicationItems.map((m) => m.name)
    : normalizeMedicationList(record?.medications)

  const attachments = normalizeAttachments(record?.attachments)
  const attachmentItems = normalizeStructuredAttachmentItems(
    record?.attachmentItems,
    attachments,
    'MEDICAL_DOC',
  )
  const entrySource: HealthEntrySourceType | undefined =
    record?.entrySource === 'REPORT_AI' ||
    record?.entrySource === 'MIXED' ||
    record?.entrySource === 'OWNER'
      ? record.entrySource
      : undefined
  const parentRecordId = normalizeOptionalText(record?.parentRecordId)

  return {
    visitDate,
    // chiefComplaint 在后端是必填字符串（@IsString），这里给空串而不是 null
    chiefComplaint: normalizeOptionalText(record?.chiefComplaint) || '',
    diagnosis: normalizeOptionalText(record?.diagnosis) || '',
    labValues: finalLabText,
    labItems: hasExplicitLabItems ? labItems : (labItems.length > 0 ? labItems : undefined),
    hospitalName: normalizeOptionalText(record?.hospitalName),
    // treatment = 医嘱/回家注意；exams = 这次做的检查；vitals = 体征（2026-10-02）
    treatment: normalizeOptionalText(record?.treatment),
    exams: normalizeOptionalText(record?.exams),
    vitals: normalizeOptionalText(record?.vitals),
    medications,
    medicationItems: hasExplicitMedItems ? medicationItems : (medicationItems.length > 0 ? medicationItems : undefined),
    status: (getMedicalStatusOptions().some((option) => option.value === status)
      ? status
      : 'TREATING') as MedicalStatusValue,
    followUpDate: normalizeOptionalText(record?.followUpDate),
    veterinarian: normalizeOptionalText(record?.veterinarian),
    notes,
    attachments,
    ...(attachmentItems.length > 0 ? { attachmentItems } : {}),
    ...(entrySource ? { entrySource } : {}),
    ...(parentRecordId ? { parentRecordId } : {}),
  }
}

export function defaultMedicationTimesForFreq(freq?: number | null): string[] {
  if (freq === 3) return ['08:00', '13:00', '20:00']
  if (freq === 2) return ['08:00', '20:00']
  return ['09:00']
}

function normalizeMedicationItemKey(name: unknown): string {
  return String(name ?? '')
    .replace(/\u3000/g, ' ')
    .replace(/（/g, '(')
    .replace(/）/g, ')')
    .replace(/\s+/g, '')
    .toLowerCase()
}

const VALID_MEDICATION_MODES = new Set<MedicationMode>([
  'DAILY',
  'IN_CLINIC',
  'LONG_TERM',
  'EVERY_OTHER_DAY',
  'AS_NEEDED',
])

export function normalizeStructuredMedicationItems(
  rawItems: unknown,
  fallbackNames?: unknown,
  defaultStartDate?: string,
): StructuredMedicationItem[] {
  const byKey = new Map<string, StructuredMedicationItem>()
  const order: string[] = []
  const validStart =
    defaultStartDate && /^\d{4}-\d{2}-\d{2}$/.test(defaultStartDate.slice(0, 10))
      ? defaultStartDate.slice(0, 10)
      : undefined

  const upsert = (item: StructuredMedicationItem) => {
    const name = String(item.name || '').trim()
    const key = normalizeMedicationItemKey(name)
    if (!key) return
    const rawMode = String(item.mode || '').trim().toUpperCase() as MedicationMode
    const mode = VALID_MEDICATION_MODES.has(rawMode) ? rawMode : undefined
    const dose = typeof item.dose === 'string' && item.dose.trim() ? item.dose.trim() : undefined
    const prev = byKey.get(key)
    if (prev) {
      byKey.set(key, {
        name: prev.name.length >= name.length ? prev.name : name,
        mode: prev.mode ?? mode ?? undefined,
        dose: prev.dose ?? dose ?? undefined,
        freq: prev.freq ?? item.freq ?? undefined,
        days: prev.days ?? item.days ?? undefined,
        startDate: prev.startDate ?? item.startDate ?? undefined,
        times: prev.times && prev.times.length > 0 ? prev.times : item.times,
      })
      return
    }
    order.push(key)
    const cleaned: StructuredMedicationItem = { name }
    if (mode) cleaned.mode = mode
    if (dose) cleaned.dose = dose
    if (mode !== 'IN_CLINIC' && (item.freq === 1 || item.freq === 2 || item.freq === 3)) {
      cleaned.freq = item.freq
    }
    if (
      mode !== 'IN_CLINIC' &&
      mode !== 'LONG_TERM' &&
      typeof item.days === 'number' &&
      Number.isFinite(item.days) &&
      item.days >= 1 &&
      item.days <= 365
    ) {
      cleaned.days = Math.round(item.days)
    }
    if (item.startDate && /^\d{4}-\d{2}-\d{2}$/.test(item.startDate.slice(0, 10))) {
      cleaned.startDate = item.startDate.slice(0, 10)
    } else if ((cleaned.freq || cleaned.days || mode === 'LONG_TERM' || mode === 'EVERY_OTHER_DAY') && validStart) {
      cleaned.startDate = validStart
    }
    if (mode !== 'IN_CLINIC' && Array.isArray(item.times) && item.times.length > 0) {
      const validTimes = item.times
        .map((t) => String(t || '').trim())
        .filter((t) => /^([01]\d|2[0-3]):([0-5]\d)$/.test(t))
        .slice(0, 3)
      if (validTimes.length > 0) cleaned.times = validTimes
    }
    byKey.set(key, cleaned)
  }

  if (Array.isArray(rawItems)) {
    for (const entry of rawItems) {
      if (typeof entry === 'string') {
        upsert({ name: entry })
      } else if (entry && typeof entry === 'object') {
        const obj = entry as Record<string, any>
        const rawFreq = Number(obj.freq)
        const freq = rawFreq === 1 || rawFreq === 2 || rawFreq === 3 ? rawFreq : undefined
        const rawDays = Number(obj.days)
        const days = Number.isFinite(rawDays) && rawDays >= 1 && rawDays <= 365 ? Math.round(rawDays) : undefined
        upsert({
          name: String(obj.name || obj.drugName || '').trim(),
          mode: typeof obj.mode === 'string' ? (obj.mode as MedicationMode) : undefined,
          dose: typeof obj.dose === 'string' ? obj.dose : undefined,
          freq,
          days,
          startDate: typeof obj.startDate === 'string' ? obj.startDate : undefined,
          times: Array.isArray(obj.times) ? obj.times : undefined,
        })
      }
    }
  }

  const names = normalizeMedicationList(fallbackNames)
  for (const name of names) {
    upsert({ name })
  }

  return order.map((key) => byKey.get(key)!).filter(Boolean)
}

export function mergeStructuredMedicationItems(
  first: unknown,
  second: unknown,
  defaultStartDate?: string,
): StructuredMedicationItem[] {
  return normalizeStructuredMedicationItems(
    [
      ...normalizeStructuredMedicationItems(first, undefined, defaultStartDate),
      ...normalizeStructuredMedicationItems(second, undefined, defaultStartDate),
    ],
    undefined,
    defaultStartDate,
  )
}

export function addDateTextDays(dateText: string, deltaDays: number): string {
  const clean = String(dateText || '').slice(0, 10)
  if (!/^\d{4}-\d{2}-\d{2}$/.test(clean)) return ''
  const [y, m, d] = clean.split('-').map(Number)
  const dt = new Date(Date.UTC(y, m - 1, d + deltaDays))
  const yy = dt.getUTCFullYear()
  const mm = String(dt.getUTCMonth() + 1).padStart(2, '0')
  const dd = String(dt.getUTCDate()).padStart(2, '0')
  return `${yy}-${mm}-${dd}`
}

export function diffDateTextDaysLocal(targetDateText: string, baseDateText: string): number {
  const a = String(targetDateText || '').slice(0, 10)
  const b = String(baseDateText || '').slice(0, 10)
  if (!/^\d{4}-\d{2}-\d{2}$/.test(a) || !/^\d{4}-\d{2}-\d{2}$/.test(b)) return 0
  const [ay, am, ad] = a.split('-').map(Number)
  const [by, bm, bd] = b.split('-').map(Number)
  return Math.round((Date.UTC(ay, am - 1, ad) - Date.UTC(by, bm - 1, bd)) / 86400000)
}

export function resolveMedicationCourseDates(
  item: StructuredMedicationItem,
  fallbackStartDate: string,
): { startDate: string; endDate: string | null; days: number | null } {
  const start =
    (item.startDate && /^\d{4}-\d{2}-\d{2}$/.test(item.startDate.slice(0, 10))
      ? item.startDate.slice(0, 10)
      : '') ||
    (fallbackStartDate && /^\d{4}-\d{2}-\d{2}$/.test(fallbackStartDate.slice(0, 10))
      ? fallbackStartDate.slice(0, 10)
      : '')
  const days =
    typeof item.days === 'number' && Number.isFinite(item.days) && item.days >= 1
      ? Math.round(item.days)
      : null
  const endDate = start && days ? addDateTextDays(start, days - 1) : null
  return { startDate: start, endDate, days }
}

export function shouldIncludeMedInHomeReminder(
  item: StructuredMedicationItem | null | undefined,
): boolean {
  if (!item || !String(item.name || '').trim()) return false
  if (item.mode === 'IN_CLINIC' || item.mode === 'AS_NEEDED') return false
  return true
}

export function reattachLabRefRanges<T extends { group?: string | null; name?: string | null; refRange?: string | null }>(
  parsedItems: T[],
  referenceItems: Array<{ group?: string | null; name?: string | null; refRange?: string | null }>,
): T[] {
  if (!Array.isArray(parsedItems) || parsedItems.length === 0) return parsedItems || []
  if (!Array.isArray(referenceItems) || referenceItems.length === 0) return parsedItems

  const byGroupAndName = new Map<string, string>()
  const byNameOnly = new Map<string, string>()
  for (const ref of referenceItems) {
    const refRange = String(ref?.refRange || '').trim()
    const nameKey = String(ref?.name || '').trim().toLowerCase()
    if (!refRange || !nameKey) continue
    const groupKey = String(ref?.group || '').trim().toLowerCase()
    if (groupKey) {
      byGroupAndName.set(`${groupKey}::${nameKey}`, refRange)
    }
    if (!byNameOnly.has(nameKey)) {
      byNameOnly.set(nameKey, refRange)
    }
  }

  return parsedItems.map((item) => {
    if (String(item?.refRange || '').trim()) return item
    const nameKey = String(item?.name || '').trim().toLowerCase()
    if (!nameKey) return item
    const groupKey = String(item?.group || '').trim().toLowerCase()
    const matched =
      (groupKey ? byGroupAndName.get(`${groupKey}::${nameKey}`) : undefined) ||
      byNameOnly.get(nameKey)
    return matched ? { ...item, refRange: matched } : item
  })
}

export function normalizeSharedSafetyAlerts(
  snapshot: Record<string, any> | null | undefined,
): Array<{ kind: string; title: string; detail?: string }> {
  if (!snapshot || typeof snapshot !== 'object') return []
  const raw = snapshot.safetyAlerts
  if (Array.isArray(raw) && raw.length > 0) {
    return raw.filter((item: any) => Boolean(item && item.title))
  }

  const out: Array<{ kind: string; title: string; detail?: string }> = []
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    const geneticAlerts = Array.isArray((raw as any).geneticAlerts)
      ? (raw as any).geneticAlerts
      : []
    for (const g of geneticAlerts) {
      const geneName = String(g?.label || g?.gene || '高风险基因').trim()
      const rawResult = String(g?.rawResult || '').trim()
      const alertText = String(g?.safetyAlert || '').trim()
      out.push({
        kind: 'GENETIC',
        title: `${geneName}${rawResult ? `（${rawResult}）` : ''}`,
        ...(alertText || g?.date
          ? { detail: [alertText, g?.date ? `检出日期 ${g.date}` : ''].filter(Boolean).join(' · ') }
          : {}),
      })
    }

    const vaccineReactions = Array.isArray((raw as any).vaccineReactions)
      ? (raw as any).vaccineReactions
      : []
    for (const va of vaccineReactions) {
      out.push({
        kind: 'VACCINE_REACTION',
        title: `既往疫苗严重反应：${va.vaccineName || '疫苗'}`,
        detail: `${va.date || ''}${va.reactionTags?.length ? ` · ${va.reactionTags.join('、')}` : ''}${va.notes ? `（${va.notes}）` : ''}`.trim(),
      })
    }

    const foodAllergies = Array.isArray((raw as any).foodAllergies)
      ? (raw as any).foodAllergies
      : []
    if (foodAllergies.length > 0) {
      out.push({
        kind: 'ALLERGY',
        title: `过敏禁忌：${foodAllergies.map((a: any) => a.allergen).filter(Boolean).join('、')}`,
      })
    }
    return out
  }

  const summary = snapshot.summary || {}
  if (Array.isArray(summary.allergies) && summary.allergies.length > 0) {
    out.push({
      kind: 'ALLERGY',
      title: `过敏禁忌：${summary.allergies.map((a: any) => a.allergen).filter(Boolean).join('、')}`,
    })
  }
  const vacAlerts = summary.vaccines?.allergyAlerts
  if (Array.isArray(vacAlerts)) {
    for (const va of vacAlerts) {
      out.push({
        kind: 'VACCINE_REACTION',
        title: `既往疫苗严重反应：${va.vaccineName || '疫苗'}`,
        detail: `${va.date || ''}${va.reactionTags?.length ? ` · ${va.reactionTags.join('、')}` : ''}`.trim(),
      })
    }
  }
  return out
}

/**
 * 判断某条用药是否仍在疗程内（用于顶条与提醒抽屉自动退场，避免老药永远挂屏）：
 *   - 病历已痊愈：直接退场
 *   - 有明确天数：过了疗程结束日（today > endDate）自动退场
 *   - 老记录无天数：慢性病保留，其余超过就诊日 14 天后自动退场（与后端口径一致）
 */
export function isMedicationActiveOnDate(
  item: StructuredMedicationItem,
  today: string,
  recordVisitDate: string,
  recordStatus?: string,
): boolean {
  if (recordStatus === 'RECOVERED') return false
  if (!shouldIncludeMedInHomeReminder(item)) return false
  if (item.mode === 'LONG_TERM') return true
  const course = resolveMedicationCourseDates(item, recordVisitDate || today)
  if (course.endDate) {
    return today <= course.endDate
  }
  if (recordStatus === 'CHRONIC') return true
  if (recordVisitDate && /^\d{4}-\d{2}-\d{2}$/.test(recordVisitDate.slice(0, 10))) {
    const elapsed = diffDateTextDaysLocal(today, recordVisitDate.slice(0, 10))
    return elapsed <= 14
  }
  return true
}

/**
 * 判断复诊/复查日期是否仍在待跟进窗口（看病已痊愈退出；逾期超过 7 天自动退场）。
 */
export function isFollowUpPendingOnDate(
  followUpDate: string | null | undefined,
  today: string,
  kind: HealthVisitKind,
  status?: string,
): boolean {
  const clean = String(followUpDate || '').slice(0, 10)
  if (!/^\d{4}-\d{2}-\d{2}$/.test(clean)) return false
  if (kind === 'medical' && status === 'RECOVERED') return false
  const daysUntil = diffDateTextDaysLocal(clean, today)
  return daysUntil >= -7
}

export function formatMedicationCompactLabel(item: StructuredMedicationItem): string {
  const parts: string[] = []
  if (item.dose && item.dose.trim()) {
    parts.push(`每次${item.dose.trim()}`)
  }
  if (item.mode === 'IN_CLINIC') {
    parts.push('医院已打针')
  } else if (item.mode === 'LONG_TERM') {
    if (item.freq === 1 || item.freq === 2 || item.freq === 3) {
      parts.push(`每日${item.freq}次`)
    }
    parts.push('长期维持')
  } else if (item.mode === 'EVERY_OTHER_DAY') {
    parts.push('隔天1次')
    if (item.days && item.days > 0) parts.push(`${item.days}天`)
  } else if (item.mode === 'AS_NEEDED') {
    parts.push('按需使用')
  } else {
    if (item.freq === 1 || item.freq === 2 || item.freq === 3) {
      parts.push(`每日${item.freq}次`)
    }
    if (item.days && item.days > 0) {
      parts.push(`${item.days}天`)
    }
  }
  return parts.length > 0 ? `${item.name}（${parts.join(' · ')}）` : item.name
}

/** 用药：表单里按顿号/逗号/换行填，存库时拆成数组 */
export function normalizeMedicationList(value: unknown): string[] {
  if (Array.isArray(value)) {
    return value.map((item) => String(item).trim()).filter(Boolean)
  }

  const text = typeof value === 'string' ? value : ''
  return text
    .split(/[、,，\n]/)
    .map((item) => item.trim())
    .filter(Boolean)
}

/**
 * 列表行的标题与摘要（2026-10-02 改）。
 *
 * 标题改成**"有什么就显示什么"**：
 *   · 就诊：症状 → 医生诊断 → 新记录
 *   · 体检：体检类型 → 检查结论 → 新记录
 *
 * 原来固定用"症状"当标题，可症状藏在「更多」里 ——
 * 家长只填了诊断+日期，卡片上却写着「未填写症状」；
 * 定制食谱下单时系统代写的那条记录更是直接显示"定制食谱时提供"。
 *
 * 摘要里不再显示状态：状态已经不在表单里问了（老板 2026-10-02 定），
 * 卡片上摆一个家长改不了的标签只会让人困惑；营养师端照旧能看到。
 */
const CHECKUP_BOILERPLATE_PHRASE_RE =
  /无提示意义|无明显提示意义|无临床(?:提示)?意义|仅对本次(?:检测)?样本负责|本结果仅供(?:临床)?参考|检验结果仅供参考|以下结果仅供参考|参考范围如下/
const CHECKUP_SINGLE_MARKER_NORMAL_RE =
  /^[A-Za-z][A-Za-z0-9._/-]{0,15}\s*[:：]\s*(?:无提示意义(?:或基本正常)?|无异常|基本正常|正常|阴性|未见异常|[-—]+)[\s;；。,.，]*$/

/**
 * 过滤掉化验单仪器自带的单项判读备注或免责声明（例如「cCRP:无提示意义或基本正常;」），
 * 避免它们被当成体检卡片大标题误导家长。
 */
export function sanitizeCheckupSummaryText(raw: unknown): string {
  const text = String(raw || '').trim()
  if (!text) return ''

  const kept = text
    .split(/[\n\r]+/)
    .flatMap((line) => line.split(/[;；]+/))
    .map((segment) => segment.trim())
    .filter((segment) => {
      if (!segment) return false
      if (CHECKUP_BOILERPLATE_PHRASE_RE.test(segment)) return false
      if (CHECKUP_SINGLE_MARKER_NORMAL_RE.test(segment)) return false
      return true
    })

  return kept.join('；').trim()
}

function extractReadableCheckupGroups(record: Record<string, any>): string[] {
  const seen = new Set<string>()
  const groups: string[] = []
  const pushGroup = (raw: unknown) => {
    const cleaned = String(raw || '')
      .replace(/[【】\[\]：:]+/g, '')
      .replace(/(?:检验|检测|检查)?报告(?:单)?$/g, '')
      .trim()
    if (!cleaned || cleaned.length > 12) return
    if (/^(?:化验|化验数据|化验结果|检验|检查|其他|默认|常规)$/.test(cleaned)) return
    // 必须含中文项目大类名，排除单个英文指标缩写（如 cCRP / ALT）
    if (!/[\u4e00-\u9fa5]{2,}/.test(cleaned)) return
    if (seen.has(cleaned)) return
    seen.add(cleaned)
    groups.push(cleaned)
  }

  if (Array.isArray(record?.labItems)) {
    for (const item of record.labItems) {
      pushGroup(item?.group)
    }
  }
  if (groups.length === 0 && typeof record?.labValues === 'string' && record.labValues.trim()) {
    for (const block of parseLabBlocks(record.labValues)) {
      pushGroup(block.title)
    }
  }
  return groups
}

export function buildHealthVisitSummary(
  kind: HealthVisitKind,
  record: Record<string, any>,
): HealthRecordSummary {
  const config = getHealthVisitFieldConfig(kind)
  const attachmentCount = normalizeAttachments(record?.attachments).length

  // 标题：**就诊放医生诊断、体检放检查结论**（2026-10-02 老板第二次实测定的）。
  // 原来就诊的标题是"症状摘要"，家长一眼看到的是长长一句主诉，看不出这条是什么病；
  // 体检的结论太长（识别把化验数值堆进旧记录的情况）或只是仪器判读样板句（如「cCRP:无提示意义或基本正常;」）不当标题；
  // 正常的多字句临床结论（例如"血常规基本正常，ALT 偏高..."）保留并在卡片上用 2 行截断。
  const labUnitRegex = /(U\/L|mmol\/L|umol\/L|g\/L|10\^|参考值)/i
  const isLabDump = (value: string) =>
    Boolean(value) && (
      value.includes('\n') ||
      (/\d/.test(value) && labUnitRegex.test(value) && value.length > 24)
    )
  const rawPrimaryText = String(record?.[config.primaryKey] || '').trim()
  const primaryText = kind === 'checkup'
    ? sanitizeCheckupSummaryText(rawPrimaryText)
    : rawPrimaryText
  const shortPrimary = primaryText && !isLabDump(primaryText) ? primaryText : ''
  const complaintText = config.complaintKey
    ? String(record?.[config.complaintKey] || '').trim()
    : ''
  const shortComplaint = complaintText && !isLabDump(complaintText) ? complaintText : ''

  let checkupFallbackTitle = ''
  if (kind === 'checkup' && !shortPrimary) {
    const typeLabel = formatHealthCheckupTypeLabel(record?.checkupType)
    const groups = extractReadableCheckupGroups(record)
    if (groups.length > 0) {
      const groupPreview = groups.slice(0, 2).join(' · ') + (groups.length > 2 ? '等' : '')
      checkupFallbackTitle = typeLabel
        ? `${typeLabel}（${groupPreview}）`
        : `${groupPreview}检查`
    } else {
      checkupFallbackTitle = typeLabel
    }
  }

  const candidates = kind === 'checkup'
    ? [shortPrimary, checkupFallbackTitle]
    : [shortPrimary, shortComplaint]

  const title = candidates
    .map((value) => String(value || '').trim())
    .find(Boolean) || (kind === 'checkup' ? '检查记录' : '就诊记录')

  // 摘要行只留"这条里有什么"：**日期挪到卡片头部、医嘱不再重复**（老板：信息太多）。
  const labValues = String(record?.labValues || '').trim()
  const parts = [
    labValues ? '含化验数据' : '',
    attachmentCount > 0 ? `含 ${attachmentCount} 个附件` : '',
  ].filter(Boolean)

  return { title, detail: parts.join(' · ') }
}

/**
 * 「病例」板块的元信息（标题/按钮/空态文案）。
 *
 * 形状与 HealthRecordTypeMeta 保持一致，这样组件里 activeTypeMeta.xxx
 * 那套写法不用改。空态文案按老板的口径写得具体一点——
 * "还没有记录"太干，家长不知道该记什么。
 */
export function getHealthVisitSectionMeta(
  kind: HealthVisitKind = 'medical',
): HealthRecordTypeMeta {
  return {
    type: 'medical',
    label: kind === 'checkup' ? '检查' : '就诊',
    addLabel: '新增记录',
    emptyTitle: kind === 'checkup' ? '还没有检查记录' : '还没有就诊记录',
    accentClass: 'health-records--visit',
  }
}

export function getHealthTabEmptyTitle(tabKind: HealthRecordType): string {
  if (tabKind === 'checkup') return '还没有检查记录'
  if (tabKind === 'allergy') return '还没有过敏记录'
  return '还没有就诊记录'
}

/** 把就诊/体检扫描中被跳过的页（疫苗本 / 过敏报告 / 非医疗资料）转成准确的提示文案 */
export function formatIgnoredScanPagesNote(
  ignored: { type: string; count: number }[],
): string {
  if (!Array.isArray(ignored) || ignored.length === 0) {
    return ''
  }

  const countOf = (type: string) =>
    ignored
      .filter((item) => String(item?.type || '').toUpperCase() === type)
      .reduce((sum, item) => sum + (Number(item?.count) || 0), 0)

  const parts: string[] = []
  const vaccineCount = countOf('VACCINE_BOOK')
  const antibodyCount = countOf('ANTIBODY_REPORT')
  const allergyCount = countOf('ALLERGY_REPORT')
  const notMedicalCount = countOf('NOT_MEDICAL')

  if (vaccineCount > 0) {
    parts.push(`${vaccineCount} 张看起来是疫苗本，请到「疫苗」板块上传`)
  }
  if (antibodyCount > 0) {
    parts.push(`${antibodyCount} 张看起来是抗体检测报告，请到「疫苗」板块上传`)
  }
  if (allergyCount > 0) {
    parts.push(`${allergyCount} 张看起来是过敏原检测报告，请在定制食谱流程中上传`)
  }
  if (notMedicalCount > 0) {
    parts.push(`${notMedicalCount} 张看起来不是宠物医疗资料，已跳过`)
  }

  return parts.length > 0 ? `有 ${parts.join('；')}` : ''
}

export function getHealthTabEmptyHint(_tabKind: HealthRecordType): string {
  // 2026-12-15 极简定稿：空态只留一句标题，不再堆砌教学说明段
  return ''
}
