import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { PrismaService } from '../../infrastructure/prisma.service';
import {
  extractCleanAllergenTerm,
  splitAllergyKeywords,
} from '../../domain/dog/allergy-keywords';
import {
  buildAllergenVocabulary,
  findIngredientAllergenHits,
  listAllergensByCommonRank,
  normalizeTerm as normalizeAllergenTerm,
  type AllergenHit,
  type AllergenVocabulary,
  type AllergenVocabularyEntry,
} from '../../domain/dog/allergen-vocabulary';

/** 一只狗的过敏档案（小程序首页筛选、健康页结论区、后台营养师面板共用） */
export interface DogAllergenProfile {
  allergens: Array<{
    /** 标准名（词表收录时）或顾客原文 */
    allergen: string;
    certainty: string;
    source: string;
    standardName: string | null;
    inVocabulary: boolean;
  }>;
  /** 原料库里会被这些过敏原命中的食材名（确诊 + 可疑/待排查） */
  avoidedIngredientNames: string[];
  /** 其中属于"确诊"的食材名 */
  confirmedIngredientNames: string[];
  hasAnyAllergen: boolean;
}

/** 同一个过敏原可能被多条记录写出来，展示时去重（保留首次出现的可信度） */
function dedupeAllergens(
  items: DogAllergenProfile['allergens'],
): DogAllergenProfile['allergens'] {
  const seen = new Set<string>();
  const result: DogAllergenProfile['allergens'] = [];
  for (const item of items) {
    const key = `${item.allergen}::${item.certainty}`;
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(item);
  }
  return result;
}

/**
 * 过敏原词表的加载与缓存（2026-10-04，过敏重构第一期）。
 *
 * 词表是**读多写极少**的数据：改一次要人工维护，读的时候每一份推荐、
 * 每一次配方生成都要用。所以这里做一层内存缓存，避免每次推荐都查两张表。
 *
 * 缓存策略：进程内缓存 + TTL。营养师在后台改完词表后，
 * 下一次 TTL 到期就会生效；需要立刻生效时调用 invalidate()。
 * 多实例部署时各实例各自缓存，最长延迟一个 TTL ——
 * 对"过敏原词表"这种分钟级都不变的配置数据，这个代价可以接受。
 */
const CACHE_TTL_MS = 5 * 60 * 1000;

@Injectable()
export class AllergenVocabularyService {
  private cached: AllergenVocabulary | null = null;
  private cachedAt = 0;
  private cacheGeneration = 0;
  private loading: Promise<AllergenVocabulary> | null = null;
  private cachedIngredientNames: Map<string, string> | null = null;
  private cachedIngredientNamesAt = 0;

  constructor(private readonly prisma: PrismaService) {}

  /** 取词表（带缓存） */
  async getVocabulary(): Promise<AllergenVocabulary> {
    const now = Date.now();
    if (this.cached && now - this.cachedAt < CACHE_TTL_MS) {
      return this.cached;
    }

    // 并发请求只查一次库；用 cacheGeneration 防止 invalidate 后在途请求写回陈旧缓存
    if (!this.loading) {
      const gen = this.cacheGeneration;
      this.loading = this.load()
        .then((vocabulary) => {
          if (gen === this.cacheGeneration) {
            this.cached = vocabulary;
            this.cachedAt = Date.now();
          }
          return vocabulary;
        })
        .finally(() => {
          if (gen === this.cacheGeneration) {
            this.loading = null;
          }
        });
    }

    return this.loading;
  }

  /** 词表更新后调用，让下一次读取重新加载 */
  invalidate(): void {
    this.cacheGeneration += 1;
    this.cached = null;
    this.cachedAt = 0;
    this.loading = null;
    this.cachedIngredientNames = null;
    this.cachedIngredientNamesAt = 0;
  }

  /**
   * 检查一组食材会碰到这只狗的哪些过敏原。
   *
   * 这是推荐、配方、后台共用的一道闸门 —— 三个地方读同一份词表、
   * 走同一段逻辑，避免"推荐挡住了、配方没挡住"这种不一致。
   */
  async matchIngredients(params: {
    dogAllergens: readonly string[];
    ingredientNames: readonly string[];
  }): Promise<AllergenHit[]> {
    if (params.dogAllergens.length === 0 || params.ingredientNames.length === 0) {
      return [];
    }
    const vocabulary = await this.getVocabulary();
    return findIngredientAllergenHits({
      dogAllergens: params.dogAllergens,
      ingredientNames: params.ingredientNames,
      vocabulary,
    });
  }

  /** 按常见度排序的词条（小程序「一点即选」用） */
  async listCommonAllergens(limit?: number): Promise<AllergenVocabularyEntry[]> {
    const vocabulary = await this.getVocabulary();
    return listAllergensByCommonRank(vocabulary, limit);
  }

  /** 管理后台/提案工作台：返回全部启用中的过敏原标签字典 */
  async listEnabledTags(): Promise<
    Array<{
      id: string;
      code: string;
      name: string;
      aliases: string[];
      category: string;
      commonRank: number;
    }>
  > {
    return this.prisma.allergenTag.findMany({
      where: { enabled: true },
      orderBy: [{ commonRank: 'asc' }, { name: 'asc' }],
      select: {
        id: true,
        code: true,
        name: true,
        aliases: true,
        category: true,
        commonRank: true,
      },
    });
  }

  /** 根据原料名匹配疑似命中的启用过敏原标签（只读提示，不阻断） */
  async suggestAllergensForName(
    name: string,
    preloadedTags?: ReadonlyArray<{
      id: string;
      code: string;
      name: string;
      aliases: string[];
      category: string;
      commonRank: number;
    }>,
  ): Promise<
    Array<{
      id: string;
      code: string;
      name: string;
      matchedTerm: string;
    }>
  > {
    const normalizedName = normalizeAllergenTerm(name);
    if (!normalizedName) return [];

    const tags = preloadedTags ?? (await this.listEnabledTags());
    const hits: Array<{
      id: string;
      code: string;
      name: string;
      matchedTerm: string;
    }> = [];

    for (const tag of tags) {
      const candidates = [tag.name, ...(tag.aliases ?? [])]
        .map((term) => term?.trim())
        .filter((term): term is string => Boolean(term));
      const matched = candidates.find((term) => {
        const normalizedTerm = normalizeAllergenTerm(term);
        return normalizedTerm.length > 0 && normalizedName.includes(normalizedTerm);
      });
      if (matched) {
        hits.push({
          id: tag.id,
          code: tag.code,
          name: tag.name,
          matchedTerm: matched,
        });
      }
    }

    return hits;
  }

  /**
   * 管理员设置某条原料的过敏原标签（差量更新）。
   * - 未传外部 tx 时：内部开启事务，并在提交后立即 invalidate() 刷新 5 分钟缓存。
   * - 传入外部 tx 时：调用方必须在事务提交后自行调用 invalidate()。
   */
  async setIngredientAllergenTags(
    ingredientId: string,
    allergenTagIds: string[],
    source: 'MANUAL' | 'AUTO' = 'MANUAL',
    tx?: Prisma.TransactionClient,
  ): Promise<
    Array<{
      id: string;
      allergenTagId: string;
      code: string;
      name: string;
      category: string;
      source: string;
    }>
  > {
    const uniqueTagIds = Array.from(
      new Set(
        (allergenTagIds ?? [])
          .map((item) => String(item ?? '').trim())
          .filter(Boolean),
      ),
    );

    const run = async (client: Prisma.TransactionClient) => {
      const ingredient = await client.ingredient.findUnique({
        where: { id: ingredientId },
        select: { id: true },
      });
      if (!ingredient) {
        throw new NotFoundException(`原料不存在: ${ingredientId}`);
      }

      if (uniqueTagIds.length > 0) {
        const foundTags = await client.allergenTag.findMany({
          where: { id: { in: uniqueTagIds }, enabled: true },
          select: { id: true },
        });
        const validSet = new Set(foundTags.map((tag) => tag.id));
        const invalidIds = uniqueTagIds.filter((id) => !validSet.has(id));
        if (invalidIds.length > 0) {
          throw new BadRequestException(
            `以下过敏原标签不存在或已停用：${invalidIds.join('、')}`,
          );
        }
      }

      const existingLinks = await client.ingredientAllergenTag.findMany({
        where: { ingredientId },
        select: { id: true, allergenTagId: true },
      });
      const existingSet = new Set(existingLinks.map((link) => link.allergenTagId));
      const targetSet = new Set(uniqueTagIds);

      const toRemoveIds = existingLinks
        .filter((link) => !targetSet.has(link.allergenTagId))
        .map((link) => link.id);
      const toAddTagIds = uniqueTagIds.filter((id) => !existingSet.has(id));

      if (toRemoveIds.length > 0) {
        await client.ingredientAllergenTag.deleteMany({
          where: { id: { in: toRemoveIds } },
        });
      }

      if (toAddTagIds.length > 0) {
        await client.ingredientAllergenTag.createMany({
          data: toAddTagIds.map((allergenTagId) => ({
            ingredientId,
            allergenTagId,
            source,
          })),
          skipDuplicates: true,
        });
      }

      const updatedLinks = await client.ingredientAllergenTag.findMany({
        where: { ingredientId },
        include: {
          allergenTag: {
            select: {
              code: true,
              name: true,
              category: true,
              commonRank: true,
            },
          },
        },
        orderBy: [{ allergenTag: { commonRank: 'asc' } }],
      });

      return updatedLinks.map((link) => ({
        id: link.id,
        allergenTagId: link.allergenTagId,
        code: link.allergenTag.code,
        name: link.allergenTag.name,
        category: link.allergenTag.category,
        source: link.source,
      }));
    };

    if (tx) {
      return run(tx);
    }

    const result =
      typeof this.prisma.$transaction === 'function'
        ? await this.prisma.$transaction((client) => run(client))
        : await run(this.prisma as unknown as Prisma.TransactionClient);
    this.invalidate();
    return result;
  }

  /**
   * 这只狗的过敏档案（2026-10-04 第一期）。
   *
   * 给三个地方共用：小程序首页的「挑食/过敏」筛选、健康管理页的
   * 「不能吃的」清单、后台的营养师面板 —— 三处读同一份口径，
   * 避免"推荐挡住了、首页筛选没挡住"这种不一致。
   *
   * 返回两样东西：
   *   · allergens               —— 档案里的过敏原（带可信度），界面直接展示
   *   · avoidedIngredientNames  —— **原料库里**含这些过敏原的食材名，
   *     界面拿它去做筛选 / 高亮。已排除（RULED_OUT）的不算。
   */
  async getDogAllergenProfile(dogId: string): Promise<DogAllergenProfile> {
    const vocab = await this.getVocabulary();

    const dog = await this.prisma.dog.findUnique({
      where: { id: dogId },
      select: {
        allergyFoods: true,
        allergyRecords: {
          select: { allergen: true, certainty: true, source: true },
          orderBy: { createdAt: 'asc' },
        },
      },
    });

    const empty: DogAllergenProfile = {
      allergens: [],
      avoidedIngredientNames: [],
      confirmedIngredientNames: [],
      hasAnyAllergen: false,
    };
    if (!dog) return empty;

    const allergens: DogAllergenProfile['allergens'] = [];
    const blockingTerms: string[] = [];
    const warningTerms: string[] = [];

    for (const record of dog.allergyRecords ?? []) {
      const certainty = String(record.certainty || 'SUSPECTED').toUpperCase();
      const terms = splitAllergyKeywords(record.allergen);
      if (terms.length === 0) continue;

      for (const term of terms) {
        const entry = this.resolveEntry(vocab, term);
        allergens.push({
          allergen: entry?.name ?? term,
          certainty,
          source: record.source ?? 'OWNER',
          standardName: entry?.name ?? null,
          inVocabulary: Boolean(entry),
        });
      }

      // 已排除的不再避开
      if (certainty === 'RULED_OUT') continue;
      if (certainty === 'CONFIRMED') {
        blockingTerms.push(...terms);
      } else {
        warningTerms.push(...terms);
      }
    }

    // 旧文本字段（员工在设计备注里维护）：没有可信度信息，按"可疑"处理
    for (const term of splitAllergyKeywords(dog.allergyFoods)) {
      const entry = this.resolveEntry(vocab, term);
      allergens.push({
        allergen: entry?.name ?? term,
        certainty: 'SUSPECTED',
        source: 'STAFF',
        standardName: entry?.name ?? null,
        inVocabulary: Boolean(entry),
      });
      warningTerms.push(term);
    }

    const allTerms = Array.from(new Set([...blockingTerms, ...warningTerms]));
    if (allTerms.length === 0) {
      return { ...empty, allergens: dedupeAllergens(allergens) };
    }

    // 原料库里有哪些食材会被这些过敏原命中（P0-5：覆盖全库全部原料，不只查已挂标签的原料，
    // 让词表外食材如蓝莓/胡萝卜以及未挂标签的新原料都能走名称兜底匹配）。
    const originalNames = await this.loadIngredientNamesByNormalizedKey();
    const ingredientNames = Array.from(
      new Set([...vocab.ingredientIndex.keys(), ...originalNames.keys()]),
    );
    const toOriginal = (key: string) => originalNames.get(key) ?? key;

    const allHits = findIngredientAllergenHits({
      dogAllergens: allTerms,
      ingredientNames,
      vocabulary: vocab,
    });
    const confirmedHits = findIngredientAllergenHits({
      dogAllergens: Array.from(new Set(blockingTerms)),
      ingredientNames,
      vocabulary: vocab,
    });

    return {
      allergens: dedupeAllergens(allergens),
      avoidedIngredientNames: Array.from(
        new Set(allHits.map((hit) => toOriginal(hit.ingredientName))),
      ).sort(),
      confirmedIngredientNames: Array.from(
        new Set(confirmedHits.map((hit) => toOriginal(hit.ingredientName))),
      ).sort(),
      hasAnyAllergen: true,
    };
  }

  private resolveEntry(vocabulary: AllergenVocabulary, term: string) {
    const direct = vocabulary.termToCode.get(normalizeAllergenTerm(term));
    if (direct) return vocabulary.entryByCode.get(direct);
    const cleaned = extractCleanAllergenTerm(term);
    if (!cleaned) return undefined;
    const cleanedCode = vocabulary.termToCode.get(normalizeAllergenTerm(cleaned));
    return cleanedCode ? vocabulary.entryByCode.get(cleanedCode) : undefined;
  }

  /** 归一化食材名 → 原始食材名（仅扫描食材与补剂，排除包材，并与词表共用 TTL 缓存） */
  private async loadIngredientNamesByNormalizedKey(): Promise<Map<string, string>> {
    const now = Date.now();
    if (
      this.cachedIngredientNames &&
      now - this.cachedIngredientNamesAt < CACHE_TTL_MS
    ) {
      return this.cachedIngredientNames;
    }
    const ingredients = await this.prisma.ingredient.findMany({
      where: { type: { in: ['FOOD', 'SUPPLEMENT'] } },
      select: { name: true },
    });
    const map = new Map<string, string>();
    for (const ingredient of ingredients) {
      const key = normalizeAllergenTerm(ingredient.name);
      if (key && !map.has(key)) {
        map.set(key, ingredient.name);
      }
    }
    this.cachedIngredientNames = map;
    this.cachedIngredientNamesAt = Date.now();
    return map;
  }

  private async load(): Promise<AllergenVocabulary> {
    const [tags, links] = await Promise.all([
      this.prisma.allergenTag.findMany({
        where: { enabled: true },
        select: { code: true, name: true, aliases: true, commonRank: true },
        orderBy: [{ commonRank: 'asc' }, { name: 'asc' }],
      }),
      this.prisma.ingredientAllergenTag.findMany({
        select: {
          allergenTag: { select: { code: true } },
          ingredient: { select: { name: true } },
        },
      }),
    ]);

    return buildAllergenVocabulary({
      entries: tags.map((tag) => ({
        code: tag.code,
        name: tag.name,
        aliases: tag.aliases ?? [],
        commonRank: tag.commonRank,
      })),
      links: links
        .filter((link) => link.allergenTag && link.ingredient)
        .map((link) => ({
          ingredientName: link.ingredient.name,
          allergenCode: link.allergenTag.code,
        })),
    });
  }
}
