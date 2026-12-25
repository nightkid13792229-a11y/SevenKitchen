import { BadRequestException, Injectable } from '@nestjs/common';
import {
  applyManualResolution,
  buildMergePlan,
  type SourceNutrition,
} from '../../domain/ingredient-creation/nutrition-merge';
import { NUTRITION_FIELD_CATALOG } from '../../domain/ingredient/nutrition-field-catalog';
import { PrismaService } from '../../infrastructure/prisma.service';
import type {
  MergePlan,
  NutritionEvidenceEntry,
  ProfileDraft,
} from './ingredient-creation.types';
import type { PreparationState } from '../../domain/ingredient-creation/preparation-state';

export interface StatelessMergeInput {
  primarySourceRecordId: string;
  supplementalSourceRecordIds?: string[];
  preparationState?: PreparationState;
  resolutions?: ResolveMergeConflictInput[];
  notes?: string | null;
}

export interface StatelessMergeResult {
  mergePlan: MergePlan;
  profileDraft: ProfileDraft;
}

/** 人工裁决一个冲突字段。 */
export interface ResolveMergeConflictInput {
  fieldPath: string;
  sourceRecordId: string;
}

/** 从营养库读到的来源记录（只需要适配缝合方案用到的两列）。 */
interface SourceRecordNutrition {
  id: string;
  normalizedNutrition: unknown;
}

interface FieldProvenance {
  sourceValue: number | null;
  sourceUnit: string | null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function readNonEmptyString(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

/** 来源原文值可能是数字或数字字符串；空串、`n/a` 一律算「没给」，不写 0。 */
function readNumeric(value: unknown): number | null {
  if (typeof value === 'number') {
    return Number.isFinite(value) ? value : null;
  }
  if (typeof value !== 'string') {
    return null;
  }

  const trimmed = value.trim();
  if (!trimmed) {
    return null;
  }

  const parsed = Number(trimmed);
  return Number.isFinite(parsed) ? parsed : null;
}

function readMeta(profile: unknown): Record<string, unknown> | null {
  if (!isRecord(profile) || !isRecord(profile.meta)) {
    return null;
  }
  return profile.meta;
}

/**
 * 读来源档案的字段级溯源（优先 `meta.fieldSources`，回退 `meta.sourceForms`）。
 *
 * 只搬运已存在的原文值 / 原文单位，不做任何换算；`SourceNutrition.values`
 * 里放的仍是目录单位下的 canonical 值。
 */
function readFieldProvenance(
  meta: Record<string, unknown> | null,
  fieldPath: string,
): FieldProvenance {
  const fieldSources =
    meta && isRecord(meta.fieldSources) ? meta.fieldSources : null;
  const sourceForms =
    meta && isRecord(meta.sourceForms) ? meta.sourceForms : null;
  const primary =
    fieldSources && isRecord(fieldSources[fieldPath])
      ? fieldSources[fieldPath]
      : null;
  const secondary =
    sourceForms && isRecord(sourceForms[fieldPath])
      ? sourceForms[fieldPath]
      : null;

  return {
    sourceValue: readNumeric(
      primary?.originalValue ?? secondary?.originalValue,
    ),
    sourceUnit: readNonEmptyString(
      primary?.originalUnit ?? secondary?.originalUnit,
    ),
  };
}

/** 把来源的 `normalizedNutrition` 适配成缝合模块认识的 `SourceNutrition`。 */
export function toSourceNutrition(
  sourceRecordId: string,
  normalizedNutrition: unknown,
): SourceNutrition {
  const profile = isRecord(normalizedNutrition) ? normalizedNutrition : {};
  const meta = readMeta(profile);
  const values: Record<string, number | null | undefined> = {};
  const units: Record<string, string | null | undefined> = {};
  const sourceValues: Record<string, number | null | undefined> = {};

  for (const field of NUTRITION_FIELD_CATALOG) {
    const fieldPath = field.fieldPath as string;
    const [tabKey, fieldKey] = fieldPath.split('.') as [string, string];
    const tab = isRecord(profile[tabKey]) ? profile[tabKey] : null;
    const value = tab?.[fieldKey];
    if (typeof value === 'number' && Number.isFinite(value)) {
      values[fieldPath] = value;
    }

    const provenance = readFieldProvenance(meta, fieldPath);
    if (provenance.sourceValue !== null) {
      sourceValues[fieldPath] = provenance.sourceValue;
      if (provenance.sourceUnit !== null) {
        units[fieldPath] = provenance.sourceUnit;
      }
    }
  }

  return { sourceRecordId, values, units, sourceValues };
}

/**
 * 无状态多源营养合并的应用服务（供统一营养源工具 `IngredientToolsController` 使用）。
 */
@Injectable()
export class IngredientCreationMergeService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * 无状态多源营养合并（不依赖 draftId），直接产出可传给统一提案的结构化
   * `ProfileDraft`（含逐项 `NutritionEvidenceEntry` 证据账本）。
   */
  async mergeStateless(
    input: StatelessMergeInput,
  ): Promise<StatelessMergeResult> {
    const primaryId = readNonEmptyString(input.primarySourceRecordId);
    if (!primaryId) {
      throw new BadRequestException('必须指定主营养来源 primarySourceRecordId');
    }

    const supplementalIds = (input.supplementalSourceRecordIds ?? [])
      .map((id) => readNonEmptyString(id))
      .filter((id): id is string => Boolean(id) && id !== primaryId);

    const records = await this.loadSourceRecords([
      primaryId,
      ...supplementalIds,
    ]);
    const primaryRecord = records.get(primaryId);
    if (!primaryRecord) {
      throw new BadRequestException(
        `营养来源记录 ${primaryId} 不存在，不能参与缝合`,
      );
    }

    const supplementals: SourceNutrition[] = supplementalIds.map((id) => {
      const rec = records.get(id);
      if (!rec) {
        throw new BadRequestException(`营养来源记录 ${id} 不存在，不能参与缝合`);
      }
      return toSourceNutrition(rec.id, rec.normalizedNutrition);
    });

    let plan: MergePlan = buildMergePlan({
      primary: toSourceNutrition(
        primaryRecord.id,
        primaryRecord.normalizedNutrition,
      ),
      supplementals,
    });

    for (const resolution of input.resolutions ?? []) {
      try {
        plan = applyManualResolution(plan, resolution.fieldPath, {
          sourceRecordId: resolution.sourceRecordId,
        });
      } catch (error) {
        throw new BadRequestException(
          error instanceof Error ? error.message : '冲突裁决失败',
        );
      }
    }

    const entries: NutritionEvidenceEntry[] = plan.rows.map((row) => ({
      fieldPath: row.fieldPath,
      finalValue: row.value,
      unit: row.unit,
      status: row.status === 'CONFLICT' ? 'MANUAL' : row.status,
      sourceRecordId: row.sourceRecordId,
      sourceValue: row.sourceValue ?? row.value,
      sourceUnit: row.sourceUnit ?? row.unit,
      formula: null,
      confirmedBy: null,
      confirmedAt: null,
    }));

    const profileDraft: ProfileDraft = {
      preparationState: input.preparationState ?? 'RAW',
      sourceRecordId: primaryRecord.id,
      entries,
      notes: input.notes ?? null,
    };

    return {
      mergePlan: plan,
      profileDraft,
    };
  }

  /** 读齐来源记录；不存在或没有营养数据都不进缝合（不猜、不补 0）。 */
  private async loadSourceRecords(
    ids: readonly string[],
  ): Promise<Map<string, SourceRecordNutrition>> {
    const uniqueIds = [...new Set(ids.filter((id) => id.length > 0))];
    if (uniqueIds.length === 0) {
      return new Map();
    }

    const rows = await this.prisma.nutritionSourceRecord.findMany({
      where: { id: { in: uniqueIds } },
      select: { id: true, normalizedNutrition: true },
    });

    const byId = new Map<string, SourceRecordNutrition>();
    for (const row of rows) {
      if (
        row.normalizedNutrition === null ||
        row.normalizedNutrition === undefined
      ) {
        throw new BadRequestException(
          `营养来源记录 ${row.id} 没有营养数据，不能参与缝合`,
        );
      }
      byId.set(row.id, {
        id: row.id,
        normalizedNutrition: row.normalizedNutrition,
      });
    }

    return byId;
  }
}
