# 订单中心 · 退款可见 + 全额退款停单（2026-12-04）

## 触发

老板在订单中心看到两张舒客的单：

| 单号 | 实付 | 实际发生的事 | 当时卡片显示 |
|---|---|---|---|
| SK20261203-001 | ¥938.59 | 10:49 微信原路**全额**退回 | 已付款 · ¥938.59 |
| SK20261204-001 | ¥902.81 | 10:53 微信原路退 ¥91.00（老客户折扣） | 已付款 · ¥902.81 |

两张单都退成功了，卡片都没反应。更危险的是 SK20261203-001 已经全退，
却还停在「采购中」，生产排期就在当天 —— 不处理就会被做出来、寄出去。

## 根因

1. **退款不改订单状态**：微信原路退只写 `order_refund_record` + 一条
   `order_settlement_adjustment`；线下退款登记只写 `order_offline_refund`。
   订单的 `status` / `amount_total` 一个都不动。
   这是有意的：货已发出时钱退了，履约状态仍要继续。
2. **订单中心读模型不读退款**：`OrderCenterService` 只查订单表的
   `status` 和 `amount_total`，于是列表永远「已付款 · 原价」。
3. **详情页的退款判断是死代码**：`staff-orders/detail.vue` 有
   `refundSucceeded ? '已退款'`，但 `GET /admin/orders/:id` 的 DTO
   从来没返回过 `refundStatus` —— 判断永远为 false。

## 决策

### 1. 退款金额由后端读模型算，前端只负责显示

`OrderCenterItem` 新增四个字段：

| 字段 | 含义 |
|---|---|
| `refundAmount` | 已退（微信 `success = true` + 线下登记未作废） |
| `refundPendingAmount` | 已发起、微信还没回执 |
| `netAmount` | 实收 = 订单金额 − 已退，不小于 0 |
| `refundState` | `NONE` / `PARTIAL` / `FULL` |

口径与财务一致（`finance-income.service.ts` 的退款行），不复用
`order_settlement_adjustment` 里的手工调整 —— 那是记账，不代表钱真的退回。

定制单取 `refund_amount + offline_refund_amount`（只有审核通过才写）；
补剂单 `refund_amount` 发起时就写，必须配 `refund_status = SUCCESS` 才算已退。

员工端（STAFF）金额照旧脱敏：`refundAmount` 置 0、`netAmount` 为 null，
但 `refundState` 保留 —— 员工得知道这单退没退，否则照常做出来发出去。

### 2. 主状态继续显示履约阶段，退款另挂标签

主状态位保持「已付款 / 采购中 / 已发货」：全额退款但货已发出时，
「已退款」会盖住物流状态。退款用红色标签单独标（已全额退款 / 已退 ¥91.00 /
退款处理中），金额写实收 + 小字「原价 · 已退」。

### 3. 全额退款时问一句要不要停单（默认停）

`POST /admin/orders/:id/wechat-refund` 增加可选 `cancelOrder`：

- 钱退满整单、订单还没发出去（不是 SHIPPED / COMPLETED / CANCELLED）→ 取消订单；
- 微信回 `PROCESSING`：停单标记写进 adjustment 的
  `metadata.cancelOnSuccess`，等退款回调成功再停；
- 停单失败只记日志、不抛错（钱已经退了，不能因此把退款报成失败）。

已发货 / 已完成的单永远不取消：钱退了货收不回来，履约状态要留着给顾客看物流。

### 4. 已全额退款的单不能再发货

订单中心里 `canShipItem` / `canMergeItem` 增加 `!isFullyRefunded(item)`：
钱退完了还发出去，等于白送一单。兜的是「退款时没勾停单」的历史单。

## 涉及面

| 端 | 文件 |
|---|---|
| 后端 | `order-center.service.ts`、`wechat-payment.service.ts`、`wechat-pay.controller.ts`、`wechat-refund.dto.ts`、`admin.controller.ts`（DTO 补 `refundStatus`） |
| 小程序 | `staff-order-center/index.vue`、`staff-orders/detail.vue`、`api/orders.ts` |
| 后台 | `OrderCenter/index.vue`、`api/orderCenter.ts` |

## 已知限制（本次不做）

- **同一张单只能线上退款一次**：`createRefund` 只要存在成功记录就返回
  `reused`。部分退款后想再退剩下的，目前走不通（前端已用
  `canAdminRefund` 把按钮藏掉，不会误报成功）。
- **已部分退款的单没有停单入口**：退款按钮在退过款后就隐藏，小程序里
  也没有独立的「取消订单」按钮。要停这种单只能去后台。
