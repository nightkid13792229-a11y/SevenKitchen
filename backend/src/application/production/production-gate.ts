import { BadRequestException } from '@nestjs/common';

export interface PurchaseGateList {
  id: string;
  status: string;
  /** 试吃装自动/主动备货采购单不参与常规鲜食排产门禁 */
  sourceTastingPackPlanId?: string | null;
  isTastingPackPurchase?: boolean;
}

/**
 * 排产门禁：当天的常规订单需求采购单必须存在且全部完成。
 * 自动排单与手工建批次共用这一处判断，避免两条路宽严不一。
 *
 * 显式排除「试吃装采购」清单（sourceTastingPackPlanId != null），
 * 绝不因试吃备货未买完而卡住当天常规鲜食订单排产。
 */
export function assertPurchaseListsCompleted(
  lists: PurchaseGateList[],
  dateLabel: string,
): void {
  const regularLists = lists.filter(
    (list) => !list.sourceTastingPackPlanId && !list.isTastingPackPurchase,
  );

  if (regularLists.length === 0) {
    throw new BadRequestException(`请先生成 ${dateLabel} 的采购清单`);
  }

  const pending = regularLists.filter((list) => list.status !== 'COMPLETED');
  if (pending.length > 0) {
    throw new BadRequestException(
      `请先完成 ${dateLabel} 的采购任务后再排产（还有 ${pending.length} 张未完成）`,
    );
  }
}
