import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { createHash } from 'crypto';
import type { Prisma } from '@prisma/client';
import { PrismaService } from '../../infrastructure/prisma.service';

export type JdLinkHealthStatus =
  | 'OK'
  | 'OFF_SHELF'
  | 'LEGACY_JKL'
  | 'ERROR'
  | 'UNCHECKED';

export interface JdConversionResult {
  clickUrl: string;
  sourceUrl: string;
  checkedAt: string;
}

export class JdPromotionError extends Error {
  constructor(
    message: string,
    public readonly healthStatus: 'OFF_SHELF' | 'ERROR',
    public readonly jdCode?: number | string,
  ) {
    super(message);
    this.name = 'JdPromotionError';
  }
}

export interface JdHealthCheckItemResult {
  ingredientId: string;
  name: string;
  brand: string | null;
  productModel: string | null;
  healthStatus: JdLinkHealthStatus;
  healthMessage: string | null;
  clickUrl?: string;
}

export interface JdHealthCheckSummary {
  configured: boolean;
  checkedAt: string;
  totalJdLinks: number;
  okCount: number;
  offShelfCount: number;
  legacyJklCount: number;
  errorCount: number;
  items: JdHealthCheckItemResult[];
}

export interface AffiliateStatusOverview {
  jdUnion: {
    configured: boolean;
    siteId: string | null;
    unionId: string | null;
    positionId: string | null;
  };
  iherb: {
    configured: boolean;
  };
  summary: {
    totalDiySupplements: number;
    byPlatform: Record<string, number>;
    jdHealth: {
      ok: number;
      offShelf: number;
      legacyJkl: number;
      unchecked: number;
      error: number;
    };
  };
  items: Array<{
    ingredientId: string;
    name: string;
    brand: string | null;
    productModel: string | null;
    platform: string | null;
    hasUrl: boolean;
    isJdPermanentUrl: boolean;
    healthStatus: JdLinkHealthStatus | null;
    healthMessage: string | null;
    lastCheckedAt: string | null;
  }>;
}

const JD_ROUTER_URL = 'https://api.jd.com/routerjson';
const JD_CONVERTIBLE_URL_REGEX =
  /https?:\/\/(?:union-click\.jd\.com|u\.jd\.com|jingfen\.jd\.com)\/[A-Za-z0-9\-._~:/?#[\]@!$&'()*+,;=%]+/i;
const JD_RAW_ITEM_URL_REGEX = /https?:\/\/item\.(?:m\.)?jd\.com\/\d+\.html/i;

/**
 * 从任意文本或链接中提取可被京东联盟官方 API 转换的推广链接
 * （支持 union-click.jd.com 长链、u.jd.com 短链、jingfen.jd.com 联盟详情链）
 */
export function extractJdConvertibleUrl(rawInput?: string | null): string | null {
  const text = String(rawInput || '').trim();
  if (!text) return null;
  const match = text.match(JD_CONVERTIBLE_URL_REGEX);
  if (!match) return null;
  return match[0].replace(/[，。,;；）】》'"`]+$/u, '');
}

/**
 * 判断是否已是京东联盟长期有效推广长链（union-click.jd.com）
 */
export function isJdPermanentClickUrl(rawInput?: string | null): boolean {
  const text = String(rawInput || '').trim();
  return /^https?:\/\/union-click\.jd\.com\//i.test(text);
}

/**
 * 判断是否是普通京东商品链接（item.jd.com/纯数字.html）
 * 京东自 2024-12-03 起禁止开放平台 API 直接接收纯数字 SKU
 */
export function isJdRawItemUrl(rawInput?: string | null): boolean {
  const text = String(rawInput || '').trim();
  return JD_RAW_ITEM_URL_REGEX.test(text);
}

/**
 * 生成京东开放平台（routerjson）MD5 大写签名
 */
export function signJdOpenPlatformParams(
  params: Record<string, string>,
  appSecret: string,
): string {
  const sortedKeys = Object.keys(params)
    .filter((key) => key !== 'sign' && params[key] !== undefined && params[key] !== '')
    .sort();
  const payload =
    appSecret +
    sortedKeys.map((key) => `${key}${params[key]}`).join('') +
    appSecret;
  return createHash('md5').update(payload, 'utf8').digest('hex').toUpperCase();
}

/**
 * 格式化北京时间时间戳 YYYY-MM-DD HH:mm:ss（京东开放平台要求 UTC+8）
 */
export function formatChinaTimestamp(now: Date = new Date()): string {
  const shifted = new Date(now.getTime() + 8 * 60 * 60 * 1000);
  const pad = (n: number) => String(n).padStart(2, '0');
  return [
    `${shifted.getUTCFullYear()}-${pad(shifted.getUTCMonth() + 1)}-${pad(shifted.getUTCDate())}`,
    `${pad(shifted.getUTCHours())}:${pad(shifted.getUTCMinutes())}:${pad(shifted.getUTCSeconds())}`,
  ].join(' ');
}

/**
 * 为 iHerb 商品链接自动拼接全局推广参数（幂等、保留原有参数、忽略非 iHerb 链接）
 * 支持格式：
 * - "rcode=ABC123"
 * - "rcode=ABC123&utm_source=xxx"
 * - "?rcode=ABC123"
 */
export function appendIherbAffiliateParams(
  rawUrl: string,
  affiliateQuery?: string | null,
): string {
  const trimmedUrl = String(rawUrl || '').trim();
  const trimmedQuery = String(affiliateQuery || '')
    .trim()
    .replace(/^\?+/, '');
  if (!trimmedUrl || !trimmedQuery) {
    return trimmedUrl;
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmedUrl);
  } catch {
    return trimmedUrl;
  }

  const host = parsed.hostname.toLowerCase();
  const isIherbHost =
    host === 'iherb.com' ||
    host.endsWith('.iherb.com') ||
    host === 'iherb.cn' ||
    host.endsWith('.iherb.cn');
  if (!isIherbHost) {
    return trimmedUrl;
  }

  const extraParams = new URLSearchParams(trimmedQuery);
  for (const [key, value] of extraParams.entries()) {
    if (!key) continue;
    if (!parsed.searchParams.has(key)) {
      parsed.searchParams.set(key, value);
    }
  }
  return parsed.toString();
}

/**
 * 对对外返回的 purchaseLink 做无副作用增强（目前用于自动拼接 iHerb 推广参数）
 */
export function enrichPurchaseLinkForPublic<T>(
  purchaseLink: T,
  iherbAffiliateQuery: string | null | undefined = process.env
    .IHERB_AFFILIATE_QUERY,
): T {
  if (!purchaseLink || typeof purchaseLink !== 'object') {
    return purchaseLink;
  }
  const obj = purchaseLink as Record<string, unknown>;
  const rawUrl = typeof obj.url === 'string' ? obj.url.trim() : '';
  const platform = String(obj.platform || '')
    .trim()
    .toUpperCase();
  if (!rawUrl) {
    return purchaseLink;
  }

  if (
    platform === 'IHERB' ||
    /https?:\/\/[^/]*iherb\.(?:com|cn)\//i.test(rawUrl)
  ) {
    const enrichedUrl = appendIherbAffiliateParams(rawUrl, iherbAffiliateQuery);
    if (enrichedUrl !== rawUrl) {
      return {
        ...obj,
        url: enrichedUrl,
      } as T;
    }
  }

  return purchaseLink;
}

function classifyJdApiFailure(
  code: number | string | undefined,
  message: string,
): 'OFF_SHELF' | 'ERROR' {
  const text = String(message || '');
  const numericCode = Number(code);
  // 常见商品下架/不在推广/无效链接码与文案
  const offShelfCodes = new Set([2001104, 2001105, 2001108, 2001110, 2001112, 2001702]);
  if (
    offShelfCodes.has(numericCode) ||
    /不在推广|已下架|商品不存在|无效商品|无有效商品|已失效|未查询到商品/.test(text)
  ) {
    return 'OFF_SHELF';
  }
  return 'ERROR';
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

@Injectable()
export class JdUnionService {
  private readonly logger = new Logger(JdUnionService.name);

  constructor(private readonly prisma: PrismaService) {}

  getConfig() {
    const appKey = (process.env.JD_UNION_APP_KEY || '').trim();
    const appSecret = (process.env.JD_UNION_APP_SECRET || '').trim();
    const siteId = (process.env.JD_UNION_SITE_ID || '').trim();
    const unionId = (process.env.JD_UNION_UNION_ID || '').trim() || null;
    const positionId = (process.env.JD_UNION_POSITION_ID || '').trim() || null;
    const iherbAffiliateQuery =
      (process.env.IHERB_AFFILIATE_QUERY || '').trim() || null;

    return {
      appKey,
      appSecret,
      siteId,
      unionId,
      positionId,
      iherbAffiliateQuery,
      configured: Boolean(appKey && appSecret && siteId),
    };
  }

  /**
   * 调用京东联盟官方接口 jd.union.open.promotion.common.get，
   * 将 u.jd.com / jingfen.jd.com / union-click.jd.com 转为长期有效推广长链 clickURL。
   */
  async convertPromotionUrl(materialInput: string): Promise<JdConversionResult> {
    const cfg = this.getConfig();
    if (!cfg.configured) {
      throw new JdPromotionError(
        '后端尚未配置京东联盟官方密钥（JD_UNION_APP_KEY / JD_UNION_APP_SECRET / JD_UNION_SITE_ID）',
        'ERROR',
      );
    }

    const convertibleUrl = extractJdConvertibleUrl(materialInput);
    if (!convertibleUrl) {
      if (isJdRawItemUrl(materialInput)) {
        throw new JdPromotionError(
          '京东官方接口不支持直接传入普通商品网址（item.jd.com）。请先在京东联盟网页/京粉 App 点一次「我要推广」复制短链接（u.jd.com）或长链接后再粘贴转换。',
          'ERROR',
          2001707,
        );
      }
      throw new JdPromotionError(
        '未识别到可转换的京东联盟链接（支持 u.jd.com 短链、union-click.jd.com 长链或 jingfen.jd.com 联盟商品链接）',
        'ERROR',
      );
    }

    const promotionCodeReq: Record<string, unknown> = {
      materialId: convertibleUrl,
      siteId: cfg.siteId,
      sceneId: 1,
    };
    if (cfg.positionId && /^\d+$/.test(cfg.positionId)) {
      promotionCodeReq.positionId = Number(cfg.positionId);
    }

    const params: Record<string, string> = {
      method: 'jd.union.open.promotion.common.get',
      app_key: cfg.appKey,
      timestamp: formatChinaTimestamp(),
      format: 'json',
      v: '1.0',
      sign_method: 'md5',
      '360buy_param_json': JSON.stringify({ promotionCodeReq }),
    };
    params.sign = signJdOpenPlatformParams(params, cfg.appSecret);

    const body = new URLSearchParams(params).toString();
    const response = await fetch(JD_ROUTER_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded;charset=utf-8',
      },
      body,
      signal: AbortSignal.timeout(15000),
    });

    if (!response.ok) {
      throw new JdPromotionError(
        `京东联盟接口网络异常（HTTP ${response.status}）`,
        'ERROR',
        response.status,
      );
    }

    const rawJson = (await response.json()) as Record<string, any>;
    if (rawJson.error_response) {
      const desc =
        rawJson.error_response.zh_desc ||
        rawJson.error_response.en_desc ||
        '京东开放平台返回错误';
      throw new JdPromotionError(
        `京东开放平台错误：${desc}`,
        'ERROR',
        rawJson.error_response.code,
      );
    }

    const wrapper = rawJson.jd_union_open_promotion_common_get_responce;
    const rawResult = wrapper?.getResult;
    if (!rawResult) {
      throw new JdPromotionError('京东联盟接口返回结构异常', 'ERROR');
    }

    let parsedResult: Record<string, any>;
    try {
      parsedResult =
        typeof rawResult === 'string' ? JSON.parse(rawResult) : rawResult;
    } catch {
      throw new JdPromotionError('京东联盟接口返回无法解析', 'ERROR');
    }

    const clickUrl = String(parsedResult?.data?.clickURL || '').trim();
    if (Number(parsedResult.code) === 200 && clickUrl) {
      return {
        clickUrl,
        sourceUrl: convertibleUrl,
        checkedAt: new Date().toISOString(),
      };
    }

    const message = String(parsedResult.message || '京东转链失败');
    const healthStatus = classifyJdApiFailure(parsedResult.code, message);
    throw new JdPromotionError(message, healthStatus, parsedResult.code);
  }

  /**
   * 每日定时巡检（北京时间每天上午 09:30）
   */
  @Cron('0 30 9 * * *', { timeZone: 'Asia/Shanghai' })
  async runScheduledJdLinkHealthCheck(): Promise<void> {
    if (!this.getConfig().configured) {
      return;
    }
    try {
      const summary = await this.checkAllJdLinksHealth();
      this.logger.log(
        `[JD巡检] 完成：共 ${summary.totalJdLinks} 条京东链接，正常 ${summary.okCount}，下架/失效 ${summary.offShelfCount}，旧口令 ${summary.legacyJklCount}，异常 ${summary.errorCount}`,
      );
    } catch (error) {
      this.logger.error(
        `[JD巡检] 定时执行失败: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  /**
   * 巡检所有已开启 DIY 推荐的京东补剂链接（自动续查是否下架，并写回 healthStatus）
   */
  async checkAllJdLinksHealth(options?: {
    spacingMs?: number;
  }): Promise<JdHealthCheckSummary> {
    const cfg = this.getConfig();
    const checkedAt = new Date().toISOString();
    const spacingMs = options?.spacingMs ?? 300;

    const ingredients = await this.prisma.ingredient.findMany({
      where: {
        type: 'SUPPLEMENT',
        diyEnabled: true,
      },
      select: {
        id: true,
        name: true,
        brand: true,
        productModel: true,
        properties: true,
      },
      orderBy: [{ name: 'asc' }, { brand: 'asc' }],
    });

    const jdIngredients = ingredients.filter((ing) => {
      const pl = (ing.properties as Record<string, any> | null)?.purchase_link;
      if (!pl || typeof pl !== 'object') return false;
      const platform = String(pl.platform || '').trim().toUpperCase();
      const url = String(pl.url || '').trim();
      return Boolean(url) && (platform === 'JD' || Boolean(extractJdConvertibleUrl(url)));
    });

    const items: JdHealthCheckItemResult[] = [];
    let okCount = 0;
    let offShelfCount = 0;
    let legacyJklCount = 0;
    let errorCount = 0;

    for (let i = 0; i < jdIngredients.length; i++) {
      const ing = jdIngredients[i];
      const props = ((ing.properties as Record<string, any> | null) ?? {}) as Record<
        string,
        any
      >;
      const pl = (props.purchase_link ?? {}) as Record<string, any>;
      const rawUrl = String(pl.url || '').trim();
      const sourceCandidate =
        extractJdConvertibleUrl(rawUrl) ||
        extractJdConvertibleUrl(pl.jdClickUrl) ||
        extractJdConvertibleUrl(pl.sourceUrl);

      let nextStatus: JdLinkHealthStatus = 'UNCHECKED';
      let nextMessage: string | null = null;
      let nextUrl = rawUrl;
      let nextClickUrl: string | undefined =
        typeof pl.jdClickUrl === 'string' ? pl.jdClickUrl : undefined;
      let nextSourceUrl: string | undefined =
        typeof pl.sourceUrl === 'string' ? pl.sourceUrl : undefined;
      let nextConvertedAt: string | undefined =
        typeof pl.convertedAt === 'string' ? pl.convertedAt : undefined;

      if (!sourceCandidate) {
        nextStatus = 'LEGACY_JKL';
        nextMessage =
          '当前为旧版京口令（约30天会失效），请在京东联盟复制推广短链/长链后点击转为长期推广链接';
        legacyJklCount += 1;
      } else if (!cfg.configured) {
        nextStatus = 'ERROR';
        nextMessage = '后端尚未配置京东联盟密钥，无法巡检';
        errorCount += 1;
      } else {
        try {
          if (i > 0 && spacingMs > 0) {
            await delay(spacingMs);
          }
          const result = await this.convertPromotionUrl(sourceCandidate);
          nextStatus = 'OK';
          nextMessage = null;
          nextUrl = result.clickUrl;
          nextClickUrl = result.clickUrl;
          nextSourceUrl = nextSourceUrl || result.sourceUrl;
          nextConvertedAt = nextConvertedAt || result.checkedAt;
          okCount += 1;
        } catch (err) {
          if (err instanceof JdPromotionError) {
            nextStatus = err.healthStatus;
            nextMessage = err.message;
            if (err.healthStatus === 'OFF_SHELF') {
              offShelfCount += 1;
            } else {
              errorCount += 1;
            }
          } else {
            nextStatus = 'ERROR';
            nextMessage =
              err instanceof Error ? err.message : '京东转链巡检发生未知错误';
            errorCount += 1;
          }
        }
      }

      const nextPurchaseLink: Record<string, unknown> = {
        ...pl,
        platform: 'JD',
        url: nextUrl,
        ...(nextSourceUrl ? { sourceUrl: nextSourceUrl } : {}),
        ...(nextClickUrl ? { jdClickUrl: nextClickUrl } : {}),
        ...(nextConvertedAt ? { convertedAt: nextConvertedAt } : {}),
        lastCheckedAt: checkedAt,
        healthStatus: nextStatus,
        healthMessage: nextMessage,
      };

      await this.prisma.ingredient.update({
        where: { id: ing.id },
        data: {
          properties: {
            ...props,
            purchase_link: nextPurchaseLink,
          } as Prisma.InputJsonValue,
        },
      });

      items.push({
        ingredientId: ing.id,
        name: ing.name,
        brand: ing.brand ?? null,
        productModel: ing.productModel ?? null,
        healthStatus: nextStatus,
        healthMessage: nextMessage,
        ...(nextClickUrl ? { clickUrl: nextClickUrl } : {}),
      });
    }

    return {
      configured: cfg.configured,
      checkedAt,
      totalJdLinks: jdIngredients.length,
      okCount,
      offShelfCount,
      legacyJklCount,
      errorCount,
      items,
    };
  }

  /**
   * 查询全库 DIY 补剂推广链接配置与健康总览
   */
  async getAffiliateStatusOverview(): Promise<AffiliateStatusOverview> {
    const cfg = this.getConfig();
    const ingredients = await this.prisma.ingredient.findMany({
      where: {
        type: 'SUPPLEMENT',
        diyEnabled: true,
      },
      select: {
        id: true,
        name: true,
        brand: true,
        productModel: true,
        properties: true,
      },
      orderBy: [{ name: 'asc' }, { brand: 'asc' }],
    });

    const byPlatform: Record<string, number> = {};
    const jdHealth = {
      ok: 0,
      offShelf: 0,
      legacyJkl: 0,
      unchecked: 0,
      error: 0,
    };

    const items = ingredients.map((ing) => {
      const pl = ((ing.properties as Record<string, any> | null)
        ?.purchase_link ?? null) as Record<string, any> | null;
      const platform = pl?.platform
        ? String(pl.platform).trim().toUpperCase()
        : null;
      const url = typeof pl?.url === 'string' ? pl.url.trim() : '';
      const hasUrl = Boolean(url);
      const key = hasUrl ? platform || 'OTHER' : 'EMPTY';
      byPlatform[key] = (byPlatform[key] || 0) + 1;

      const isJdPermanentUrl = isJdPermanentClickUrl(url);
      let healthStatus: JdLinkHealthStatus | null = null;
      let healthMessage: string | null = null;
      let lastCheckedAt: string | null = null;

      if (platform === 'JD' && hasUrl) {
        const storedStatus = String(pl?.healthStatus || '').trim().toUpperCase();
        if (
          storedStatus === 'OK' ||
          storedStatus === 'OFF_SHELF' ||
          storedStatus === 'LEGACY_JKL' ||
          storedStatus === 'ERROR' ||
          storedStatus === 'UNCHECKED'
        ) {
          healthStatus = storedStatus as JdLinkHealthStatus;
        } else if (!extractJdConvertibleUrl(url)) {
          healthStatus = 'LEGACY_JKL';
        } else {
          healthStatus = 'UNCHECKED';
        }
        healthMessage =
          typeof pl?.healthMessage === 'string' ? pl.healthMessage : null;
        lastCheckedAt =
          typeof pl?.lastCheckedAt === 'string' ? pl.lastCheckedAt : null;

        if (healthStatus === 'OK') jdHealth.ok += 1;
        else if (healthStatus === 'OFF_SHELF') jdHealth.offShelf += 1;
        else if (healthStatus === 'LEGACY_JKL') jdHealth.legacyJkl += 1;
        else if (healthStatus === 'ERROR') jdHealth.error += 1;
        else jdHealth.unchecked += 1;
      }

      return {
        ingredientId: ing.id,
        name: ing.name,
        brand: ing.brand ?? null,
        productModel: ing.productModel ?? null,
        platform,
        hasUrl,
        isJdPermanentUrl,
        healthStatus,
        healthMessage,
        lastCheckedAt,
      };
    });

    return {
      jdUnion: {
        configured: cfg.configured,
        siteId: cfg.siteId || null,
        unionId: cfg.unionId,
        positionId: cfg.positionId,
      },
      iherb: {
        configured: Boolean(cfg.iherbAffiliateQuery),
      },
      summary: {
        totalDiySupplements: ingredients.length,
        byPlatform,
        jdHealth,
      },
      items,
    };
  }
}
