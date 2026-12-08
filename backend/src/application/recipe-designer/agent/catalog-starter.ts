/**
 * 通用食谱（CATALOG）起手提案与设计期微调目标工具。
 *
 * - `propose_catalog_starter`：
 *   - `ROUTINE`（常规通用）：只提 11 大类差异化食材组合（拒绝夹带伪造营养约束）；
 *   - `SPECIAL`（特殊健康需求）：合并提交「比 FEDIAF 更严的特殊营养约束 + 差异化食材」。
 * - `record_working_targets`：
 *   - 记录设计期口头微调目标至 `session.workingTargets`（不写入正式 `plan`、不暂停运行、不进 C 端报告）。
 */
import type { DeepSeekToolDefinition } from '../deepseek-tools-chat';
import { AgentToolError } from './agent-types';
import {
  PROPOSE_PLAN_TOOL,
  assertNoGenericNrcOverride,
  normalizePlan,
  type AgentNutritionPlan,
  type AgentPlanConstraint,
  type AgentSelection,
  type AgentSelectionItem,
} from './propose-plan';

export type CatalogStarterMode = 'ROUTINE' | 'SPECIAL';

export interface CatalogStarterProposalItem extends AgentSelectionItem {
  category11: string;
  usedCount?: number;
  draftUsedCount?: number;
  missingPurchasePrice?: boolean;
  defaultPrepState?: string | null;
}

export interface CatalogStarterProposal extends AgentSelection {
  catalogMode: CatalogStarterMode;
  taxonomySummary?: string[];
  diversityNote?: string;
  overusedAvoided?: Array<{
    name: string;
    category: string;
    usedCount: number;
  }>;
  items: CatalogStarterProposalItem[];
}

const CANONICAL_NUTRIENT_KEYS: Record<string, string> = {
  fat: 'fat',
  crudefat: 'fat',
  crude_fat: 'fat',
  protein: 'protein',
  crudeprotein: 'protein',
  crude_protein: 'protein',
  capratio: 'caPRatio',
  calciumphosphorusratio: 'caPRatio',
  ca_p_ratio: 'caPRatio',
  linoleicacid: 'linoleicAcid',
  linoleic_acid: 'linoleicAcid',
  epadha: 'epaDha',
  epa_dha: 'epaDha',
  omega3: 'epaDha',
  omega_3: 'epaDha',
};

function canonicalNutrientKey(key: string): string {
  const cleaned = String(key ?? '').trim().toLowerCase();
  return CANONICAL_NUTRIENT_KEYS[cleaned] ?? cleaned;
}

function isRecord(value: unknown): value is Record<string, any> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function readText(value: unknown, field: string, maxLength: number): string {
  const text = typeof value === 'string' ? value.trim() : '';
  if (!text) {
    throw new AgentToolError('INVALID_ARGUMENT', `${field} 不能为空`);
  }
  return text.length > maxLength ? text.slice(0, maxLength) : text;
}

function readOptionalText(
  value: unknown,
  maxLength: number,
): string | undefined {
  if (typeof value !== 'string') return undefined;
  const text = value.trim();
  return text ? text.slice(0, maxLength) : undefined;
}

function readNullableNumber(value: unknown, field: string): number | null {
  if (value === null || value === undefined || value === '') return null;
  const num = Number(value);
  if (!Number.isFinite(num)) {
    throw new AgentToolError('INVALID_ARGUMENT', `${field} 必须是数字或 null`);
  }
  return num;
}

const PLAN_SCHEMA_PROPS = (
  PROPOSE_PLAN_TOOL.function.parameters as {
    properties: Record<string, unknown>;
  }
).properties;

export const PROPOSE_CATALOG_STARTER_TOOL: DeepSeekToolDefinition = {
  type: 'function',
  function: {
    name: 'propose_catalog_starter',
    description:
      '仅产品线通用食谱（CATALOG）在起手提案阶段调用。' +
      'ROUTINE（常规通用）：只提交 11 大类差异化食材组合（严禁附带营养约束）；' +
      'SPECIAL（特殊健康需求）：一次性合并提交「比 FEDIAF 更严的特殊营养约束 + 差异化食材」。' +
      '提交后运行暂停，等营养师一次确认后自动开配。',
    parameters: {
      type: 'object',
      properties: {
        catalogMode: {
          type: 'string',
          enum: ['ROUTINE', 'SPECIAL'],
          description: 'ROUTINE=常规通用（跳营养方案）；SPECIAL=特殊健康需求（约束+食材一次合并确认）',
        },
        summary: { type: 'string', description: '本次产品线起手定位与搭配思路摘要' },
        taxonomySummary: {
          type: 'array',
          items: { type: 'string' },
          description: '需求分类定位标签摘要，如 ["主蛋白：鱼类/鳕鱼", "场景：日常主食"]',
        },
        diversityNote: {
          type: 'string',
          description: '差异化避坑说明：说明避开了哪些高频惯性食材及选材亮点',
        },
        overusedAvoided: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              name: { type: 'string' },
              category: { type: 'string' },
              usedCount: { type: 'number' },
            },
            required: ['name', 'category', 'usedCount'],
            additionalProperties: false,
          },
        },
        items: {
          type: 'array',
          minItems: 1,
          description: '差异化 11 大类普通食材组合（不含补剂、不含克数；必须来自原料库有效 FOOD 且具备 VERIFIED 营养档案）',
          items: {
            type: 'object',
            properties: {
              name: { type: 'string' },
              category11: { type: 'string', description: '所属 11 大类名称' },
              reason: { type: 'string', description: '选材理由或低频/营养互补标签' },
              ingredientId: { type: 'string' },
              nutritionFoodId: { type: 'string' },
            },
            required: ['name', 'category11', 'reason'],
            additionalProperties: false,
          },
        },
        plan: {
          type: 'object',
          description: '仅 catalogMode=SPECIAL 时必填：只列比 FEDIAF 更严的特殊数值/非数值约束',
          properties: {
            summary: PLAN_SCHEMA_PROPS.summary,
            rationale: PLAN_SCHEMA_PROPS.rationale,
            constraints: PLAN_SCHEMA_PROPS.constraints,
            nonNutrient: PLAN_SCHEMA_PROPS.nonNutrient,
            notes: PLAN_SCHEMA_PROPS.notes,
          },
          required: ['summary'],
          additionalProperties: false,
        },
        notes: { type: 'string' },
      },
      required: ['catalogMode', 'summary', 'items'],
      additionalProperties: false,
    },
  },
};

export const RECORD_WORKING_TARGETS_TOOL: DeepSeekToolDefinition = {
  type: 'function',
  function: {
    name: 'record_working_targets',
    description:
      '仅产品线通用食谱（CATALOG）在 DESIGN 阶段使用。' +
      '当营养师口头提出轻量设计期调整目标（如“脂肪降到 20% DM 以内”“蛋白控制到 30% DM 左右”）时调用，' +
      '将其记入内部 workingTargets 供实时评估与配比校验；不中断运行、不写入正式营养方案、不进 C 端营养报告。' +
      '如当前草稿已有已确认正式特殊方案且新目标会突破其硬约束，必须改用 revise_plan。',
    parameters: {
      type: 'object',
      properties: {
        targets: {
          type: 'array',
          minItems: 1,
          items: {
            type: 'object',
            properties: {
              key: { type: 'string', description: '如 fat / protein / sodium' },
              label: { type: 'string', description: '中文名称，如 粗脂肪' },
              min: { type: ['number', 'null'] },
              max: { type: ['number', 'null'] },
              unit: {
                type: 'string',
                enum: ['PERCENT_DM', 'PER_1000_KCAL', 'PER_MJ', 'G_PER_DAY', 'OTHER'],
              },
              nutrientUnit: { type: 'string' },
              basis: { type: 'string', description: '说明营养师本次调整意图' },
            },
            required: ['key', 'label', 'unit'],
            additionalProperties: false,
          },
        },
        replaceExisting: {
          type: 'boolean',
          description: '是否清空之前的设计期目标再写入，默认 false（按营养素合并更新）',
        },
      },
      required: ['targets'],
      additionalProperties: false,
    },
  },
};

export function normalizeCatalogStarterInput(raw: unknown): {
  selection: CatalogStarterProposal;
  plan: AgentNutritionPlan | null;
} {
  const input = isRecord(raw) ? raw : {};
  const modeRaw = String(input.catalogMode ?? '').trim().toUpperCase();
  if (modeRaw !== 'ROUTINE' && modeRaw !== 'SPECIAL') {
    throw new AgentToolError(
      'INVALID_ARGUMENT',
      'catalogMode 必须是 ROUTINE 或 SPECIAL',
    );
  }
  const catalogMode: CatalogStarterMode = modeRaw;
  const summary = readText(input.summary, 'summary', 2000);
  const rawItems = Array.isArray(input.items) ? input.items : [];
  if (rawItems.length === 0) {
    throw new AgentToolError(
      'INVALID_ARGUMENT',
      'items 不能为空，至少需要推荐 1 项主食材',
    );
  }

  const items: CatalogStarterProposalItem[] = rawItems.map((entry, idx) => {
    const row = isRecord(entry) ? entry : {};
    const name = readText(row.name, `items[${idx}].name`, 120);
    const category11 = readText(
      row.category11,
      `items[${idx}].category11`,
      60,
    );
    const reason = readText(row.reason, `items[${idx}].reason`, 600);
    const ingredientId = readOptionalText(row.ingredientId, 80);
    const nutritionFoodId = readOptionalText(row.nutritionFoodId, 80);
    return {
      kind: 'FOOD',
      name,
      category11,
      reason,
      ...(ingredientId ? { ingredientId } : {}),
      ...(nutritionFoodId ? { nutritionFoodId } : {}),
      dataStatus: 'AVAILABLE',
    };
  });

  const taxonomySummary = Array.isArray(input.taxonomySummary)
    ? input.taxonomySummary
        .filter((s): s is string => typeof s === 'string')
        .map((s) => s.trim())
        .filter(Boolean)
        .slice(0, 10)
    : undefined;
  const diversityNote = readOptionalText(input.diversityNote, 1000);
  const overusedAvoided = Array.isArray(input.overusedAvoided)
    ? input.overusedAvoided
        .filter(isRecord)
        .map((row) => ({
          name: String(row.name ?? '').trim(),
          category: String(row.category ?? '').trim(),
          usedCount: Number(row.usedCount ?? 0),
        }))
        .filter((row) => row.name && Number.isFinite(row.usedCount))
        .slice(0, 15)
    : undefined;
  const notes = readOptionalText(input.notes, 2000);

  let plan: AgentNutritionPlan | null = null;
  if (catalogMode === 'ROUTINE') {
    const rawPlan = isRecord(input.plan) ? input.plan : null;
    const planConstraints = Array.isArray(rawPlan?.constraints)
      ? rawPlan!.constraints
      : [];
    const planNonNutrient = Array.isArray(rawPlan?.nonNutrient)
      ? rawPlan!.nonNutrient
      : [];
    const topConstraints = Array.isArray(input.constraints)
      ? input.constraints
      : [];
    const topNonNutrient = Array.isArray(input.nonNutrient)
      ? input.nonNutrient
      : [];
    if (
      planConstraints.length > 0 ||
      planNonNutrient.length > 0 ||
      topConstraints.length > 0 ||
      topNonNutrient.length > 0
    ) {
      throw new AgentToolError(
        'INVALID_ARGUMENT',
        '常规通用食谱（ROUTINE）默认遵循 FEDIAF 通用标准，禁止提交营养约束；如需临床/功能性加严约束，请使用 SPECIAL 模式。',
      );
    }
  } else {
    if (!isRecord(input.plan)) {
      throw new AgentToolError(
        'INVALID_ARGUMENT',
        'SPECIAL 模式必须提供 plan（特殊营养约束方案）',
      );
    }
    plan = normalizePlan(input.plan);
    assertNoGenericNrcOverride(plan);
    if (plan.constraints.length === 0 && plan.nonNutrient.length === 0) {
      throw new AgentToolError(
        'INVALID_ARGUMENT',
        'SPECIAL 模式至少需要 1 条比 FEDIAF 更严的数值或非数值约束；若无需特殊约束，请改用 ROUTINE 模式。',
      );
    }
  }

  return {
    selection: {
      catalogMode,
      summary,
      ...(taxonomySummary?.length ? { taxonomySummary } : {}),
      ...(diversityNote ? { diversityNote } : {}),
      ...(overusedAvoided?.length ? { overusedAvoided } : {}),
      items,
      ...(notes ? { notes } : {}),
    },
    plan,
  };
}

function checkWorkingTargetConflict(
  working: AgentPlanConstraint,
  formal: AgentPlanConstraint,
): boolean {
  if (formal.hard === false) return false;
  const formalUnit = formal.unit.trim().toUpperCase();
  const workingUnit = working.unit.trim().toUpperCase();
  const formalNutrientUnit = (formal.nutrientUnit ?? '').trim().toLowerCase();
  const workingNutrientUnit = (working.nutrientUnit ?? '').trim().toLowerCase();
  if (formalUnit !== workingUnit || formalNutrientUnit !== workingNutrientUnit) {
    return true;
  }
  if (
    formal.max !== null &&
    (working.max === null || working.max > formal.max)
  ) {
    return true;
  }
  if (
    formal.min !== null &&
    (working.min === null || working.min < formal.min)
  ) {
    return true;
  }
  if (
    formal.max !== null &&
    working.min !== null &&
    working.min > formal.max
  ) {
    return true;
  }
  if (
    formal.min !== null &&
    working.max !== null &&
    working.max < formal.min
  ) {
    return true;
  }
  return false;
}

export function normalizeWorkingTargetsInput(
  raw: unknown,
  options?: {
    confirmedFormalPlan?: AgentNutritionPlan | null;
    existingWorkingTargets?: AgentPlanConstraint[] | null;
  },
): AgentPlanConstraint[] {
  const input = isRecord(raw) ? raw : {};
  const rawTargets = Array.isArray(input.targets) ? input.targets : [];
  if (rawTargets.length === 0) {
    throw new AgentToolError('INVALID_ARGUMENT', 'targets 不能为空');
  }

  const normalizedIncoming: AgentPlanConstraint[] = rawTargets.map(
    (entry, index) => {
      const row = isRecord(entry) ? entry : {};
      const key = readText(row.key, `targets[${index}].key`, 80);
      const label = readText(row.label, `targets[${index}].label`, 120);
      const unit = readText(row.unit, `targets[${index}].unit`, 40).toUpperCase();
      if (
        !['PERCENT_DM', 'PER_1000_KCAL', 'PER_MJ', 'G_PER_DAY', 'OTHER'].includes(
          unit,
        )
      ) {
        throw new AgentToolError(
          'INVALID_ARGUMENT',
          `targets[${index}].unit 不支持 ${unit}`,
        );
      }
      const min = readNullableNumber(row.min, `targets[${index}].min`);
      const max = readNullableNumber(row.max, `targets[${index}].max`);
      if (min === null && max === null) {
        throw new AgentToolError(
          'INVALID_ARGUMENT',
          `targets[${index}] 至少需要设置 min 或 max 之一`,
        );
      }
      if (min !== null && max !== null && min > max) {
        throw new AgentToolError(
          'INVALID_ARGUMENT',
          `${label} 的下限不能大于上限`,
        );
      }
      const nutrientUnit = readOptionalText(row.nutrientUnit, 20);
      const basis =
        readOptionalText(row.basis, 200) ?? '营养师本次设计期内部微调指定';
      return {
        key,
        label,
        min,
        max,
        unit,
        ...(nutrientUnit ? { nutrientUnit } : {}),
        basis,
        source: '营养师本次调整指定',
        hard: false,
      };
    },
  );

  const formalConstraints = options?.confirmedFormalPlan?.constraints ?? [];
  if (formalConstraints.length > 0) {
    for (const working of normalizedIncoming) {
      const wCanon = canonicalNutrientKey(working.key);
      const conflictingFormal = formalConstraints.find(
        (formal) =>
          canonicalNutrientKey(formal.key) === wCanon &&
          checkWorkingTargetConflict(working, formal),
      );
      if (conflictingFormal) {
        throw new AgentToolError(
          'CONFLICTS_WITH_CONFIRMED_PLAN',
          `「${working.label}」调整目标与已确认正式方案的硬约束（${conflictingFormal.label}）冲突；如需突破或改写正式方案，请改用 revise_plan 提交方案修订对比确认卡。`,
        );
      }
    }
  }

  const replaceExisting = input.replaceExisting === true;
  const merged = new Map<string, AgentPlanConstraint>();
  if (!replaceExisting && Array.isArray(options?.existingWorkingTargets)) {
    for (const existing of options!.existingWorkingTargets) {
      if (!existing || typeof existing.key !== 'string') continue;
      merged.set(canonicalNutrientKey(existing.key), existing);
    }
  }
  for (const incoming of normalizedIncoming) {
    merged.set(canonicalNutrientKey(incoming.key), incoming);
  }
  return Array.from(merged.values());
}

export function summarizeCatalogStarter(
  selection: CatalogStarterProposal,
  plan: AgentNutritionPlan | null,
): string {
  const modeLabel =
    selection.catalogMode === 'SPECIAL'
      ? '特殊健康需求（约束+食材联合提案）'
      : '常规通用（FEDIAF 通用标准 · 差异化食材提案）';
  const missingPriceItems = selection.items
    .filter((i) => i.missingPurchasePrice)
    .map((i) => i.name);
  const priceHint =
    missingPriceItems.length > 0
      ? `；其中 ${missingPriceItems.join('、')} 待补采购价（入仓前补充即可，不阻断开配）`
      : '';
  const constraintHint = plan
    ? `；特殊约束 ${plan.constraints.length} 条 + 非数值 ${plan.nonNutrient.length} 条`
    : '';
  return `【${modeLabel}】${selection.summary}（食材 ${selection.items.length} 项${constraintHint}${priceHint}），等待人工确认。`;
}
