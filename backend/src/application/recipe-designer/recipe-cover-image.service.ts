import { BadRequestException, Injectable, Logger, Optional } from '@nestjs/common';
import {
  AgentProviderConfigService,
  ARK_PROVIDER,
  RECIPE_COVER_IMAGE_PURPOSE,
  RECIPE_COVER_PROMPT_PURPOSE,
} from '../nutrition-governance/agent-provider-config.service';
import { TencentCosService } from '../../infrastructure/services/tencent-cos.service';
import { ImageOptimizationService } from '../../infrastructure/services/image-optimization.service';
import { RecipeCoverConfigService } from './recipe-cover-config.service';
import { RecipeCoverVisualBriefService } from './recipe-cover-visual-brief.service';
import {
  RecipeCoverQualityService,
  type CoverQualityReport,
} from './recipe-cover-quality.service';
import {
  buildRecipeCoverPrompt,
  type RecipeCoverIngredient,
  type RecipeCoverSupplement,
} from './recipe-cover-prompt';
import {
  buildCoverPrompt,
  getCoverPreset,
  getCoverSkeleton,
  MAX_COVER_VARIANTS,
  pickCoverVariants,
  selectCoverIngredients,
  variantKey,
  type CoverPresetId,
  type CoverSkeletonId,
  type CoverVariant,
} from './cover-style';
import { callSeedreamImage } from './seedream-image';

/** 生图用途的 provider 配置标识（后台「AI 食谱封面」那条） */
export { RECIPE_COVER_IMAGE_PURPOSE, ARK_PROVIDER };

/** 封面生图至少等 200 秒；Seedream 实测 30–60 秒，留足余量 */
const COVER_IMAGE_REQUEST_TIMEOUT_MS = 200_000;

/** 一次最多出几张候选：3 张已经够挑，再多就是烧钱（规则在 cover-style） */
const MAX_VARIANTS = MAX_COVER_VARIANTS;

/** 同一份食谱记住最近几次用过的组合，避免连着出一样的 */
const RECENT_VARIANTS_KEEP = 6;
const RECENT_DEDUPE_KEYS = 200;

/** 视觉质检未通过时，单张候选最多定向重画 1 次（严控成本与耗时） */
const MAX_QC_RETRIES_PER_VARIANT = 1;

/** 画面比例：COVER_16_9 走 recipe-cover 压缩预设；SQUARE 仅兼容旧调用 */
export type RecipeCoverLayout = 'SQUARE' | 'COVER_16_9';

export interface GenerateRecipeCoverInput {
  recipeName: string;
  /** 兼容旧入口；新链路只用 ingredients */
  lifeStageLabels?: string[];
  /** 兼容旧入口；系列 / 定制都用 ingredients */
  foodNames?: string[];
  /** 系列 / 定制封面的完整食材数据（名字 / 部位状态预处理 / 占比） */
  ingredients?: RecipeCoverIngredient[];
  /** 补剂（可选）：仅在食品极少时克制点缀天然形态，不堆白粉碟 */
  supplements?: RecipeCoverSupplement[];
  /**
   * 工具取数：写提示词的服务在模型调用 `get_recipe_ingredients` 时才取。
   * 草稿 / 系列各自绑定自己的取数逻辑（权限、阶段优先级仍在后端）。
   */
  loadIngredients?: () => Promise<RecipeCoverIngredient[]>;
  /** 兼容旧字段；Seedream 不传终端用户 */
  customerId?: string | null;
  layout?: RecipeCoverLayout;
  /** 出几张候选（1–3），默认 1；后台生成封面默认传 3 */
  variants?: number;
  /** 去重用的稳定标识（草稿 ID / 系列 ID） */
  dedupeKey?: string;
}

/** 一张候选：URL + 用了哪套预设/构图骨架 + 可选视觉质检评分 */
export interface RecipeCoverCandidate {
  url: string;
  preset: CoverPresetId;
  presetLabel: string;
  skeleton: CoverSkeletonId;
  skeletonLabel: string;
  /** 视觉 AI 质检综合评分（1–10）；质检跳过时不返回 */
  qcScore?: number;
  /** 是否经历过质检定向重画 */
  qcRetried?: boolean;
}

export interface GenerateRecipeCoverResult {
  url: string;
  provider: string;
  model: string;
  /** 本次出的候选（已按质检评分从高到低排序）；单张时长度也是 1 */
  candidates: RecipeCoverCandidate[];
}

interface CoverRenderJob {
  variant: CoverVariant | null;
  prompt: string;
  expectedIngredients: string[];
  heroName?: string;
  buildRetryPrompt: (fixInstruction: string) => string;
}

/**
 * AI 生成食谱封面（视觉导演选材 + DeepSeek 写形态 + 3预设×3构图 + Seedream 5.0 Pro + 视觉 AI 质检闭环）
 *
 * ```
 * ① 视觉导演精选最多 7 种核心上镜食材（同类不扎堆、大鱼画鱼排、内脏进小碗、杜绝空碗）
 * ② DeepSeek 为精选食材写一句高级造型形态（仅调 1 次）
 * ③ cover-style.ts 按「品牌层 + 3 预设 × 3 构图骨架」拼成 N 份提示词
 * ④ Seedream 并发出 N 张（2048×1152）→ 视觉 AI 审图质检 → 明显穿帮自动定向重画 1 次择优
 * ⑤ 择优后的成图压缩 → 转存 COS → 按质检评分从高到低排序返回
 * ```
 */
@Injectable()
export class RecipeCoverImageService {
  private readonly logger = new Logger(RecipeCoverImageService.name);

  /** dedupeKey → 最近用过的「预设:骨架」 */
  private readonly recentVariants = new Map<string, string[]>();

  constructor(
    private readonly agentProviderConfigService: AgentProviderConfigService,
    private readonly cosService: TencentCosService,
    private readonly imageOptimizationService: ImageOptimizationService,
    private readonly visualBriefService: RecipeCoverVisualBriefService,
    private readonly recipeCoverConfigService: RecipeCoverConfigService,
    @Optional()
    private readonly qualityService?: RecipeCoverQualityService,
  ) {}

  /** DeepSeek / Ark / 提示词三者都就绪才可用 */
  async isAvailable(): Promise<boolean> {
    try {
      await this.agentProviderConfigService.getEnabledDeepSeekRuntimeConfig({
        purpose: RECIPE_COVER_PROMPT_PURPOSE,
        fallbackToDefault: false,
      });
      await this.agentProviderConfigService.getEnabledProviderRuntimeConfig({
        purpose: RECIPE_COVER_IMAGE_PURPOSE,
        provider: ARK_PROVIDER,
      });
      await this.recipeCoverConfigService.getPromptTemplate();
      return true;
    } catch {
      return false;
    }
  }

  async generate(
    input: GenerateRecipeCoverInput,
  ): Promise<GenerateRecipeCoverResult> {
    const config =
      await this.agentProviderConfigService.getEnabledProviderRuntimeConfig({
        purpose: RECIPE_COVER_IMAGE_PURPOSE,
        provider: ARK_PROVIDER,
      });

    // 系列 / 定制：视觉导演精选后由 DeepSeek 写形态；旧入口才走 foodNames
    const inlineIngredients = input.ingredients ?? [];
    const loadIngredients =
      input.loadIngredients ??
      (inlineIngredients.length ? async () => inlineIngredients : undefined);

    const layout: RecipeCoverLayout = input.layout ?? 'SQUARE';
    const variantCount = Math.max(
      1,
      Math.min(MAX_VARIANTS, Math.round(Number(input.variants) || 1)),
    );

    const jobs: CoverRenderJob[] = loadIngredients
      ? await this.buildVariantJobs(input, loadIngredients, variantCount)
      : [
          {
            variant: null,
            prompt: buildRecipeCoverPrompt({
              recipeName: input.recipeName,
              lifeStageLabels: input.lifeStageLabels,
              foodNames: input.foodNames,
              ingredients: input.ingredients,
            }),
            expectedIngredients: (input.foodNames ?? []).filter(Boolean),
            heroName: input.foodNames?.[0],
            buildRetryPrompt: (fix) =>
              `${buildRecipeCoverPrompt({
                recipeName: input.recipeName,
                lifeStageLabels: input.lifeStageLabels,
                foodNames: input.foodNames,
                ingredients: input.ingredients,
              })} Strictly fix: ${fix}`,
          },
        ];

    this.logger.log(
      `[cover] 开始生成：${input.recipeName}（${jobs.length} 张：${jobs
        .map((job) => (job.variant ? variantKey(job.variant) : 'legacy'))
        .join(' / ')}）`,
    );

    // ① 并发出图 + 视觉质检闭环；部分失败不影响整体
    const settled = await Promise.allSettled(
      jobs.map(async (job, index) => ({
        job,
        index,
        rendered: await this.renderWithQualityCheck(config, job, layout),
      })),
    );

    const successes: Array<{
      job: CoverRenderJob;
      index: number;
      rendered: { url: string; qcScore?: number; qcRetried?: boolean };
    }> = [];
    const failures: unknown[] = [];
    for (const item of settled) {
      if (item.status === 'fulfilled') {
        successes.push(item.value);
      } else {
        failures.push(item.reason);
      }
    }

    if (successes.length === 0) {
      const first = failures[0];
      throw first instanceof Error
        ? first
        : new BadRequestException('封面生成失败，请重试');
    }
    if (failures.length > 0) {
      this.logger.warn(
        `[cover] ${failures.length}/${jobs.length} 张失败，已返回其余 ${
          successes.length
        } 张：${String((failures[0] as any)?.message ?? failures[0])}`,
      );
    }

    if (jobs.length > 1) {
      this.rememberVariants(input, jobs);
    }

    // ② 按视觉质检评分从高到低排序，默认把最佳成片排在第一位
    successes.sort((a, b) => {
      const scoreA = a.rendered.qcScore ?? -1;
      const scoreB = b.rendered.qcScore ?? -1;
      if (scoreB !== scoreA) return scoreB - scoreA;
      return a.index - b.index;
    });

    const candidates: RecipeCoverCandidate[] = successes.map(
      ({ job, rendered }) => {
        const preset = job.variant
          ? getCoverPreset(job.variant.preset)
          : null;
        const skeleton = job.variant
          ? getCoverSkeleton(job.variant.skeleton)
          : getCoverSkeleton('HERO_ARC');
        return {
          url: rendered.url,
          preset: job.variant?.preset ?? 'STONE_WARM',
          presetLabel: preset?.label ?? '默认',
          skeleton: job.variant?.skeleton ?? 'HERO_ARC',
          skeletonLabel: skeleton.label,
          ...(typeof rendered.qcScore === 'number'
            ? { qcScore: rendered.qcScore }
            : {}),
          ...(rendered.qcRetried ? { qcRetried: true } : {}),
        };
      },
    );

    this.logger.log(
      `[cover] 生成完成：${candidates
        .map(
          (c) =>
            `${c.url}${typeof c.qcScore === 'number' ? `(qc=${c.qcScore}${c.qcRetried ? ',retried' : ''})` : ''}`,
        )
        .join(' , ')}`,
    );

    return {
      url: candidates[0].url,
      provider: config.provider,
      model: config.model,
      candidates,
    };
  }

  /**
   * 视觉导演精选食材 → DeepSeek 写形态（只调 1 次）→ 拼成 N 个互不相同的「预设 × 构图骨架」提示词。
   */
  private async buildVariantJobs(
    input: GenerateRecipeCoverInput,
    loadIngredients: () => Promise<RecipeCoverIngredient[]>,
    variantCount: number,
  ): Promise<CoverRenderJob[]> {
    const raw = await loadIngredients();
    const sorted = [...raw]
      .filter((item) => String(item?.name ?? '').trim())
      .sort(
        (a, b) => Number(b.ratioPercent ?? 0) - Number(a.ratioPercent ?? 0),
      );

    if (sorted.length === 0) {
      throw new BadRequestException('这个食谱没有可用于生成封面的食材');
    }

    // 视觉导演先做减法（最多 7 种核心上镜食材），DeepSeek 只为真正上镜的食材写形态
    const curated = selectCoverIngredients(sorted);
    const curatedNames = curated.map((item) => item.name);
    const heroName = curatedNames[0];

    const forms = await this.visualBriefService.buildForms(
      async () => curated,
    );
    const variants = pickCoverVariants(
      variantCount,
      this.recentVariants.get(this.dedupeKeyOf(input)) ?? [],
    );

    return variants.map((variant) => {
      const preset = getCoverPreset(variant.preset);
      const skeleton = getCoverSkeleton(variant.skeleton);
      const build = (fixInstruction?: string) =>
        buildCoverPrompt({
          ingredients: curated,
          supplements: input.supplements ?? [],
          forms,
          preset,
          skeleton,
          fixInstruction,
        });

      return {
        variant,
        prompt: build(),
        expectedIngredients: curatedNames,
        heroName,
        buildRetryPrompt: (fixInstruction: string) => build(fixInstruction),
      };
    });
  }

  private dedupeKeyOf(input: GenerateRecipeCoverInput): string {
    return String(input.dedupeKey || input.recipeName || 'cover');
  }

  private rememberVariants(
    input: GenerateRecipeCoverInput,
    jobs: Array<{ variant: CoverVariant | null }>,
  ): void {
    const key = this.dedupeKeyOf(input);
    const used = jobs
      .map((job) => (job.variant ? variantKey(job.variant) : ''))
      .filter(Boolean);
    const merged = [...used, ...(this.recentVariants.get(key) ?? [])].slice(
      0,
      RECENT_VARIANTS_KEEP,
    );
    this.recentVariants.delete(key);
    this.recentVariants.set(key, merged);
    while (this.recentVariants.size > RECENT_DEDUPE_KEYS) {
      const oldest = this.recentVariants.keys().next().value;
      if (!oldest) break;
      this.recentVariants.delete(oldest);
    }
  }

  /**
   * 单张出图 + 视觉 AI 质检闭环：
   *  ① 出图 → 下载
   *  ② 视觉质检：发现鱼柳长鱼头、空碗、文字乱码等硬伤时，附带纠错指令自动重画最多 1 次
   *  ③ 对比两次评分，保留更优者 → 压缩 → 转存 COS（未采用的废片绝不上传 COS）
   */
  private async renderWithQualityCheck(
    config: {
      baseUrl: string;
      model: string;
      apiKey: string;
      requestTimeoutMs: number;
    },
    job: CoverRenderJob,
    layout: RecipeCoverLayout,
  ): Promise<{ url: string; qcScore?: number; qcRetried?: boolean }> {
    let bestBuffer = await this.generateAndDownload(config, job.prompt);
    let bestReport: CoverQualityReport | null = null;
    let qcRetried = false;

    if (this.qualityService) {
      bestReport = await this.qualityService.inspect({
        imageBuffer: bestBuffer,
        expectedIngredients: job.expectedIngredients,
        heroName: job.heroName,
      });

      let retries = 0;
      while (
        !bestReport.skipped &&
        !bestReport.pass &&
        retries < MAX_QC_RETRIES_PER_VARIANT
      ) {
        retries += 1;
        qcRetried = true;
        const reason =
          bestReport.fixInstruction ||
          bestReport.criticalDefects.join('；') ||
          '修正畸形食材、去掉空碗并保持画面克制留白';
        this.logger.warn(
          `[cover-qc] 质检未通过（score=${bestReport.score}，问题：${bestReport.criticalDefects.join(
            '；',
          )}），定向重画：${reason}`,
        );

        try {
          const retryPrompt = job.buildRetryPrompt(reason);
          const retryBuffer = await this.generateAndDownload(
            config,
            retryPrompt,
          );
          const retryReport = await this.qualityService.inspect({
            imageBuffer: retryBuffer,
            expectedIngredients: job.expectedIngredients,
            heroName: job.heroName,
          });

          if (this.isBetterCandidate(retryReport, bestReport)) {
            bestBuffer = retryBuffer;
            bestReport = retryReport;
          }
        } catch (error: any) {
          this.logger.warn(
            `[cover-qc] 定向重画失败，保留首版成图：${error?.message || String(error)}`,
          );
          break;
        }
      }
    }

    const url = await this.optimizeAndUpload(bestBuffer, layout);
    return {
      url,
      ...(bestReport && !bestReport.skipped && bestReport.score !== null
        ? { qcScore: bestReport.score }
        : {}),
      ...(qcRetried ? { qcRetried: true } : {}),
    };
  }

  private isBetterCandidate(
    candidate: CoverQualityReport,
    currentBest: CoverQualityReport,
  ): boolean {
    if (candidate.skipped) return false;
    if (candidate.pass && !currentBest.pass) return true;
    if (!candidate.pass && currentBest.pass) return false;
    return (candidate.score ?? 0) >= (currentBest.score ?? 0);
  }

  private async generateAndDownload(
    config: {
      baseUrl: string;
      model: string;
      apiKey: string;
      requestTimeoutMs: number;
    },
    prompt: string,
  ): Promise<Buffer> {
    const { url: temporaryUrl } = await callSeedreamImage({
      baseUrl: config.baseUrl,
      model: config.model,
      apiKey: config.apiKey,
      requestTimeoutMs: Math.max(
        config.requestTimeoutMs,
        COVER_IMAGE_REQUEST_TIMEOUT_MS,
      ),
      prompt,
      size: '2048x1152',
      watermark: false,
    });

    return this.downloadTemporaryImage(temporaryUrl);
  }

  private async optimizeAndUpload(
    buffer: Buffer,
    layout: RecipeCoverLayout,
  ): Promise<string> {
    let uploadBuffer = buffer;
    let uploadFilename = `ai-cover-${Date.now()}.jpg`;
    if (layout === 'COVER_16_9') {
      const optimized = await this.imageOptimizationService.optimizeForUpload(
        buffer,
        'recipe-cover',
      );
      uploadBuffer = optimized.buffer;
      uploadFilename = optimized.filename;
    }

    const uploaded = await this.cosService.uploadImage(
      uploadBuffer,
      uploadFilename,
      'recipes/covers',
    );
    return uploaded.url;
  }

  private async downloadTemporaryImage(url: string): Promise<Buffer> {
    try {
      const response = await fetch(url);
      if (!response.ok) {
        throw new Error(`HTTP ${response.status}`);
      }
      const arrayBuffer = await response.arrayBuffer();
      const buffer = Buffer.from(arrayBuffer);
      if (buffer.length === 0) {
        throw new Error('图片内容为空');
      }
      return buffer;
    } catch (error: any) {
      this.logger.error(`[cover] 下载临时图失败：${error?.message}`);
      throw new BadRequestException(
        '图片已生成但下载失败（链接可能已过期），请重新生成',
      );
    }
  }
}
