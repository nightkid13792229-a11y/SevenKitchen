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

export type TaobaoLinkHealthStatus =
  | 'OK'
  | 'EXPIRING_SOON'
  | 'EXPIRED'
  | 'UNKNOWN';

export type IherbLinkHealthStatus =
  | 'OK'
  | 'OFF_SHELF'
  | 'CHECK_BLOCKED'
  | 'ERROR'
  | 'UNCHECKED';

export type ImageHealthStatus = 'OK' | 'MISSING' | 'BROKEN';

export interface TaobaoExpiryEvaluation {
  healthStatus: TaobaoLinkHealthStatus;
  healthMessage: string | null;
  ageDays: number | null;
  updatedAt: string | null;
}

export interface UrlReachabilityResult {
  status: IherbLinkHealthStatus;
  httpStatus: number | null;
  message: string | null;
}

export interface FullAffiliatePatrolOptions {
  checkJd?: boolean;
  checkIherb?: boolean;
  checkImages?: boolean;
  taobaoWarnDays?: number;
  taobaoExpireDays?: number;
  spacingMs?: number;
  now?: Date;
}

export interface FullAffiliatePatrolReport {
  checkedAt: string;
  totalDiySupplements: number;
  actionRequiredCount: number;
  byPlatform: Record<string, number>;
  jd: {
    checkedLive: boolean;
    total: number;
    okCount: number;
    offShelfCount: number;
    legacyJklCount: number;
    errorCount: number;
    uncheckedCount: number;
    issues: Array<{
      ingredientId: string;
      name: string;
      brand: string | null;
      productModel: string | null;
      healthStatus: JdLinkHealthStatus;
      healthMessage: string | null;
    }>;
  };
  taobao: {
    total: number;
    warnDays: number;
    expireDays: number;
    okCount: number;
    expiringSoonCount: number;
    expiredCount: number;
    unknownCount: number;
    items: Array<{
      ingredientId: string;
      name: string;
      brand: string | null;
      productModel: string | null;
      ageDays: number | null;
      updatedAt: string | null;
      healthStatus: TaobaoLinkHealthStatus;
      healthMessage: string | null;
    }>;
  };
  iherb: {
    checkedLive: boolean;
    total: number;
    okCount: number;
    offShelfCount: number;
    checkBlockedCount: number;
    errorCount: number;
    uncheckedCount: number;
    items: Array<{
      ingredientId: string;
      name: string;
      brand: string | null;
      productModel: string | null;
      url: string;
      httpStatus: number | null;
      healthStatus: IherbLinkHealthStatus;
      healthMessage: string | null;
    }>;
  };
  images: {
    checkedLive: boolean;
    totalChecked: number;
    supplementCount: number;
    foodRecommendedCount: number;
    okCount: number;
    missingCount: number;
    brokenCount: number;
    issues: Array<{
      targetType: 'SUPPLEMENT' | 'FOOD_RECOMMENDED';
      id: string;
      name: string;
      brand: string | null;
      imageUrl: string | null;
      status: ImageHealthStatus;
      httpStatus: number | null;
      message: string | null;
    }>;
  };
  upgradeCandidates: {
    taobaoCount: number;
    iherbCount: number;
    items: Array<{
      ingredientId: string;
      name: string;
      brand: string | null;
      productModel: string | null;
      platform: 'TAOBAO' | 'IHERB';
      ageDays: number | null;
    }>;
  };
}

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
    taobaoHealth: {
      ok: number;
      expiringSoon: number;
      expired: number;
      unknown: number;
    };
    iherbHealth: {
      ok: number;
      offShelf: number;
      checkBlocked: number;
      unchecked: number;
      error: number;
    };
    missingImageCount: number;
  };
  items: Array<{
    ingredientId: string;
    name: string;
    brand: string | null;
    productModel: string | null;
    platform: string | null;
    hasUrl: boolean;
    hasImage: boolean;
    isJdPermanentUrl: boolean;
    healthStatus:
      | JdLinkHealthStatus
      | TaobaoLinkHealthStatus
      | IherbLinkHealthStatus
      | null;
    healthMessage: string | null;
    lastCheckedAt: string | null;
    taobaoAgeDays: number | null;
    taobaoUpdatedAt: string | null;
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

const DEFAULT_BROWSER_UA =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

/**
 * 评估淘宝联盟淘口令的时效状态（通常约 30 天失效；默认满 25 天提前预警）
 */
export function evaluateTaobaoLinkExpiry(
  purchaseLink: Record<string, unknown> | null | undefined,
  ingredientUpdatedAt?: Date | string | null,
  now: Date = new Date(),
  warnDays = 25,
  expireDays = 30,
): TaobaoExpiryEvaluation {
  const candidates = [
    purchaseLink?.taobaoUpdatedAt,
    purchaseLink?.updatedAt,
    purchaseLink?.configuredAt,
    ingredientUpdatedAt,
  ];
  let anchor: Date | null = null;
  for (const raw of candidates) {
    if (!raw) continue;
    const parsed = raw instanceof Date ? raw : new Date(String(raw));
    if (!Number.isNaN(parsed.getTime())) {
      anchor = parsed;
      break;
    }
  }

  if (!anchor) {
    return {
      healthStatus: 'UNKNOWN',
      healthMessage: '缺少淘口令更新时间，建议人工抽查是否有效',
      ageDays: null,
      updatedAt: null,
    };
  }

  const diffMs = Math.max(0, now.getTime() - anchor.getTime());
  const ageDays = Math.floor(diffMs / (24 * 60 * 60 * 1000));
  const updatedAt = anchor.toISOString();

  if (ageDays >= expireDays) {
    return {
      healthStatus: 'EXPIRED',
      healthMessage: `淘口令已满 ${ageDays} 天（超过 ${expireDays} 天有效期），大概率已失效，请尽快在淘宝联盟刷新淘口令`,
      ageDays,
      updatedAt,
    };
  }
  if (ageDays >= warnDays) {
    const remaining = Math.max(1, expireDays - ageDays);
    return {
      healthStatus: 'EXPIRING_SOON',
      healthMessage: `淘口令已使用 ${ageDays} 天（预计约 ${remaining} 天后到期），建议提前在淘宝联盟刷新`,
      ageDays,
      updatedAt,
    };
  }
  return {
    healthStatus: 'OK',
    healthMessage: null,
    ageDays,
    updatedAt,
  };
}

/**
 * 温和探测外部网页或商品图是否可访问（先 HEAD，405/403/501 时退回小字节范围 GET；
 * 区分真实 404/410 下架与目标站点防爬拦截 403/429/503，避免误报）
 */
export async function probeUrlReachability(
  url: string,
  options?: { timeoutMs?: number; expectImage?: boolean },
): Promise<UrlReachabilityResult> {
  const trimmed = String(url || '').trim();
  if (!trimmed || !/^https?:\/\//i.test(trimmed)) {
    return {
      status: 'ERROR',
      httpStatus: null,
      message: '链接格式无效',
    };
  }

  const timeoutMs = options?.timeoutMs ?? 10000;
  const headers: Record<string, string> = {
    'User-Agent': DEFAULT_BROWSER_UA,
    Accept: options?.expectImage
      ? 'image/avif,image/webp,image/apng,image/*,*/*;q=0.8'
      : 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
    'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.8',
  };

  const classify = (
    status: number,
    contentType: string | null,
  ): UrlReachabilityResult => {
    if (status >= 200 && status < 400) {
      if (
        options?.expectImage &&
        contentType &&
        !/^image\//i.test(contentType) &&
        !/octet-stream/i.test(contentType)
      ) {
        return {
          status: 'OFF_SHELF',
          httpStatus: status,
          message: `图片链接返回了非图片内容（${contentType}）`,
        };
      }
      return { status: 'OK', httpStatus: status, message: null };
    }
    if (status === 404 || status === 410) {
      return {
        status: 'OFF_SHELF',
        httpStatus: status,
        message: options?.expectImage
          ? `商品图片失效（HTTP ${status}）`
          : `商品页不存在或已下架（HTTP ${status}）`,
      };
    }
    if (status === 403 || status === 429 || status === 503) {
      return {
        status: 'CHECK_BLOCKED',
        httpStatus: status,
        message: options?.expectImage
          ? `图片访问受限（HTTP ${status}）`
          : `目标站点限制服务器自动探测（HTTP ${status}），建议人工抽查确认`,
      };
    }
    return {
      status: 'ERROR',
      httpStatus: status,
      message: `访问异常（HTTP ${status}）`,
    };
  };

  try {
    let res = await fetch(trimmed, {
      method: 'HEAD',
      headers,
      redirect: 'follow',
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (res.status === 405 || res.status === 403 || res.status === 501) {
      res = await fetch(trimmed, {
        method: 'GET',
        headers: {
          ...headers,
          Range: 'bytes=0-1023',
        },
        redirect: 'follow',
        signal: AbortSignal.timeout(timeoutMs),
      });
    }
    const contentType = res.headers?.get?.('content-type') ?? null;
    return classify(res.status, contentType);
  } catch (err) {
    return {
      status: 'ERROR',
      httpStatus: null,
      message:
        err instanceof Error ? `网络请求失败：${err.message}` : '网络请求失败',
    };
  }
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
   * 每周一全量 DIY 推广健康巡检（北京时间每周一上午 09:45，紧跟 09:30 京东巡检后、10:00 周报前）
   * 巡检：淘宝淘口令到期预警 + iHerb 页面可达性 + 全库 DIY 商品主图
   */
  @Cron('0 45 9 * * 1', { timeZone: 'Asia/Shanghai' })
  async runScheduledWeeklyFullPatrol(): Promise<void> {
    try {
      const report = await this.runFullDiyAffiliatePatrol({
        checkJd: false,
        checkIherb: true,
        checkImages: true,
      });
      this.logger.log(
        `[DIY周巡检] 完成：待处理 ${report.actionRequiredCount} 项 | 淘宝将到期/过期 ${report.taobao.expiringSoonCount + report.taobao.expiredCount} | iHerb 下架 ${report.iherb.offShelfCount} | 主图异常 ${report.images.missingCount + report.images.brokenCount}`,
      );
    } catch (error) {
      this.logger.error(
        `[DIY周巡检] 定时执行失败: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  /**
   * 第一阶段全量 DIY 推广巡检：
   * 1. 京东联盟长期链接在售状态（可选实时复查或读取最新每日巡检结果）
   * 2. 淘宝联盟淘口令 25 天到期预警 / 30 天过期检测（自动写回健康态）
   * 3. iHerb 商品页温和可达性检测（区分真实 404 下架与防爬限制，自动写回健康态）
   * 4. 全量 DIY 补剂主图 + 推荐食材主图可达性检测
   * 5. 输出非京东（淘宝/iHerb）月度跨平台升级候选项清单
   */
  async runFullDiyAffiliatePatrol(
    options?: FullAffiliatePatrolOptions,
  ): Promise<FullAffiliatePatrolReport> {
    const now = options?.now ?? new Date();
    const checkedAt = now.toISOString();
    const checkJd = options?.checkJd ?? true;
    const checkIherb = options?.checkIherb ?? true;
    const checkImages = options?.checkImages ?? true;
    const taobaoWarnDays = options?.taobaoWarnDays ?? 25;
    const taobaoExpireDays = options?.taobaoExpireDays ?? 30;
    const spacingMs = options?.spacingMs ?? 250;

    let jdSummary: JdHealthCheckSummary | null = null;
    if (checkJd && this.getConfig().configured) {
      jdSummary = await this.checkAllJdLinksHealth({ spacingMs });
    }

    const supplements = await this.prisma.ingredient.findMany({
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
        updatedAt: true,
        recommendedProducts: {
          where: { isActive: true },
          select: { id: true, imageUrl: true },
        },
      },
      orderBy: [{ name: 'asc' }, { brand: 'asc' }],
    });

    const foodRecommended = checkImages
      ? await this.prisma.recommendedProduct.findMany({
          where: {
            isActive: true,
            ingredient: { type: 'FOOD', diyEnabled: true },
          },
          select: {
            id: true,
            name: true,
            brand: true,
            imageUrl: true,
          },
          orderBy: [{ name: 'asc' }],
        })
      : [];

    const byPlatform: Record<string, number> = {};
    const jdIssues: FullAffiliatePatrolReport['jd']['issues'] = [];
    let jdTotal = 0;
    let jdOk = 0;
    let jdOffShelf = 0;
    let jdLegacy = 0;
    let jdError = 0;
    let jdUnchecked = 0;

    const taobaoItems: FullAffiliatePatrolReport['taobao']['items'] = [];
    let tbOk = 0;
    let tbExpiring = 0;
    let tbExpired = 0;
    let tbUnknown = 0;

    const iherbItems: FullAffiliatePatrolReport['iherb']['items'] = [];
    let ihOk = 0;
    let ihOffShelf = 0;
    let ihBlocked = 0;
    let ihError = 0;
    let ihUnchecked = 0;

    const upgradeItems: FullAffiliatePatrolReport['upgradeCandidates']['items'] =
      [];

    let iherbProbeIndex = 0;

    for (const ing of supplements) {
      const props = ((ing.properties as Record<string, any> | null) ??
        {}) as Record<string, any>;
      const pl = (props.purchase_link ?? null) as Record<string, any> | null;
      const platform = pl?.platform
        ? String(pl.platform).trim().toUpperCase()
        : null;
      const url = typeof pl?.url === 'string' ? pl.url.trim() : '';
      const hasUrl = Boolean(url);
      const platKey = hasUrl ? platform || 'OTHER' : 'EMPTY';
      byPlatform[platKey] = (byPlatform[platKey] || 0) + 1;

      if (platform === 'JD' && hasUrl) {
        jdTotal += 1;
        const storedStatus = String(pl?.healthStatus || '')
          .trim()
          .toUpperCase();
        const status: JdLinkHealthStatus =
          storedStatus === 'OK' ||
          storedStatus === 'OFF_SHELF' ||
          storedStatus === 'LEGACY_JKL' ||
          storedStatus === 'ERROR' ||
          storedStatus === 'UNCHECKED'
            ? (storedStatus as JdLinkHealthStatus)
            : !extractJdConvertibleUrl(url)
              ? 'LEGACY_JKL'
              : 'UNCHECKED';
        const message =
          typeof pl?.healthMessage === 'string' ? pl.healthMessage : null;
        if (status === 'OK') jdOk += 1;
        else if (status === 'OFF_SHELF') jdOffShelf += 1;
        else if (status === 'LEGACY_JKL') jdLegacy += 1;
        else if (status === 'ERROR') jdError += 1;
        else jdUnchecked += 1;

        if (status !== 'OK') {
          jdIssues.push({
            ingredientId: ing.id,
            name: ing.name,
            brand: ing.brand ?? null,
            productModel: ing.productModel ?? null,
            healthStatus: status,
            healthMessage: message,
          });
        }
      } else if (platform === 'TAOBAO' && hasUrl) {
        const evalRes = evaluateTaobaoLinkExpiry(
          pl,
          ing.updatedAt,
          now,
          taobaoWarnDays,
          taobaoExpireDays,
        );
        if (evalRes.healthStatus === 'OK') tbOk += 1;
        else if (evalRes.healthStatus === 'EXPIRING_SOON') tbExpiring += 1;
        else if (evalRes.healthStatus === 'EXPIRED') tbExpired += 1;
        else tbUnknown += 1;

        const nextPurchaseLink: Record<string, unknown> = {
          ...pl,
          platform: 'TAOBAO',
          url,
          ...(evalRes.updatedAt ? { taobaoUpdatedAt: evalRes.updatedAt } : {}),
          healthStatus: evalRes.healthStatus,
          healthMessage: evalRes.healthMessage,
          lastCheckedAt: checkedAt,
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

        taobaoItems.push({
          ingredientId: ing.id,
          name: ing.name,
          brand: ing.brand ?? null,
          productModel: ing.productModel ?? null,
          ageDays: evalRes.ageDays,
          updatedAt: evalRes.updatedAt,
          healthStatus: evalRes.healthStatus,
          healthMessage: evalRes.healthMessage,
        });
        upgradeItems.push({
          ingredientId: ing.id,
          name: ing.name,
          brand: ing.brand ?? null,
          productModel: ing.productModel ?? null,
          platform: 'TAOBAO',
          ageDays: evalRes.ageDays,
        });
      } else if (platform === 'IHERB' && hasUrl) {
        let status: IherbLinkHealthStatus = 'UNCHECKED';
        let httpStatus: number | null = null;
        let message: string | null = null;

        if (checkIherb) {
          if (iherbProbeIndex > 0 && spacingMs > 0) {
            await delay(Math.max(spacingMs, 400));
          }
          iherbProbeIndex += 1;
          const probe = await probeUrlReachability(url, { timeoutMs: 10000 });
          status = probe.status;
          httpStatus = probe.httpStatus;
          message = probe.message;

          const nextPurchaseLink: Record<string, unknown> = {
            ...pl,
            platform: 'IHERB',
            url,
            healthStatus: status,
            healthMessage: message,
            lastCheckedAt: checkedAt,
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
        } else {
          const stored = String(pl?.healthStatus || '')
            .trim()
            .toUpperCase();
          if (
            stored === 'OK' ||
            stored === 'OFF_SHELF' ||
            stored === 'CHECK_BLOCKED' ||
            stored === 'ERROR' ||
            stored === 'UNCHECKED'
          ) {
            status = stored as IherbLinkHealthStatus;
          }
          message =
            typeof pl?.healthMessage === 'string' ? pl.healthMessage : null;
        }

        if (status === 'OK') ihOk += 1;
        else if (status === 'OFF_SHELF') ihOffShelf += 1;
        else if (status === 'CHECK_BLOCKED') ihBlocked += 1;
        else if (status === 'ERROR') ihError += 1;
        else ihUnchecked += 1;

        iherbItems.push({
          ingredientId: ing.id,
          name: ing.name,
          brand: ing.brand ?? null,
          productModel: ing.productModel ?? null,
          url,
          httpStatus,
          healthStatus: status,
          healthMessage: message,
        });
        upgradeItems.push({
          ingredientId: ing.id,
          name: ing.name,
          brand: ing.brand ?? null,
          productModel: ing.productModel ?? null,
          platform: 'IHERB',
          ageDays: null,
        });
      }
    }

    // 4. 商品主图巡检（全部 DIY 补剂 + 推荐食材）
    const imageIssues: FullAffiliatePatrolReport['images']['issues'] = [];
    let imgTotal = 0;
    let imgOk = 0;
    let imgMissing = 0;
    let imgBroken = 0;

    if (checkImages) {
      const imageTargets: Array<{
        targetType: 'SUPPLEMENT' | 'FOOD_RECOMMENDED';
        id: string;
        name: string;
        brand: string | null;
        imageUrl: string | null;
      }> = [];

      for (const ing of supplements) {
        const props = ((ing.properties as Record<string, any> | null) ??
          {}) as Record<string, any>;
        const primaryImg =
          (typeof props.image_url === 'string' && props.image_url.trim()) ||
          ing.recommendedProducts.find((p) => p.imageUrl)?.imageUrl?.trim() ||
          null;
        imageTargets.push({
          targetType: 'SUPPLEMENT',
          id: ing.id,
          name: ing.name,
          brand: ing.brand ?? null,
          imageUrl: primaryImg,
        });
      }

      for (const prod of foodRecommended) {
        imageTargets.push({
          targetType: 'FOOD_RECOMMENDED',
          id: prod.id,
          name: prod.name,
          brand: prod.brand ?? null,
          imageUrl: prod.imageUrl?.trim() || null,
        });
      }

      imgTotal = imageTargets.length;
      for (let i = 0; i < imageTargets.length; i++) {
        const t = imageTargets[i];
        if (!t.imageUrl) {
          imgMissing += 1;
          imageIssues.push({
            ...t,
            status: 'MISSING',
            httpStatus: null,
            message: '缺少商品主图',
          });
          continue;
        }
        if (i > 0 && spacingMs > 0) {
          await delay(Math.min(spacingMs, 100));
        }
        const probe = await probeUrlReachability(t.imageUrl, {
          timeoutMs: 8000,
          expectImage: true,
        });
        if (probe.status === 'OK') {
          imgOk += 1;
        } else {
          imgBroken += 1;
          imageIssues.push({
            ...t,
            status: 'BROKEN',
            httpStatus: probe.httpStatus,
            message: probe.message,
          });
        }
      }
    }

    const actionRequiredCount =
      (jdSummary ? jdSummary.offShelfCount : jdOffShelf) +
      (jdSummary ? jdSummary.legacyJklCount : jdLegacy) +
      (jdSummary ? jdSummary.errorCount : jdError) +
      tbExpiring +
      tbExpired +
      ihOffShelf +
      imgMissing +
      imgBroken;

    return {
      checkedAt,
      totalDiySupplements: supplements.length,
      actionRequiredCount,
      byPlatform,
      jd: {
        checkedLive: Boolean(jdSummary),
        total: jdSummary ? jdSummary.totalJdLinks : jdTotal,
        okCount: jdSummary ? jdSummary.okCount : jdOk,
        offShelfCount: jdSummary ? jdSummary.offShelfCount : jdOffShelf,
        legacyJklCount: jdSummary ? jdSummary.legacyJklCount : jdLegacy,
        errorCount: jdSummary ? jdSummary.errorCount : jdError,
        uncheckedCount: jdSummary ? 0 : jdUnchecked,
        issues: jdSummary
          ? jdSummary.items
              .filter((x) => x.healthStatus !== 'OK')
              .map((x) => ({
                ingredientId: x.ingredientId,
                name: x.name,
                brand: x.brand,
                productModel: x.productModel,
                healthStatus: x.healthStatus,
                healthMessage: x.healthMessage,
              }))
          : jdIssues,
      },
      taobao: {
        total: taobaoItems.length,
        warnDays: taobaoWarnDays,
        expireDays: taobaoExpireDays,
        okCount: tbOk,
        expiringSoonCount: tbExpiring,
        expiredCount: tbExpired,
        unknownCount: tbUnknown,
        items: taobaoItems,
      },
      iherb: {
        checkedLive: checkIherb,
        total: iherbItems.length,
        okCount: ihOk,
        offShelfCount: ihOffShelf,
        checkBlockedCount: ihBlocked,
        errorCount: ihError,
        uncheckedCount: ihUnchecked,
        items: iherbItems,
      },
      images: {
        checkedLive: checkImages,
        totalChecked: imgTotal,
        supplementCount: checkImages ? supplements.length : 0,
        foodRecommendedCount: foodRecommended.length,
        okCount: imgOk,
        missingCount: imgMissing,
        brokenCount: imgBroken,
        issues: imageIssues,
      },
      upgradeCandidates: {
        taobaoCount: taobaoItems.length,
        iherbCount: iherbItems.length,
        items: upgradeItems,
      },
    };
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
    const now = new Date();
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
        updatedAt: true,
        recommendedProducts: {
          where: { isActive: true },
          select: { imageUrl: true },
        },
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
    const taobaoHealth = {
      ok: 0,
      expiringSoon: 0,
      expired: 0,
      unknown: 0,
    };
    const iherbHealth = {
      ok: 0,
      offShelf: 0,
      checkBlocked: 0,
      unchecked: 0,
      error: 0,
    };
    let missingImageCount = 0;

    const items = ingredients.map((ing) => {
      const props = ((ing.properties as Record<string, any> | null) ??
        {}) as Record<string, any>;
      const pl = (props.purchase_link ?? null) as Record<string, any> | null;
      const platform = pl?.platform
        ? String(pl.platform).trim().toUpperCase()
        : null;
      const url = typeof pl?.url === 'string' ? pl.url.trim() : '';
      const hasUrl = Boolean(url);
      const hasImage = Boolean(
        (typeof props.image_url === 'string' && props.image_url.trim()) ||
          ing.recommendedProducts.some((p) => Boolean(p.imageUrl?.trim())),
      );
      if (!hasImage) missingImageCount += 1;

      const key = hasUrl ? platform || 'OTHER' : 'EMPTY';
      byPlatform[key] = (byPlatform[key] || 0) + 1;

      const isJdPermanentUrl = isJdPermanentClickUrl(url);
      let healthStatus:
        | JdLinkHealthStatus
        | TaobaoLinkHealthStatus
        | IherbLinkHealthStatus
        | null = null;
      let healthMessage: string | null = null;
      let lastCheckedAt: string | null =
        typeof pl?.lastCheckedAt === 'string' ? pl.lastCheckedAt : null;
      let taobaoAgeDays: number | null = null;
      let taobaoUpdatedAt: string | null = null;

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

        if (healthStatus === 'OK') jdHealth.ok += 1;
        else if (healthStatus === 'OFF_SHELF') jdHealth.offShelf += 1;
        else if (healthStatus === 'LEGACY_JKL') jdHealth.legacyJkl += 1;
        else if (healthStatus === 'ERROR') jdHealth.error += 1;
        else jdHealth.unchecked += 1;
      } else if (platform === 'TAOBAO' && hasUrl) {
        const evalRes = evaluateTaobaoLinkExpiry(pl, ing.updatedAt, now);
        healthStatus = evalRes.healthStatus;
        healthMessage = evalRes.healthMessage;
        taobaoAgeDays = evalRes.ageDays;
        taobaoUpdatedAt = evalRes.updatedAt;

        if (evalRes.healthStatus === 'OK') taobaoHealth.ok += 1;
        else if (evalRes.healthStatus === 'EXPIRING_SOON')
          taobaoHealth.expiringSoon += 1;
        else if (evalRes.healthStatus === 'EXPIRED') taobaoHealth.expired += 1;
        else taobaoHealth.unknown += 1;
      } else if (platform === 'IHERB' && hasUrl) {
        const storedStatus = String(pl?.healthStatus || '').trim().toUpperCase();
        if (
          storedStatus === 'OK' ||
          storedStatus === 'OFF_SHELF' ||
          storedStatus === 'CHECK_BLOCKED' ||
          storedStatus === 'ERROR' ||
          storedStatus === 'UNCHECKED'
        ) {
          healthStatus = storedStatus as IherbLinkHealthStatus;
        } else {
          healthStatus = 'UNCHECKED';
        }
        healthMessage =
          typeof pl?.healthMessage === 'string' ? pl.healthMessage : null;

        if (healthStatus === 'OK') iherbHealth.ok += 1;
        else if (healthStatus === 'OFF_SHELF') iherbHealth.offShelf += 1;
        else if (healthStatus === 'CHECK_BLOCKED')
          iherbHealth.checkBlocked += 1;
        else if (healthStatus === 'ERROR') iherbHealth.error += 1;
        else iherbHealth.unchecked += 1;
      }

      return {
        ingredientId: ing.id,
        name: ing.name,
        brand: ing.brand ?? null,
        productModel: ing.productModel ?? null,
        platform,
        hasUrl,
        hasImage,
        isJdPermanentUrl,
        healthStatus,
        healthMessage,
        lastCheckedAt,
        taobaoAgeDays,
        taobaoUpdatedAt,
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
        taobaoHealth,
        iherbHealth,
        missingImageCount,
      },
      items,
    };
  }
}
