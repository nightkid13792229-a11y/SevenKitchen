import type {
  AgentDesignContext,
  AgentDesignContextAttachment,
  AgentDesignContextAttachmentKind,
  AgentDesignContextAttachmentRecordType,
  DogContextFingerprintSnapshot,
  LegacyOrderComparisonFallback,
  PlanChangeSemanticCandidate,
} from './design-context.types';
import { summarizeStructuredLabItems } from '../../../domain/health/structured-lab';

/**
 * 本单设计上下文的纯函数部分（2026-11-19）。
 *
 * 查询在 `RecipeDesignerService.getAgentDesignContext` 里做；这里只放
 * “附件分类 / 标签生成 / 给模型看的摘要”这类可单测的逻辑。
 */

const IMAGE_EXTENSIONS = new Set([
  'jpg',
  'jpeg',
  'png',
  'webp',
  'gif',
  'bmp',
  'tif',
  'tiff',
  'heic',
  'heif',
]);

const PDF_EXTENSIONS = new Set(['pdf']);

/** 按 URL 的扩展名判断原件类型；判断不了时按 OTHER 处理，不猜。 */
export function classifyAttachment(
  url: string,
): AgentDesignContextAttachmentKind {
  const path = String(url ?? '')
    .split('?')[0]
    .split('#')[0];
  const match = /\.([a-z0-9]+)$/i.exec(path);
  const extension = match?.[1]?.toLowerCase() ?? '';
  if (IMAGE_EXTENSIONS.has(extension)) return 'IMAGE';
  if (PDF_EXTENSIONS.has(extension)) return 'PDF';
  return 'OTHER';
}

const RECORD_TYPE_LABEL: Record<
  AgentDesignContextAttachmentRecordType,
  string
> = {
  MEDICAL: '就诊',
  CHECKUP: '体检',
  ALLERGY: '过敏报告',
};

/**
 * 把一条记录上的附件 URL 数组转成稳定 id + 标签。
 *
 * id 用「记录类型:记录 id:序号」而不是 URL：模型引用的是“第几张”，
 * URL 又长又可能带签名参数，不适合进上下文。
 */
export function buildAttachmentList(
  recordType: AgentDesignContextAttachmentRecordType,
  recordId: string,
  recordDate: string | null,
  urls: readonly string[] | null | undefined,
): AgentDesignContextAttachment[] {
  const list = Array.isArray(urls) ? urls : [];
  return list
    .map((url, index) => ({ url, index }))
    .filter(({ url }) => typeof url === 'string' && url.trim().length > 0)
    .map(({ url, index }) => ({
      id: `${recordType}:${recordId}:${index}`,
      recordType,
      recordId,
      recordDate,
      kind: classifyAttachment(url as string),
      label: `${RECORD_TYPE_LABEL[recordType]}${recordDate ? ` ${recordDate}` : ''} 附件${index + 1}`,
      url: url as string,
    }));
}

function normalizeFreeText(value: string | null | undefined): string {
  return String(value ?? '')
    .trim()
    .replace(/\s+/g, ' ');
}

function normalizeStringList(values: unknown): string[] {
  const set = new Set<string>();
  if (Array.isArray(values)) {
    for (const item of values) {
      const text = String(item ?? '').trim();
      if (text) set.add(text);
    }
  } else if (typeof values === 'string') {
    for (const part of values.split(/[、,，;；/\n]+/)) {
      const text = part.trim();
      if (text) set.add(text);
    }
  }
  return [...set].sort();
}

function formatMedicalSummary(
  rec: AgentDesignContext['medicalRecords'][number] | null | undefined,
): string | null {
  if (!rec) return null;
  const labSummary = summarizeStructuredLabItems(rec.labItems, rec.labValues);
  const labText =
    labSummary.abnormalCount > 0
      ? `异常化验：${labSummary.previewText}`
      : labSummary.totalCount > 0
        ? `化验：${labSummary.previewText}`
        : null;
  const parts = [
    rec.visitDate ? `日期：${rec.visitDate}` : null,
    rec.status ? `状态：${rec.status}` : null,
    rec.diagnosis ? `诊断：${rec.diagnosis}` : null,
    rec.chiefComplaint ? `主诉：${rec.chiefComplaint}` : null,
    rec.treatment ? `医嘱：${rec.treatment}` : null,
    labText,
    rec.hospitalName ? `医院：${rec.hospitalName}` : null,
    rec.notes ? `备注：${rec.notes}` : null,
  ].filter(Boolean);
  return parts.length > 0 ? parts.join('；') : null;
}

function formatCheckupSummary(
  rec: AgentDesignContext['checkupRecords'][number] | null | undefined,
): string | null {
  if (!rec) return null;
  const labSummary = summarizeStructuredLabItems(rec.labItems, rec.labValues);
  const labText =
    labSummary.abnormalCount > 0
      ? `异常化验：${labSummary.previewText}`
      : labSummary.totalCount > 0
        ? `化验：${labSummary.previewText}`
        : null;
  const parts = [
    rec.checkupDate ? `日期：${rec.checkupDate}` : null,
    rec.checkupType ? `类型：${rec.checkupType}` : null,
    rec.findings ? `结论：${rec.findings}` : null,
    labText,
    rec.recommendations ? `建议：${rec.recommendations}` : null,
    rec.hospitalName ? `医院：${rec.hospitalName}` : null,
    rec.notes ? `备注：${rec.notes}` : null,
  ].filter(Boolean);
  return parts.length > 0 ? parts.join('；') : null;
}

/** 为狗狗当前订单与健康记录生成紧凑快照，用于老客复用方案的实质变化对比。 */
export function buildDogContextSnapshot(
  context: Pick<
    AgentDesignContext,
    'dog' | 'order' | 'medicalRecords' | 'checkupRecords' | 'allergyRecords'
  >,
  capturedAt = new Date().toISOString(),
): DogContextFingerprintSnapshot {
  const allergySet = new Set<string>();
  for (const item of normalizeStringList(context.dog?.allergyFoods)) {
    allergySet.add(item);
  }
  for (const item of normalizeStringList(context.order?.allergies)) {
    allergySet.add(item);
  }
  for (const row of context.allergyRecords ?? []) {
    const v = String(row.allergen ?? '').trim();
    if (v) allergySet.add(v);
  }
  const conditionSet = new Set<string>(
    normalizeStringList(context.order?.medicalConditions),
  );
  const stomachSet = new Set<string>(
    normalizeStringList(context.order?.stomachConditions),
  );
  const attachmentSet = new Set<string>(
    normalizeStringList(context.order?.attachments),
  );
  const latestMedical = context.medicalRecords?.[0] ?? null;
  const latestCheckup = context.checkupRecords?.[0] ?? null;
  const latestAllergy = context.allergyRecords?.[0] ?? null;

  return {
    capturedAt,
    weightKg: context.dog?.currentWeightKg ?? null,
    bcsScore: context.dog?.bcsScore ?? null,
    lifeStage: context.dog?.lifeStage ?? null,
    neutered:
      typeof context.dog?.neutered === 'boolean' ? context.dog.neutered : null,
    allergies: [...allergySet].sort(),
    medicalConditions: [...conditionSet].sort(),
    stomachConditions: [...stomachSet].sort(),
    stomachOther: normalizeFreeText(context.order?.stomachOther) || null,
    allergyText: normalizeFreeText(context.order?.allergyText) || null,
    additionalNotes: normalizeFreeText(context.order?.notes) || null,
    attachmentUrls: [...attachmentSet].sort(),
    latestMedicalRecordId: latestMedical?.id ?? null,
    latestMedicalVisitDate: latestMedical?.visitDate ?? null,
    latestMedicalSummary: formatMedicalSummary(latestMedical),
    latestCheckupRecordId: latestCheckup?.id ?? null,
    latestCheckupDate: latestCheckup?.checkupDate ?? null,
    latestCheckupSummary: formatCheckupSummary(latestCheckup),
    latestAllergyRecordId: latestAllergy?.id ?? null,
    latestAllergyCreatedAt:
      latestAllergy?.createdAt ?? latestAllergy?.observedAt ?? null,
    targetGoal: context.order?.targetGoal ?? null,
    needsHealthManagement: Boolean(context.order?.needsHealthManagement),
  };
}

export interface DogContextDiffResult {
  hasSubstantialChange: boolean;
  changes: string[];
  hardChanges: string[];
  semanticCandidates: PlanChangeSemanticCandidate[];
}

/** 对比“上次方案确认时的狗狗上下文快照”与“当前最新档案”，返回硬变化与待语义复核候选项。 */
export function diffDogContextSnapshots(
  previous: DogContextFingerprintSnapshot | null,
  current: DogContextFingerprintSnapshot,
  previousConfirmedAt?: string | null,
  previousOrderFallback?: LegacyOrderComparisonFallback | null,
): DogContextDiffResult {
  const hardChanges: string[] = [];
  const semanticCandidates: PlanChangeSemanticCandidate[] = [];

  const confirmedDate = previousConfirmedAt
    ? previousConfirmedAt.slice(0, 10)
    : null;

  const pushTextCandidate = (
    field: 'additionalNotes' | 'allergyText' | 'stomachOther',
    label: string,
    defaultChangeText: string,
    prevRaw: string | null | undefined,
    currRaw: string | null | undefined,
  ) => {
    const before = normalizeFreeText(prevRaw);
    const after = normalizeFreeText(currRaw);
    if (before !== after) {
      semanticCandidates.push({
        field,
        label,
        before: before || null,
        after: after || null,
        defaultChangeText,
      });
    }
  };

  if (!previous) {
    if (
      confirmedDate &&
      current.latestMedicalVisitDate &&
      current.latestMedicalVisitDate > confirmedDate
    ) {
      const defaultText = `新增就诊记录（${current.latestMedicalVisitDate}）`;
      semanticCandidates.push({
        field: 'medicalRecord',
        label: '新增就诊记录',
        before: null,
        after: current.latestMedicalSummary || current.latestMedicalVisitDate,
        defaultChangeText: defaultText,
      });
    }
    if (
      confirmedDate &&
      current.latestCheckupDate &&
      current.latestCheckupDate > confirmedDate
    ) {
      const defaultText = `新增体检记录（${current.latestCheckupDate}）`;
      semanticCandidates.push({
        field: 'checkupRecord',
        label: '新增体检记录',
        before: null,
        after: current.latestCheckupSummary || current.latestCheckupDate,
        defaultChangeText: defaultText,
      });
    }
    if (
      confirmedDate &&
      current.latestAllergyCreatedAt &&
      current.latestAllergyCreatedAt.slice(0, 10) > confirmedDate
    ) {
      hardChanges.push('新增过敏记录');
    }

    // 历史老单虽然没有快照，但数据库里留有上一笔订单的原始信息，可直接跨单对照。
    if (previousOrderFallback) {
      if (
        previousOrderFallback.targetGoal !== current.targetGoal ||
        previousOrderFallback.needsHealthManagement !==
          current.needsHealthManagement
      ) {
        hardChanges.push('定制目标或健康管理要求有变化');
      }
      if (
        JSON.stringify(normalizeStringList(previousOrderFallback.medicalConditions)) !==
        JSON.stringify(normalizeStringList(current.medicalConditions))
      ) {
        hardChanges.push('订单健康状况声明有变化');
      }
      if (
        JSON.stringify(normalizeStringList(previousOrderFallback.stomachConditions)) !==
        JSON.stringify(normalizeStringList(current.stomachConditions))
      ) {
        hardChanges.push('肠胃情况有变化');
      }
      const prevOrderAllergies = new Set(
        normalizeStringList(previousOrderFallback.allergies),
      );
      const currOrderAllergies = normalizeStringList(current.allergies);
      // 历史订单的 allergies 字段本身可能只是订单级（不含狗狗档案 allergyRecords），
      // 只对比两边均存在的订单勾选或新增项，避免误把原本已在档案里的过敏算成变化。
      if (
        prevOrderAllergies.size > 0 &&
        [...prevOrderAllergies].some((a) => !currOrderAllergies.includes(a))
      ) {
        hardChanges.push('过敏/忌口清单有变化');
      }
      const prevAttachments = new Set(
        normalizeStringList(previousOrderFallback.attachmentUrls),
      );
      const currAttachments = normalizeStringList(current.attachmentUrls);
      if (currAttachments.some((url) => !prevAttachments.has(url))) {
        hardChanges.push('顾客随单上传了新附件');
      }

      pushTextCandidate(
        'additionalNotes',
        '顾客额外备注',
        '顾客额外备注有变化',
        previousOrderFallback.additionalNotes,
        current.additionalNotes,
      );
      pushTextCandidate(
        'allergyText',
        '过敏补充说明',
        '订单过敏补充说明有变化',
        previousOrderFallback.allergyText,
        current.allergyText,
      );
      pushTextCandidate(
        'stomachOther',
        '肠胃其他说明',
        '肠胃其他说明有变化',
        previousOrderFallback.stomachOther,
        current.stomachOther,
      );
    }

    const changes = [
      ...hardChanges,
      ...semanticCandidates.map((c) => c.defaultChangeText),
    ];
    return {
      hasSubstantialChange: changes.length > 0,
      changes,
      hardChanges,
      semanticCandidates,
    };
  }

  // ===== 有历史快照时的完整逐项比对 =====
  if (
    previous.lifeStage &&
    current.lifeStage &&
    previous.lifeStage !== current.lifeStage
  ) {
    hardChanges.push(`生命阶段变化（${previous.lifeStage} → ${current.lifeStage}）`);
  }
  if (
    typeof previous.neutered === 'boolean' &&
    typeof current.neutered === 'boolean' &&
    previous.neutered !== current.neutered
  ) {
    hardChanges.push(
      `绝育状态变化（${previous.neutered ? '已绝育' : '未绝育'} → ${current.neutered ? '已绝育' : '未绝育'}）`,
    );
  }
  if (
    current.latestMedicalRecordId &&
    current.latestMedicalRecordId !== previous.latestMedicalRecordId
  ) {
    const defaultText = `新增就诊记录${current.latestMedicalVisitDate ? `（${current.latestMedicalVisitDate}）` : ''}`;
    semanticCandidates.push({
      field: 'medicalRecord',
      label: '新增就诊记录',
      before: previous.latestMedicalSummary ?? null,
      after:
        current.latestMedicalSummary ||
        current.latestMedicalVisitDate ||
        current.latestMedicalRecordId,
      defaultChangeText: defaultText,
    });
  }
  if (
    current.latestCheckupRecordId &&
    current.latestCheckupRecordId !== previous.latestCheckupRecordId
  ) {
    const defaultText = `新增体检记录${current.latestCheckupDate ? `（${current.latestCheckupDate}）` : ''}`;
    semanticCandidates.push({
      field: 'checkupRecord',
      label: '新增体检记录',
      before: previous.latestCheckupSummary ?? null,
      after:
        current.latestCheckupSummary ||
        current.latestCheckupDate ||
        current.latestCheckupRecordId,
      defaultChangeText: defaultText,
    });
  }
  if (
    current.latestAllergyRecordId &&
    current.latestAllergyRecordId !== previous.latestAllergyRecordId
  ) {
    hardChanges.push('新增过敏记录');
  }
  if (
    previous.weightKg !== null &&
    previous.weightKg > 0 &&
    current.weightKg !== null &&
    Math.abs(current.weightKg - previous.weightKg) / previous.weightKg > 0.1
  ) {
    hardChanges.push(
      `体重变化超过 10%（${previous.weightKg}kg → ${current.weightKg}kg）`,
    );
  }
  if (
    previous.bcsScore !== null &&
    current.bcsScore !== null &&
    previous.bcsScore !== current.bcsScore
  ) {
    hardChanges.push(`体况评分变化（BCS ${previous.bcsScore} → ${current.bcsScore}）`);
  }
  if (
    JSON.stringify(previous.allergies) !== JSON.stringify(current.allergies)
  ) {
    hardChanges.push('过敏/忌口清单有变化');
  }
  if (
    JSON.stringify(previous.medicalConditions) !==
    JSON.stringify(current.medicalConditions)
  ) {
    hardChanges.push('订单健康状况声明有变化');
  }
  if (
    previous.stomachConditions !== undefined &&
    JSON.stringify(normalizeStringList(previous.stomachConditions)) !==
      JSON.stringify(normalizeStringList(current.stomachConditions))
  ) {
    hardChanges.push('肠胃情况有变化');
  }
  if (
    previous.targetGoal !== current.targetGoal ||
    previous.needsHealthManagement !== current.needsHealthManagement
  ) {
    hardChanges.push('定制目标或健康管理要求有变化');
  }
  if (previous.attachmentUrls !== undefined) {
    const prevUrls = new Set(normalizeStringList(previous.attachmentUrls));
    const currUrls = normalizeStringList(current.attachmentUrls);
    if (currUrls.some((url) => !prevUrls.has(url))) {
      hardChanges.push('顾客随单上传了新附件');
    }
  }

  if (previous.additionalNotes !== undefined) {
    pushTextCandidate(
      'additionalNotes',
      '顾客额外备注',
      '顾客额外备注有变化',
      previous.additionalNotes,
      current.additionalNotes,
    );
  }
  if (previous.allergyText !== undefined) {
    pushTextCandidate(
      'allergyText',
      '过敏补充说明',
      '订单过敏补充说明有变化',
      previous.allergyText,
      current.allergyText,
    );
  }
  if (previous.stomachOther !== undefined) {
    pushTextCandidate(
      'stomachOther',
      '肠胃其他说明',
      '肠胃其他说明有变化',
      previous.stomachOther,
      current.stomachOther,
    );
  }

  const changes = [
    ...hardChanges,
    ...semanticCandidates.map((c) => c.defaultChangeText),
  ];
  return {
    hasSubstantialChange: changes.length > 0,
    changes,
    hardChanges,
    semanticCandidates,
  };
}

/** 给模型看的一句摘要：这单是谁、读到了多少、缺什么。 */
export function summarizeDesignContext(context: AgentDesignContext): string {
  const parts: string[] = [];
  if (context.mode === 'ORDER') {
    const orderNo = context.order?.orderNo ?? '订单缺失';
    const dogName = context.dog?.name ?? '狗狗缺失';
    parts.push(`订单定制 ${orderNo}，狗狗 ${dogName}`);
  } else {
    parts.push('产品线设计（不绑定订单/狗狗）');
    if (context.catalogTaxonomy?.length) {
      parts.push(
        `定位分类：${context.catalogTaxonomy.map((t) => `${t.kindName}=${t.nodePath}`).join('、')}`,
      );
    }
  }

  if (context.unavailableReason) {
    parts.push(`背景读取失败：${context.unavailableReason}`);
  }

  const counts = context.counts;
  parts.push(
    `就诊 ${counts.medicalRecords} 条、体检 ${counts.checkupRecords} 条、过敏 ${counts.allergyRecords + counts.allergyReports} 条、体重 ${counts.weightRecords} 条、附件 ${counts.attachments} 张（图片 ${counts.images} 张）`,
  );

  if (context.lastConfirmedOrderPlan) {
    const hist = context.lastConfirmedOrderPlan;
    const changeNote = hist.hasSubstantialChange
      ? `最新档案有变化：${hist.changes.join('、')}`
      : hist.reviewNote
        ? `最新档案与上次确认时相比无实质变化（${hist.reviewNote}，可直接沿用或微调）`
        : '最新档案与上次确认时相比无实质变化（可直接沿用或微调）';
    parts.push(
      `老客历史已确认方案：《${hist.recipeName}》（订单 ${hist.sourceOrderNo}，${changeNote}）`,
    );
  }

  if (context.missing.length > 0) {
    parts.push(`缺：${context.missing.join('、')}`);
  }

  return `${parts.join('；')}。`;
}
