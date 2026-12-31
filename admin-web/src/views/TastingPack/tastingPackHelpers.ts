export interface PricingUnavailableSummary {
  tagLabel: string;
  helperText: string;
  isUnpublished: boolean;
}

/**
 * 区分后台试吃装算价失败是「关联食谱已下架」还是「运费模板等系统计算故障」，避免错误文案误导运营。
 */
export function describePricingUnavailable(
  pricingError?: string | null,
): PricingUnavailableSummary {
  const msg = String(pricingError || '');
  const isUnpublished =
    msg.includes('已公开') ||
    msg.includes('下架') ||
    msg.includes('PUBLIC') ||
    msg.includes('不存在');
  if (isUnpublished) {
    return {
      tagLabel: '关联食谱已下架',
      helperText: '顾客货架已自动隐藏，请点编辑替换食谱',
      isUnpublished: true,
    };
  }
  return {
    tagLabel: '暂无法核算售价',
    helperText: '请检查运费模板或成本配置后刷新重试',
    isUnpublished: false,
  };
}

export interface SelectedRecipeCardItem {
  recipeId: string;
  name: string;
  coverImageUrl: string | null;
  isUnavailable: boolean;
}

/**
 * 组装编辑抽屉里已选食谱卡片；若某道食谱已下架不在 PUBLIC 下拉列表中，
 * 回退展示商品项里保留的快照菜名并标记 isUnavailable=true，方便运营一眼识别要替换哪道菜。
 */
export function buildSelectedRecipeCards(params: {
  selectedRecipeIds: string[];
  publicRecipesById: Map<
    string,
    { name?: string | null; coverImageUrl?: string | null }
  >;
  snapshotItemsById: Map<
    string,
    { name?: string | null; coverImageUrl?: string | null }
  >;
}): SelectedRecipeCardItem[] {
  return params.selectedRecipeIds.map((recipeId) => {
    const live = params.publicRecipesById.get(recipeId);
    if (live) {
      return {
        recipeId,
        name: live.name || recipeId,
        coverImageUrl: live.coverImageUrl || null,
        isUnavailable: false,
      };
    }
    const snap = params.snapshotItemsById.get(recipeId);
    return {
      recipeId,
      name: snap?.name || recipeId,
      coverImageUrl: snap?.coverImageUrl || null,
      isUnavailable: true,
    };
  });
}

/**
 * 单调递增请求序号守卫：忽略乱序返回的旧算价响应，避免快速增减食谱时价格闪跳。
 */
export function createLatestRequestGuard() {
  let latestSeq = 0;
  return {
    next(): number {
      latestSeq += 1;
      return latestSeq;
    },
    isLatest(seq: number): boolean {
      return seq === latestSeq;
    },
  };
}
