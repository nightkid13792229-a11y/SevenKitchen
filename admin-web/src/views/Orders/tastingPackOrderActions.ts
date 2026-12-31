/**
 * 试吃装订单后台操作按钮权限与状态矩阵（纯函数真源，供 Orders/Detail.vue 与行为测试共用）。
 */
export function canShowTastingDirectReship(params: {
  isAdmin: boolean;
  orderType?: string | null;
  orderStatus?: string | null;
  shippedAt?: string | Date | null;
}): boolean {
  return (
    params.isAdmin &&
    params.orderType === 'TASTING_PACK' &&
    Boolean(params.shippedAt) &&
    (params.orderStatus === 'SHIPPED' || params.orderStatus === 'COMPLETED')
  );
}

export function canShowTastingAftersaleReship(params: {
  isAdmin: boolean;
  orderType?: string | null;
  orderStatus?: string | null;
  aftersaleType?: string | null;
  shippedAt?: string | Date | null;
}): boolean {
  if (params.orderType !== 'TASTING_PACK') return false;
  if (params.orderStatus !== 'AFTERSALE') return false;
  if (!params.shippedAt) return false;
  // 后端 resolveAftersale 规定：REFUND 类售后仅管理员可审核处理，员工点击会报 403
  if (params.aftersaleType === 'REFUND' && !params.isAdmin) return false;
  return true;
}

export function canAdminCancelInProductionStage(params: {
  isAdmin: boolean;
  orderType?: string | null;
  orderStatus?: string | null;
}): boolean {
  if (!params.isAdmin) return false;
  if (params.orderType !== 'TASTING_PACK') return false;
  return (
    params.orderStatus === 'PURCHASING' ||
    params.orderStatus === 'IN_PRODUCTION' ||
    params.orderStatus === 'FREEZING'
  );
}
