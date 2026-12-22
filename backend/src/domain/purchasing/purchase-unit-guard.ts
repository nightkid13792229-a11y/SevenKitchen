/**
 * 采购数量的单位门禁（2026-11-11）。
 *
 * ## 为什么需要
 *
 * 采购记录的基准数量 = `数量 × 商品换算倍数`。这个公式本身没错，但它**默认**
 * "这行写的数量就是商品的那个单位"。识别结果页以前给了一份自己的单位清单
 * （袋/盒/份/包/瓶/个/组/罐），员工把「3 份」写进去、匹配的却是「1 箱 = 5000 克」
 * 的商品时，系统会老老实实算成 3 × 5000 = 15000 克 —— 差 10 倍，且不报错。
 *
 * 所以乘之前必须先问一句：这行写的单位和商品的单位是不是同一个。
 * 认不出、对不上，一律拦住并说清楚怎么办，不许静默替换。
 */

export type PurchaseUnitMismatchReason =
  | 'UNIT_MISSING'
  | 'UNIT_NOT_MATCH';

export type PurchaseUnitCheck =
  | { ok: true }
  | { ok: false; reason: PurchaseUnitMismatchReason };

const normalize = (value: unknown): string =>
  String(value ?? '')
    .trim()
    .replace(/[\s\u3000]+/g, '')
    .toLowerCase();

/**
 * 这行的数量单位能不能按商品的倍数折算。
 *
 * - 商品没有采购单位：放行（老数据；调用方会退回"只有倍数"的口径）；
 * - 这行没写单位：商品按单件包装卖（份/盒/袋…）才放行，按商品单位理解；
 *   商品按整件卖（箱/提/桶/组/件）时拒绝 —— 「1箱」和「1件」差一层，
 *   以前放行会把「买了 1 件」静默算成「1 箱」（2026-11-14 加）。
 * - 两边写法一致（忽略大小写/空格）：放行；
 * - 其余：拒绝。
 */
export function checkQuantityUnitMatches(input: {
  lineUnit: string | null | undefined;
  skuPurchaseUnit: string | null | undefined;
  /** 商品的采购单位是不是整件单位（箱/提/桶/组/件） */
  skuUnitIsMultipack?: boolean;
}): PurchaseUnitCheck {
  const lineUnit = normalize(input.lineUnit);
  const skuUnit = normalize(input.skuPurchaseUnit);

  if (!skuUnit) return { ok: true };
  if (!lineUnit) {
    return input.skuUnitIsMultipack
      ? { ok: false, reason: 'UNIT_MISSING' }
      : { ok: true };
  }
  if (lineUnit === skuUnit) return { ok: true };
  return { ok: false, reason: 'UNIT_NOT_MATCH' };
}

/** 给员工看的说明：说清"这行写的是什么、商品是按什么买的、可以怎么办" */
export function describeQuantityUnitMismatch(input: {
  lineName: string;
  lineUnit: string;
  skuPurchaseUnit: string;
}): string {
  return (
    `「${input.lineName}」这行写的是「${input.lineUnit}」，` +
    `商品是按「${input.skuPurchaseUnit}」买的：` +
    `请把单位改成「${input.skuPurchaseUnit}」，或换一个按「${input.lineUnit}」卖的商品`
  );
}

/** 这行没写单位、商品又是整件：让员工先确认买的是几箱/几提 */
export function describeQuantityUnitMissing(input: {
  lineName: string;
  skuPurchaseUnit: string;
}): string {
  return (
    `「${input.lineName}」这行没写按什么卖，商品是按「${input.skuPurchaseUnit}」买的：` +
    `请先把数量单位填成「${input.skuPurchaseUnit}」，确认买几${input.skuPurchaseUnit}再生成`
  );
}

/**
 * 单层原料（补剂 SUPPLEMENT / 包材 PACKAGING）本身不建采购 SKU，
 * 直接使用原料档案自带的采购单位与换算倍数（2026-12-22）。
 */
export function isSingleLayerIngredientType(
  type: string | null | undefined,
): boolean {
  const normalized = String(type ?? '').trim().toUpperCase();
  return normalized === 'SUPPLEMENT' || normalized === 'PACKAGING';
}

export type SingleLayerUnitResolution =
  | { ok: true; unit: string; ratio: number }
  | { ok: false; message: string };

const BASE_WEIGHT_RATIOS: Record<string, number> = {
  g: 1,
  克: 1,
  kg: 1000,
  公斤: 1000,
  千克: 1000,
  斤: 500,
  两: 50,
};

const BASE_VOLUME_RATIOS: Record<string, number> = {
  ml: 1,
  毫升: 1,
  l: 1000,
  升: 1000,
};

/**
 * 解析单层原料（补剂/包材）的采购行单位与换算倍数：
 *  1) 单位为空或占位「件」：按原料采购单位折算；
 *  2) 单位匹配原料采购单位（瓶/罐/组/份…）：按原料 purchaseToBaseRatio 折算；
 *  3) 单位匹配原料基准/展示单位（粒/片/滴/个/张/g/ml…或克/公斤/毫升）：按直接基准单位折算；
 *  4) 其他不认识的单位：直接拦截并给出明确提示。
 */
export function resolveSingleLayerLineUnitAndRatio(input: {
  lineName: string;
  lineUnit: string | null | undefined;
  purchaseUnit: string | null | undefined;
  purchaseToBaseRatio: number | null | undefined;
  baseUnit: string | null | undefined;
  displayUnit?: string | null | undefined;
}): SingleLayerUnitResolution {
  const rawLineUnit = String(input.lineUnit ?? '').trim();
  const purchaseUnit = String(input.purchaseUnit ?? '').trim();
  const displayUnit = String(input.displayUnit ?? '').trim();
  const baseUnit = String(input.baseUnit ?? '').trim().toUpperCase();
  const normLine = normalize(rawLineUnit);
  const normPurchase = normalize(purchaseUnit);
  const normDisplay = normalize(displayUnit);
  const normBase = normalize(baseUnit);

  const archiveRatio = Number(input.purchaseToBaseRatio ?? 0);

  // 空单位或占位「件」跟随档案采购单位
  if (!normLine || normLine === '件') {
    if (purchaseUnit && Number.isFinite(archiveRatio) && archiveRatio > 0) {
      return { ok: true, unit: purchaseUnit, ratio: archiveRatio };
    }
    if (Number.isFinite(archiveRatio) && archiveRatio > 0) {
      return {
        ok: true,
        unit: displayUnit || baseUnit || '件',
        ratio: archiveRatio,
      };
    }
    return {
      ok: false,
      message: `「${input.lineName}」缺少采购换算比例，请先在原料档案补全换算倍数`,
    };
  }

  // 1. 匹配档案采购单位（瓶/罐/组/份…）
  if (normPurchase && normLine === normPurchase) {
    if (!Number.isFinite(archiveRatio) || archiveRatio <= 0) {
      return {
        ok: false,
        message: `「${input.lineName}」缺少采购换算比例，请先在原料档案补全换算倍数`,
      };
    }
    return { ok: true, unit: rawLineUnit, ratio: archiveRatio };
  }

  // 2. 匹配展示单位或基准单位（粒/片/滴/个/张/pcs/g/ml…）
  if (
    (normDisplay && normLine === normDisplay) ||
    (normBase && normLine === normBase)
  ) {
    return { ok: true, unit: rawLineUnit, ratio: 1 };
  }

  if (baseUnit === 'G' && normLine in BASE_WEIGHT_RATIOS) {
    return { ok: true, unit: rawLineUnit, ratio: BASE_WEIGHT_RATIOS[normLine] };
  }

  if (baseUnit === 'ML' && normLine in BASE_VOLUME_RATIOS) {
    return { ok: true, unit: rawLineUnit, ratio: BASE_VOLUME_RATIOS[normLine] };
  }

  // 没有配置采购单位的老数据：有有效倍数则放行
  if (!normPurchase && Number.isFinite(archiveRatio) && archiveRatio > 0) {
    return { ok: true, unit: rawLineUnit, ratio: archiveRatio };
  }

  return {
    ok: false,
    message: describeQuantityUnitMismatch({
      lineName: input.lineName,
      lineUnit: rawLineUnit,
      skuPurchaseUnit: purchaseUnit || displayUnit || baseUnit || '件',
    }),
  };
}
