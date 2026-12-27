# 05 · 在途物流追踪、到货验收入库与退换货闭环

本手册负责**在途快递跟踪、拆箱验收入库、以及 4 类退换货/退款全场景处理**。配合底座 [00-tablet-api-and-wecom.md](00-tablet-api-and-wecom.md) 与手册 `01`、`03` 使用。

---

## 1. 在途物流巡检（每日 09:30 自动执行 / 随时按指令查件）

1. 调用 `GET /staff/purchasing/replenishment?arrival=IN_TRANSIT&pageSize=50` 拉取生产后台全部在途补货单（渠道、单号、商品明细、实付金额、预计送达日期）。
2. 当存在在途单且 USB 平板（设备号从 `~/.sevenkitchen-auto-buy/config.json` 读取）已连接时，使用 `/Users/zhaochen/.sevenkitchen-auto-buy/venv/bin/python` + `uiautomator2` 检查对应平台 App（淘宝 `com.taobao.taobao`、拼多多 `com.xunmeng.pinduoduo`、iHerb `com.iherb.cn`）最新物流节点：
   - 重点提取：**运输中最新节点**、**已到驿站/快递柜（必提完整取件码与站点名）**、**已签收待拆箱验货**、以及**物流异常/滞留/清关拦截**；
   - 如拼多多提示被其他设备顶下线，可直接点页面上的「登录」恢复；
   - **严禁点击确认收货或自动入库**；查完立即切回米家监控画面（`com.xiaomi.smarthome`）；
   - 如平板未连接，明确在报告中注明跳过平板查件，只汇报后台预计送达提醒。
3. **同步更新全流程跟进台账**（`python3 ~/.sevenkitchen-auto-buy/procurement-tracker.py`）：
   - 对每个 `parcel:<补货单ID>` 刷新状态：`ARRIVED_WAIT_PICKUP`（附 `--pickup-code` 与 `--station`）、`DELIVERED_WAIT_UNBOX` 或 `IN_TRANSIT`（均传 `--mark-checked`；已推送取件/拆箱提醒的附 `--mark-reminded`），以便白天每 **6 小时**自动跟进提醒直到拆箱入库（18:00～次日 08:00 静默）。
4. 将巡检结果（合并手册 `01` 的安全库存红/黄灯）写入每日留档 `/Users/zhaochen/.sevenkitchen-auto-buy/patrol_logs/<YYYY-MM-DD>.md`，并通过「七号厨房采购助手」推送：
   - 突出显示：① 已签收 / 到驿站待取件包裹（含取件码，提醒拆箱确认后可回复一键入库）；② 新增安全库存红灯缺口；③ 临近黄灯与在途总览；
   - 若全部正常（无新签收、无待取件、无红灯），发送 **3 行极简平安报**，不打扰用户。

---

## 2. 到货拆箱验收入库（严禁未拆箱自动入库）

仅在用户明确回复已拆箱验货后执行：

1. **数量与品相完全相符**：
   - 找到对应包裹的在途补货单 ID，调用 `POST /staff/purchasing/replenishment/:id/arrive` 完成一键入库（底层会同步按本次实付单价自动更新原料参考价并记入改价流水，响应体返回 `priceChanges`）；
   - 回查该原料最新库存余额与状态，并确认剩余在途单数准确；
   - **必报参考价变动与异常拦截**：若接口返回的 `priceChanges` 非空，在采购助手汇报中明确列出「原料名：原参考价 → 新参考价（变动 %）」；若某项 `status=BLOCKED`（触发 5 倍防呆闸未覆盖），必须标红提醒老板人工核对数量或单位是否录错；
   - 若该包裹属于之前计划的「新补剂到货后切换主力」（如新维 E 到货），顺带提醒用户是否安排旧款耗尽与食谱切换。
2. **拆箱发现少发 / 部分破损 / 称重差异**：
   - 先调 `GET /staff/purchasing/replenishment/:id` 获取各商品明细的 `itemId`，再调 `PATCH /staff/purchasing/replenishment/:id` 传入修改后的 `items: [{ itemId, quantity, unitPrice, unit? }]` 与实付金额 `paidAmount`（该接口不接收顶层备注字段，差异原因记录在汇报和留档中）；
   - 再调用 `POST /staff/purchasing/replenishment/:id/arrive` 仅将完好部分入库；
   - 转入下方「场景 3」跟进退款或补发。

---

## 3. 退换货与退款 4 类标准闭环

> **操作红线**：七号厨房后台单据（作废、改实收、撤销入库、库存调整、补采衔接）由 AI 全流程处理；涉及购物 App 里的**最终点击「提交退款/退货申请」按钮**与资金退回确认，留给用户本人操作（与绝不代付、绝不代点确认收货一致）。

| 场景 | 核对与取证 | 七号厨房后台标准动作 | 补采与后续衔接 |
| :--- | :--- | :--- | :--- |
| **场景 1：商超称重退差 / 单品缺货退款** | 平板核对商超订单退款详情与最终实付净额 | 按手册 `02` 订单识别自动扣减行级退差，报销单填清 `weightRefundAmount`，确保净额一致 | 若缺货影响当日/次日生产，提示立即补买 |
| **场景 2：快递在途取消 / 拒收 / 卖家缺货退款** | 平板核实订单已取消或退款状态（截图/金额留底） | 调用 `POST /staff/purchasing/replenishment/:id/void` **作废该笔在途补货单**，释放虚高的在途数量 | 立刻复查安全库存，如触发红灯立即按手册 `03` 切替代店铺/渠道补采 |
| **场景 3：拆箱少发 / 部分破损（部分退款或补发）** | 核清实际完好数量、破损/短缺数、以及走「部分退款」还是「卖家补发」 | ① 先 `GET /staff/purchasing/replenishment/:id` 取 `itemId`，再 `PATCH /staff/purchasing/replenishment/:id` 按 `items` 数组改为实际完好数与实付额，随后调 `/arrive` 入库；<br>② 若卖家补发且有新单号，可为补发包裹单建一条在途补货单跟踪 | 入库后复核安全库存，如仍低于安全线则提醒补采 |
| **场景 4：已入库后发现变质 / 效期不符 / 退货** | 核清实际退回或报废数量、是否已部分消耗、以及售后退款金额 | ① 若该笔**整单刚入库且未消耗**：先调 `POST /staff/purchasing/replenishment/:id/unarrive` 撤销入库，再调 `/void` 作废；<br>② 若**已部分消耗或仅退其中部分**：走手册 `01` 的 `POST /staff/inventory/adjustments` 记负向扣减（注明「退货扣减」或「质量报损」及单号） | 扣减后立刻核对是否触发安全库存红灯，必要时启动手册 `03` 补采 |

### 退换货收尾汇报要求

每次退换货后台处理完成后，向用户清晰回报 4 件事：
1. 已完成的后台动作（作废单号 / 修正实收 / 撤销入库 / 扣减库存量）；
2. 扣减或作废后的最新库存余额与是否触发补货红灯；
3. 需要用户在购物 App 确认或点击的售后步骤（如有）；
4. 如需补买，直接附上原店或替代渠道建议。
