import type {
  AgentDesignContext,
  AgentDesignContextAttachment,
  AgentDesignContextAttachmentKind,
  AgentDesignContextAttachmentRecordType,
  DogContextFingerprintSnapshot,
} from './design-context.types';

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

/** 为狗狗当前订单与健康记录生成紧凑快照，用于老客复用方案的实质变化对比。 */
export function buildDogContextSnapshot(
  context: Pick<
    AgentDesignContext,
    'dog' | 'order' | 'medicalRecords' | 'checkupRecords' | 'allergyRecords'
  >,
  capturedAt = new Date().toISOString(),
): DogContextFingerprintSnapshot {
  const allergySet = new Set<string>();
  for (const item of context.dog?.allergyFoods ?? []) {
    const v = String(item ?? '').trim();
    if (v) allergySet.add(v);
  }
  for (const item of context.order?.allergies ?? []) {
    const v = String(item ?? '').trim();
    if (v) allergySet.add(v);
  }
  for (const row of context.allergyRecords ?? []) {
    const v = String(row.allergen ?? '').trim();
    if (v) allergySet.add(v);
  }
  const conditionSet = new Set<string>();
  for (const item of context.order?.medicalConditions ?? []) {
    const v = String(item ?? '').trim();
    if (v) conditionSet.add(v);
  }
  const latestMedical = context.medicalRecords?.[0] ?? null;
  const latestCheckup = context.checkupRecords?.[0] ?? null;
  const latestAllergy = context.allergyRecords?.[0] ?? null;

  return {
    capturedAt,
    weightKg: context.dog?.currentWeightKg ?? null,
    bcsScore: context.dog?.bcsScore ?? null,
    allergies: [...allergySet].sort(),
    medicalConditions: [...conditionSet].sort(),
    latestMedicalRecordId: latestMedical?.id ?? null,
    latestMedicalVisitDate: latestMedical?.visitDate ?? null,
    latestCheckupRecordId: latestCheckup?.id ?? null,
    latestCheckupDate: latestCheckup?.checkupDate ?? null,
    latestAllergyRecordId: latestAllergy?.id ?? null,
    targetGoal: context.order?.targetGoal ?? null,
    needsHealthManagement: Boolean(context.order?.needsHealthManagement),
  };
}

/** 对比“上次方案确认时的狗狗上下文快照”与“当前最新档案”，返回结构化实质变化。 */
export function diffDogContextSnapshots(
  previous: DogContextFingerprintSnapshot | null,
  current: DogContextFingerprintSnapshot,
  previousConfirmedAt?: string | null,
): { hasSubstantialChange: boolean; changes: string[] } {
  const changes: string[] = [];

  if (!previous) {
    if (
      previousConfirmedAt &&
      current.latestMedicalVisitDate &&
      current.latestMedicalVisitDate > previousConfirmedAt.slice(0, 10)
    ) {
      changes.push(`新增就诊记录（${current.latestMedicalVisitDate}）`);
    }
    if (
      previousConfirmedAt &&
      current.latestCheckupDate &&
      current.latestCheckupDate > previousConfirmedAt.slice(0, 10)
    ) {
      changes.push(`新增体检记录（${current.latestCheckupDate}）`);
    }
    return { hasSubstantialChange: changes.length > 0, changes };
  }

  if (
    current.latestMedicalRecordId &&
    current.latestMedicalRecordId !== previous.latestMedicalRecordId
  ) {
    changes.push(
      `新增就诊记录${current.latestMedicalVisitDate ? `（${current.latestMedicalVisitDate}）` : ''}`,
    );
  }
  if (
    current.latestCheckupRecordId &&
    current.latestCheckupRecordId !== previous.latestCheckupRecordId
  ) {
    changes.push(
      `新增体检记录${current.latestCheckupDate ? `（${current.latestCheckupDate}）` : ''}`,
    );
  }
  if (
    current.latestAllergyRecordId &&
    current.latestAllergyRecordId !== previous.latestAllergyRecordId
  ) {
    changes.push('新增过敏记录');
  }
  if (
    previous.weightKg !== null &&
    previous.weightKg > 0 &&
    current.weightKg !== null &&
    Math.abs(current.weightKg - previous.weightKg) / previous.weightKg > 0.1
  ) {
    changes.push(
      `体重变化超过 10%（${previous.weightKg}kg → ${current.weightKg}kg）`,
    );
  }
  if (
    previous.bcsScore !== null &&
    current.bcsScore !== null &&
    previous.bcsScore !== current.bcsScore
  ) {
    changes.push(`体况评分变化（BCS ${previous.bcsScore} → ${current.bcsScore}）`);
  }
  if (
    JSON.stringify(previous.allergies) !== JSON.stringify(current.allergies)
  ) {
    changes.push('过敏/忌口清单有变化');
  }
  if (
    JSON.stringify(previous.medicalConditions) !==
    JSON.stringify(current.medicalConditions)
  ) {
    changes.push('订单健康状况声明有变化');
  }
  if (
    previous.targetGoal !== current.targetGoal ||
    previous.needsHealthManagement !== current.needsHealthManagement
  ) {
    changes.push('定制目标或健康管理要求有变化');
  }

  return { hasSubstantialChange: changes.length > 0, changes };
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
