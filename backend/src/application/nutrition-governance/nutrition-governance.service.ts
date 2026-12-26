import {
  BadRequestException,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import {
  IngredientType,
  NutritionSourceRecord,
  Prisma,
} from '@prisma/client';
import { createReadStream } from 'fs';
import { access, readFile } from 'fs/promises';
import { homedir } from 'os';
import { join, resolve } from 'path';
import { createInterface } from 'readline';
import type { NutritionProfileV2 } from '../../domain/ingredient/types';
import type { NutritionSourceInput } from '../../domain/nutrition-governance/nutrition-governance.types';
import {
  attachUsdaFdcProfileMetadata,
  buildNutritionSourceKey,
  buildUsdaFdcSourceVersion,
  mapUsdaNutrientsToNutritionProfile,
} from '../../domain/nutrition-governance/nutrition-governance.utils';
import { PrismaService } from '../../infrastructure/prisma.service';
import { DeepSeekNutritionCandidateReviewProvider } from './nutrition-candidate-review.provider';
import { AgentProviderConfigService } from './agent-provider-config.service';
import {
  mapCfctRowToSourceInput,
  validateReviewedCfctRows,
  type ReviewedCfctRow,
} from '../../../prisma/import-cfct-private-source';

const CFCT_FULL_REPORT_DIR = 'reports/cfct-full';
const CFCT_FULL_SUMMARY_FILE = 'cfct-v6-full-review-summary.json';
const CFCT_LOCAL_LIBRARY_FILES = {
  full: 'cfct-v6-full-structured.json',
  'auto-ready': 'cfct-v6-full-auto-ready.json',
  'needs-review': 'cfct-v6-full-needs-review.json',
} as const;
const USDA_FDC_API_BASE_URL = 'https://api.nal.usda.gov/fdc/v1';

export type CfctLocalStructuredLibraryQueue =
  keyof typeof CFCT_LOCAL_LIBRARY_FILES;

export interface ImportUsdaSourceRecordOptions {
  ingredientId?: string;
}

export interface GetLocalCfctStructuredLibraryInput {
  queue?: CfctLocalStructuredLibraryQueue;
}

export interface CfctLocalStructuredLibrary {
  queue: CfctLocalStructuredLibraryQueue;
  generatedAt: string | null;
  sourceFile: string;
  summaryFile: string;
  rowCount: number;
  summary: Record<string, unknown>;
  rows: ReviewedCfctRow[];
}

export interface ImportReviewedCfctSourceRowsInput {
  rows?: ReviewedCfctRow[];
}

interface UsdaFoodData {
  fdcId?: number | string;
  description?: string;
  dataType?: string;
  publicationDate?: string;
  foodCategoryId?: string;
  foodCategory?: {
    description?: string;
  };
  foodNutrients?: Array<{
    nutrient?: {
      id?: number;
      name?: string;
      unitName?: string;
    };
    amount?: number;
  }>;
}

interface LocalUsdaFoodDataResult {
  dataDir: string;
  food: UsdaFoodData;
}

@Injectable()
export class NutritionGovernanceService {
  constructor(
    private readonly prisma: PrismaService,
    @Optional()
    private readonly agentProviderConfigService?: AgentProviderConfigService,
  ) {}

  async upsertSourceRecord(input: NutritionSourceInput) {
    const sourceKey = buildNutritionSourceKey(
      input.sourceType,
      input.externalId,
    );
    const sourceDetail = toNullableJsonInput(input.sourceDetail);
    const rawData = toJsonInput(input.rawData);
    const normalizedNutrition = toNullableJsonInput(input.normalizedNutrition);
    const createData = {
      sourceType: input.sourceType,
      sourceKey,
      sourceTitle: input.sourceTitle,
      sourceDetail,
      foodName: input.foodName,
      foodNameEn: input.foodNameEn ?? null,
      dataType: input.dataType ?? null,
      category: input.category ?? null,
      rawData,
      normalizedNutrition,
      status: 'ACTIVE',
    } satisfies Prisma.NutritionSourceRecordUncheckedCreateInput;
    const updateData = {
      sourceTitle: input.sourceTitle,
      sourceDetail,
      foodName: input.foodName,
      foodNameEn: input.foodNameEn ?? null,
      dataType: input.dataType ?? null,
      category: input.category ?? null,
      rawData,
      normalizedNutrition,
    } satisfies Prisma.NutritionSourceRecordUncheckedUpdateInput;

    return this.prisma.nutritionSourceRecord.upsert({
      where: {
        sourceType_sourceKey: {
          sourceType: input.sourceType,
          sourceKey,
        },
      },
      create: createData,
      update: updateData,
    });
  }

  async importUsdaSourceRecord(
    fdcId: string,
    options: ImportUsdaSourceRecordOptions = {},
  ) {
    const requestedFdcId = fdcId.trim();
    if (!requestedFdcId) {
      throw new BadRequestException('USDA FDC ID不能为空');
    }

    if (options.ingredientId) {
      const linkedIngredient = await this.prisma.ingredient.findUnique({
        where: { id: options.ingredientId },
        select: { id: true, name: true, type: true },
      });

      if (!linkedIngredient || linkedIngredient.type !== IngredientType.FOOD) {
        throw new NotFoundException('食材原料不存在');
      }
    }

    const existingSourceRecord =
      await this.prisma.nutritionSourceRecord.findUnique({
        where: {
          sourceType_sourceKey: {
            sourceType: 'USDA',
            sourceKey: buildNutritionSourceKey('USDA', requestedFdcId),
          },
        },
      });

    if (existingSourceRecord) {
      return existingSourceRecord;
    }

    let food: UsdaFoodData;
    const localData = await findLocalUsdaFoodDataByFdcId(requestedFdcId);
    if (localData) {
      food = localData.food;
    } else {
      const apiKey = process.env.USDA_API_KEY;

      if (!apiKey) {
        throw new BadRequestException(
          'USDA API密钥未配置，且本地 USDA 数据中未找到该 FDC ID',
        );
      }

      try {
        const response = await fetch(
          `${USDA_FDC_API_BASE_URL}/food/${encodeURIComponent(requestedFdcId)}?api_key=${apiKey}`,
          {
            headers: {
              Accept: 'application/json',
            },
          },
        );

        if (!response.ok) {
          throw new BadRequestException('USDA API请求失败');
        }

        food = (await response.json()) as UsdaFoodData;
      } catch (error) {
        if (error instanceof BadRequestException) {
          throw error;
        }
        throw new BadRequestException('USDA API请求失败');
      }
    }

    const externalId = String(food.fdcId ?? requestedFdcId);
    const description = food.description ?? '';
    const profile = mapUsdaNutrientsToNutritionProfile(
      food.foodNutrients || [],
    );
    attachUsdaFdcProfileMetadata(profile, {
      externalId,
      sourceVersion: buildUsdaFdcSourceVersion(food.publicationDate),
      sourceTitle: 'USDA FoodData Central',
      confidenceLevel: 'MEDIUM',
    });
    if (!hasMappedNutritionValues(profile)) {
      throw new BadRequestException('USDA 营养数据为空');
    }

    return this.upsertSourceRecord({
      sourceType: 'USDA',
      externalId,
      sourceTitle: 'USDA FoodData Central',
      foodName: description,
      foodNameEn: description,
      dataType: food.dataType ?? null,
      category: food.foodCategory?.description ?? null,
      sourceDetail: {
        fdcId: externalId,
        provider: 'USDA FoodData Central',
        sourceProvider: 'USDA FoodData Central',
        publicationDate: food.publicationDate ?? null,
        importMode: localData ? 'local-usda-csv' : 'usda-api',
      },
      rawData: food as unknown as Record<string, unknown>,
      normalizedNutrition: profile,
    });
  }

  async getLocalCfctStructuredLibrary(
    input: GetLocalCfctStructuredLibraryInput = {},
  ): Promise<CfctLocalStructuredLibrary> {
    const queue = input.queue ?? 'auto-ready';
    const sourceFile = CFCT_LOCAL_LIBRARY_FILES[queue];
    if (!sourceFile) {
      throw new BadRequestException('未知的 CFCT 本地中间库队列');
    }

    const reportDir = resolve(
      process.env.CFCT_FULL_REPORT_DIR ??
        join(process.cwd(), CFCT_FULL_REPORT_DIR),
    );
    const [sourcePayload, summary] = await Promise.all([
      this.readLocalCfctJsonFile(join(reportDir, sourceFile)),
      this.readLocalCfctJsonFile(join(reportDir, CFCT_FULL_SUMMARY_FILE)),
    ]);
    const rows = Array.isArray(sourcePayload.rows)
      ? (sourcePayload.rows as ReviewedCfctRow[])
      : [];

    return {
      queue,
      generatedAt: toNullableString(
        sourcePayload.generatedAt ?? summary.generatedAt,
      ),
      sourceFile,
      summaryFile: CFCT_FULL_SUMMARY_FILE,
      rowCount: rows.length,
      summary,
      rows,
    };
  }

  async importReviewedCfctSourceRows(input: ImportReviewedCfctSourceRowsInput) {
    const rows = input.rows ?? [];
    try {
      validateReviewedCfctRows(rows);
    } catch (error) {
      throw new BadRequestException(
        error instanceof Error ? error.message : 'CFCT 审核行格式无效',
      );
    }

    const records: NutritionSourceRecord[] = [];
    for (const row of rows) {
      records.push(await this.upsertSourceRecord(mapCfctRowToSourceInput(row)));
    }

    return {
      importedCount: records.length,
      records,
    };
  }

  async getAgentSettings(purpose?: string) {
    return this.getAgentProviderConfigService().getSettings(purpose);
  }

  async updateAgentSettings(input: unknown, userId: string, purpose?: string) {
    return this.getAgentProviderConfigService().updateSettings(
      input as any,
      userId,
      purpose,
    );
  }

  async testAgentSettings(purpose?: string) {
    const runtime =
      await this.getAgentProviderConfigService().getEnabledDeepSeekRuntimeConfig(
        {
          purpose,
        },
      );
    const provider = new DeepSeekNutritionCandidateReviewProvider(runtime);
    const review = await provider.reviewFoodCandidate({
      ingredient: { id: 'test', name: '鸡胸肉', type: 'FOOD' },
      sourceRecord: {
        id: 'test-source',
        sourceType: 'USDA',
        sourceKey: 'TEST',
        foodName: 'Chicken breast, raw',
      },
      normalizedNutrition: {
        macros: { energyKcal: 120, crudeProtein: 20, crudeFat: 5 },
        meta: { rawBasisType: 'PER_100_G' },
      },
    });

    return {
      ok: true,
      provider: review.provider,
      model: review.model,
      recommendedAction: review.recommendedAction,
    };
  }

  private async readLocalCfctJsonFile(
    path: string,
  ): Promise<Record<string, unknown>> {
    try {
      return JSON.parse(await readFile(path, 'utf8')) as Record<
        string,
        unknown
      >;
    } catch (error) {
      if (isFileNotFoundError(error)) {
        throw new BadRequestException(
          'CFCT 全量中间库尚未生成，请先运行 npm run structure:cfct-full',
        );
      }
      if (error instanceof SyntaxError) {
        throw new BadRequestException('CFCT 全量中间库 JSON 格式无效');
      }
      throw error;
    }
  }

  private getAgentProviderConfigService(): AgentProviderConfigService {
    if (!this.agentProviderConfigService) {
      throw new BadRequestException('Agent 设置服务未注册');
    }

    return this.agentProviderConfigService;
  }
}

function toJsonInput(value: unknown): Prisma.InputJsonValue {
  return value as Prisma.InputJsonValue;
}

function toNullableJsonInput(
  value: unknown,
): Prisma.InputJsonValue | Prisma.NullableJsonNullValueInput {
  if (value === null || value === undefined) {
    return Prisma.DbNull;
  }

  return toJsonInput(value);
}

function hasMappedNutritionValues(profile: NutritionProfileV2): boolean {
  const groupedTabs = [
    profile.macros,
    profile.minerals,
    profile.vitamins,
    profile.fattyAcids,
    profile.aminoAcids,
  ];

  return groupedTabs.some((tab) =>
    Object.values(tab).some((value) => typeof value === 'number'),
  );
}

async function findLocalUsdaFoodDataByFdcId(
  fdcId: string,
): Promise<LocalUsdaFoodDataResult | null> {
  const dataDir = await resolveLocalUsdaDataDir();
  if (!dataDir) {
    return null;
  }

  const foodPath = join(dataDir, 'food.csv');
  const nutrientPath = join(dataDir, 'nutrient.csv');
  const foodNutrientPath = join(dataDir, 'food_nutrient.csv');
  const matchedFoodRows: Array<Record<string, string>> = [];

  await forEachCsvRecord(foodPath, (record) => {
    if (record.fdc_id === fdcId) {
      matchedFoodRows.push(record);
    }
  });

  const foodRow = matchedFoodRows[0];
  if (!foodRow) {
    return null;
  }

  const nutrientMeta = new Map<
    string,
    { id: number; name?: string; unitName?: string }
  >();
  await forEachCsvRecord(nutrientPath, (record) => {
    const id = parseInteger(record.id);
    if (id === null) return;
    nutrientMeta.set(record.id, {
      id,
      name: record.name || undefined,
      unitName: record.unit_name || undefined,
    });
  });

  const foodNutrients: NonNullable<UsdaFoodData['foodNutrients']> = [];
  await forEachCsvRecord(foodNutrientPath, (record) => {
    if (record.fdc_id !== fdcId) return;

    const amount = parseFiniteNumber(record.amount);
    if (amount === null) return;

    const nutrientId = parseInteger(record.nutrient_id);
    if (nutrientId === null) return;

    const meta = nutrientMeta.get(record.nutrient_id);
    foodNutrients.push({
      nutrient: {
        id: nutrientId,
        name: meta?.name,
        unitName: meta?.unitName,
      },
      amount,
    });
  });

  return {
    dataDir,
    food: {
      fdcId,
      description: foodRow.description,
      dataType: foodRow.data_type,
      publicationDate: foodRow.publication_date,
      foodCategoryId: foodRow.food_category_id,
      foodNutrients,
    },
  };
}

async function resolveLocalUsdaDataDir(): Promise<string | null> {
  for (const dir of getLocalUsdaDataDirCandidates()) {
    if (await hasLocalUsdaCsvFiles(dir)) {
      return dir;
    }
  }

  return null;
}

function getLocalUsdaDataDirCandidates(): string[] {
  const configured = [
    process.env.USDA_LOCAL_DATA_DIR,
    process.env.USDA_FDC_LOCAL_DATA_DIR,
  ].filter((value): value is string => Boolean(value?.trim()));

  if (configured.length > 0) {
    return dedupeStrings(configured.map((value) => resolve(value)));
  }

  const home = homedir();
  return dedupeStrings([
    resolve(process.cwd(), 'data/downloads/usda'),
    resolve(process.cwd(), '../data/downloads/usda'),
    resolve(process.cwd(), '../../data/downloads/usda'),
    join(home, 'Documents/petrecipedesigner/data/downloads/usda'),
    join(home, 'Documents/SevenKitchen/data/downloads/usda'),
  ]);
}

async function hasLocalUsdaCsvFiles(dir: string): Promise<boolean> {
  try {
    await Promise.all(
      ['food.csv', 'nutrient.csv', 'food_nutrient.csv'].map((fileName) =>
        access(join(dir, fileName)),
      ),
    );
    return true;
  } catch {
    return false;
  }
}

async function forEachCsvRecord(
  path: string,
  callback: (record: Record<string, string>) => void,
): Promise<void> {
  const stream = createReadStream(path, { encoding: 'utf8' });
  const reader = createInterface({ input: stream, crlfDelay: Infinity });
  let headers: string[] | null = null;

  for await (const line of reader) {
    if (!line.trim()) continue;

    const columns = parseCsvLine(line);
    if (!headers) {
      headers = columns.map((column) => column.replace(/^\uFEFF/, ''));
      continue;
    }

    const record: Record<string, string> = {};
    headers.forEach((header, index) => {
      record[header] = columns[index] ?? '';
    });
    callback(record);
  }
}

function parseCsvLine(line: string): string[] {
  const result: string[] = [];
  let current = '';
  let inQuotes = false;

  for (let index = 0; index < line.length; index += 1) {
    const char = line[index];
    const next = line[index + 1];

    if (char === '"') {
      if (inQuotes && next === '"') {
        current += '"';
        index += 1;
      } else {
        inQuotes = !inQuotes;
      }
      continue;
    }

    if (char === ',' && !inQuotes) {
      result.push(current);
      current = '';
      continue;
    }

    current += char;
  }

  result.push(current);
  return result;
}

function parseInteger(value?: string): number | null {
  const parsed = Number.parseInt(value ?? '', 10);
  return Number.isFinite(parsed) ? parsed : null;
}

function parseFiniteNumber(value?: string): number | null {
  const parsed = Number.parseFloat(value ?? '');
  return Number.isFinite(parsed) ? parsed : null;
}

function dedupeStrings(values: string[]): string[] {
  return Array.from(new Set(values.filter(Boolean)));
}

function toNullableString(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value : null;
}

function isFileNotFoundError(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    (error as { code?: unknown }).code === 'ENOENT'
  );
}
