import { Injectable, Logger } from '@nestjs/common';
import sharp from 'sharp';

import {
  AgentProviderConfigService,
  RECIPE_COVER_PROMPT_PURPOSE,
} from '../nutrition-governance/agent-provider-config.service';
import {
  callDeepSeekJson,
  normalizeOptionalText,
  normalizeStringArray,
} from './deepseek-chat';

export interface CoverQualityInspectInput {
  imageBuffer: Buffer;
  expectedIngredients: string[];
  heroName?: string;
}

export interface CoverQualityReport {
  /** true = 质检通过或降级放行；false = 存在明显硬伤建议定向重画 */
  pass: boolean;
  /** 1–10 综合评分；质检跳过时为 null */
  score: number | null;
  /** 发现的致命硬伤 */
  criticalDefects: string[];
  /** 给下一轮重画的定向修正指令 */
  fixInstruction: string;
  /** 是否因模型不支持视觉或网络异常跳过质检 */
  skipped: boolean;
}

const QC_PASS_MIN_SCORE = 7;
const QC_MAX_IMAGE_WIDTH = 768;
const QC_TIMEOUT_MIN_MS = 25_000;
const QC_TIMEOUT_MAX_MS = 40_000;

const COVER_QC_SYSTEM_PROMPT = [
  '你是高端鲜食狗粮品牌的商业美食摄影艺术总监兼成片质检官。',
  '你的任务是严格检查一张 AI 生成的生鲜食谱封面图，拦截明显穿帮与低质废片。',
  '',
  '请重点排查以下 5 类致命硬伤（只要命中任意 1 条，pass 必须为 false，且 score 必须 <= 6）：',
  '1. 生物畸形或拼凑穿帮：例如去皮三文鱼排/鱼柳上硬接着一颗鱼头、鱼体扭曲、多头/残缺畸形食材、无法辨认的怪异肉块；',
  '2. 空碗/空碟/多余空餐具：画面里出现完全空着没有盛装任何食材的小碗、小碟或多余无用餐具；',
  '3. 文字/标签/水印/包装/人手：画面中出现任何中文/英文字母、数字、LOGO、水印、商品包装袋、补剂瓶或人手；',
  '4. 血腥/黏液/熟食痕迹：画面有明显血水渗出、令人不适的血腥脏乱感，或食材被画成了煎烤/煮熟的熟食；',
  '5. 严重拥挤杂乱或主角翻车：食材密密麻麻塞满整个画面没有呼吸空间、核心主食材缺失或被严重裁切。',
  '',
  '请严格输出以下 JSON 对象（不要 markdown 代码块，不要额外文字）：',
  '{',
  '  "pass": true 或 false,',
  '  "score": 1 到 10 的整数（9-10 杂志大片级；7-8 干净合格；5-6 有明显瑕疵；1-4 严重翻车）,',
  '  "criticalDefects": ["简短中文问题描述，没问题时为空数组"],',
  '  "fixInstruction": "若不通过，用一句 40 字以内具体的中文重画修正指令（例如：把带鱼头的三文鱼改成无鱼头的厚切带皮三文鱼排，彻底移除右下角空碗）；通过则为空字符串"',
  '}',
].join('\n');

export function parseCoverQualityResponse(
  raw: Record<string, unknown>,
): CoverQualityReport {
  const rawScore = Number(raw?.score);
  const score = Number.isFinite(rawScore)
    ? Math.max(1, Math.min(10, Math.round(rawScore)))
    : 7;
  const criticalDefects = normalizeStringArray(raw?.criticalDefects).slice(0, 5);
  const fixInstruction = normalizeOptionalText(raw?.fixInstruction).slice(0, 120);
  const rawPass = typeof raw?.pass === 'boolean' ? raw.pass : score >= QC_PASS_MIN_SCORE;

  // 有致命缺陷或评分低于及格线，一律判不通过
  const pass = rawPass && criticalDefects.length === 0 && score >= QC_PASS_MIN_SCORE;

  return {
    pass,
    score,
    criticalDefects,
    fixInstruction: pass
      ? ''
      : fixInstruction || criticalDefects.join('；'),
    skipped: false,
  };
}

/**
 * AI 封面视觉质检服务（2026-12-07）
 *
 * 直接复用后台「AI 食谱封面」已配置的 DeepSeek（deepseek-flash 原生支持多模态看图），
 * 零新增配置、单次仅需 2–3 秒。若模型不支持看图或网络异常，则温和降级放行，绝不阻断出图。
 */
@Injectable()
export class RecipeCoverQualityService {
  private readonly logger = new Logger(RecipeCoverQualityService.name);

  constructor(
    private readonly agentProviderConfigService: AgentProviderConfigService,
  ) {}

  async inspect(input: CoverQualityInspectInput): Promise<CoverQualityReport> {
    if (!input.imageBuffer || input.imageBuffer.length === 0) {
      return this.skippedReport();
    }

    let config: Awaited<
      ReturnType<
        AgentProviderConfigService['getEnabledDeepSeekRuntimeConfig']
      >
    >;
    try {
      config =
        await this.agentProviderConfigService.getEnabledDeepSeekRuntimeConfig({
          purpose: RECIPE_COVER_PROMPT_PURPOSE,
          fallbackToDefault: false,
        });
    } catch {
      return this.skippedReport();
    }

    try {
      const dataUrl = await this.encodeForVision(input.imageBuffer);
      const ingredientHint = input.expectedIngredients.length
        ? `本次期望的核心上镜食材：${input.expectedIngredients.join('、')}${
            input.heroName ? `（视觉主角应为：${input.heroName}）` : ''
          }。`
        : '请评估这张生鲜食谱封面图的商业摄影质量。';

      const raw = await callDeepSeekJson({
        baseUrl: config.baseUrl,
        model: config.model,
        apiKey: config.apiKey,
        requestTimeoutMs: Math.min(
          Math.max(config.requestTimeoutMs || QC_TIMEOUT_MIN_MS, QC_TIMEOUT_MIN_MS),
          QC_TIMEOUT_MAX_MS,
        ),
        systemPrompt: COVER_QC_SYSTEM_PROMPT,
        userContent: [
          {
            type: 'text',
            text: `${ingredientHint} 请仔细看图，严格按规则检查并输出 JSON。`,
          },
          {
            type: 'image_url',
            image_url: { url: dataUrl },
          },
        ],
        temperature: 0,
        maxTokens: 600,
        extraBody: { thinking: { type: 'disabled' } },
      });

      return parseCoverQualityResponse(raw);
    } catch (error: any) {
      this.logger.warn(
        `[cover-qc] 视觉质检跳过（温和放行）：${error?.message || String(error)}`,
      );
      return this.skippedReport();
    }
  }

  private async encodeForVision(buffer: Buffer): Promise<string> {
    try {
      const resized = await sharp(buffer, { failOn: 'none' })
        .resize({
          width: QC_MAX_IMAGE_WIDTH,
          withoutEnlargement: true,
        })
        .jpeg({ quality: 75 })
        .toBuffer();
      return `data:image/jpeg;base64,${resized.toString('base64')}`;
    } catch {
      return `data:image/jpeg;base64,${buffer.toString('base64')}`;
    }
  }

  private skippedReport(): CoverQualityReport {
    return {
      pass: true,
      score: null,
      criticalDefects: [],
      fixInstruction: '',
      skipped: true,
    };
  }
}
