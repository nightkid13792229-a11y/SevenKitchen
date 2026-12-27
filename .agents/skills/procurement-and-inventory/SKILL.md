---
name: procurement-and-inventory
description: >-
  SevenKitchen's single unified skill for end-to-end inventory management, daily fresh procurement,
  multi-channel safety-stock replenishment, supplement market selection & procurement SKU onboarding for existing ingredients, in-transit
  logistics tracking, unboxing-confirmed inbound receiving, outbound/stocktake adjustments, returns/refunds,
  reimbursement, and non-inventory daily operating procurement & finance bookkeeping
  (例如「帮我生成今天的日采清单」「按我勾的食材帮我加购」「帮我核实盒马订单并提交报销」
  「看看哪些原料触发安全库存预警」「帮我制定补货计划并加购/收藏」「我已经下单了，帮我记在途」「查一下在途快递」
  「某某包裹到了帮我验收入库」「某原料退货/报损/领用出库」「给狗补铜/维E用哪种形态」「帮我选一款低剂量藻油或维E」
  「把这款新补剂选品对比一下」「给已有原料换品牌建采购商品」「做一次动态安全库存复盘」
  「买了一台设备怎么记采购和记账」「帮我把新买的封口机/软件会员/水电费记一笔」「帮我梳理和整理财务支出类别」).
---

# 七号厨房 · 库存、采购与补剂选品全闭环

本技能是七号厨房**唯一**的库存管理、多渠道采购、补剂选品排雷比价、在途追踪、退换货与出入库统一体系。**标准原料（`FOOD` / `SUPPLEMENT` / `PACKAGING`）的新增、编辑、健康巡检、营养档案、过敏原、等价组与提案提交由独立的 [ingredient-lifecycle](../ingredient-lifecycle/SKILL.md) 技能负责**（提交至 Web「原料审核工作台」人工审核）。采用**按需加载**设计：先守住下方红线，再按当前场景只打开对应的 1～2 份子手册执行，避免一次加载全部流程导致串台。

## 1. 场景路由表（按需只读对应子手册）

| 当前要办的事 | 必读子手册 | 常用配合 |
| :--- | :--- | :--- |
| 库存预警巡检、动态安全库存复盘、厨房领用/报损出库、周期盘点、开关切换 | [01-inventory-alert-and-outbound.md](references/01-inventory-alert-and-outbound.md) | 底座 `00` |
| 当日生产订单的商超当日达买菜（山姆/盒马/永辉/沃尔玛比价加购、称重退差、入库、报销） | [02-daily-fresh-procurement.md](references/02-daily-fresh-procurement.md) | 底座 `00` |
| 触及安全库存的多渠道备货（先查商超能否当日达、淘宝/拼多多/iHerb 选品加购收藏、按包裹记在途） | [03-multi-channel-replenishment.md](references/03-multi-channel-replenishment.md) | 底座 `00`、`01` |
| 已有原料换品牌建采购商品 SKU、补剂选品排雷比价与抓图（后续新建/编辑标准原料提案交 `ingredient-lifecycle`） | [04-ingredient-and-sku-onboarding.md](references/04-ingredient-and-sku-onboarding.md) | `scripts/`、底座 `00`、`ingredient-lifecycle` |
| 查在途快递节点与取件码、到货拆箱验收入库、4 类退换货与退款闭环 | [05-logistics-receiving-and-returns.md](references/05-logistics-receiving-and-returns.md) | 底座 `00`、`01` |
| 非原料日常运营采购（设备/厨具、软件/云服务会员、水电宽带、办公杂项）、财务记一笔/固定费用、支出类别治理 | [06-non-inventory-operating-procurement.md](references/06-non-inventory-operating-procurement.md) | 底座 `00` |
| 平板操控避坑、App 包名、后台官方接口速查、企业微信「采购助手」中继、本地记忆库 | [00-tablet-api-and-wecom.md](references/00-tablet-api-and-wecom.md) | — |

> **分工原则**：
> - USB 直连安卓平板（`vivo Pad5 Pro`）负责各购物 App 实时查货、比价、加购物车/选款式收藏、核单查物流与退差；
> - 电脑端负责生产后台只读分析、官方接口写入、管理后台建档核验、每日留档与汇报；
> - 微信推送统一走独立的 **「七号厨房采购助手」**（读取本机 `~/.sevenkitchen-auto-buy/config.json`，经 `1.14.3.2` 中继发送），**绝不**与「发货助手」混用。

## 2. 全链路 7 条硬性底线（任何场景不可违背）

1. **绝不代付、绝不代点确认收货、绝不代提交售后退款**：只加购物车/收藏、核对信息并处理七号厨房后台单据；所有购物 App 里的结算、付款、支付/登录密码、选送达时段、确认收货、最终点击提交退货/退款按钮，一律留给用户本人操作（仅**平板锁屏解锁**已授权由本机 `pad_ctl.py` 自动完成）。
2. **绝不未拆箱自动入库**：物流显示「已签收」或「到驿站」只能提醒取件验货；**必须等用户实际拆箱确认数量完好后**，再调用正式入库接口（少发/破损先修正实收再入库）。
3. **绝不破坏原购物车**：绝不清空或删除用户原购物车商品；日采加购前先取消勾选原商品，只勾选本次采购商品；同名商品数量叠加时必须调回本次应买数量。
4. **宠物鲜食原料安全红线**：肉类/鱼类必须原切、原味、优先冰鲜，严禁腌制/调理/薄盐/调味/含添加剂；坚果籽类必须 100% 原味无盐无油；补剂严格排查木糖醇/人工甜味剂/甜菊糖/柑橘柠檬甜橙精油/葡萄籽油/肠溶衣/多余复方维生素。
5. **严禁直接改库**：所有建档、补货、入库、撤销、作废、库存调整、等价组、报销以及财务记账/类别整理操作一律走官方 HTTP 接口或生产管理后台流程；涉及新建标准原料、改等价组、大额退货扣库存、批量改安全库存或批量调整财务类别前，先给清单由用户确认。
6. **凭据与隐私安全**：账号、密码、企业微信密钥、平板锁屏码仅存于仓库外 `~/.sevenkitchen-auto-buy/config.json`（权限 `0600`），严禁写入仓库文件、拼入命令行参数或回显到对话。
7. **平板收尾复原**：每次操作完平板，清理留在平板的临时图片并**切回米家监控画面**（`com.xiaomi.smarthome`）。

## 3. 自动化节拍与留档位置

- **每日 08:00**（`daily-fresh-procurement-0800`）：经轻量脚本预检当日生产日采需求（自动排除今日已建单/已完成，无单静默跳过、零额度消耗；有单唤醒执行手册 `02` 并在台账登记 1 小时后自动核单）。
- **每日 09:30**（`daily-stock-logistics-patrol`）：经轻量脚本预检在途包裹与安全库存红/黄灯；平稳期（零在途且零预警）直接由脚本写留档并发 3 行平安报、零模型消耗；有在途或预警则唤醒执行手册 `01` + `05` 并同步更新台账。
- **每日 08:15～17:45 每 30 分钟**（`procurement-followup-tracker`，**18:00～次日 08:00 静默免打扰**）：同步后台与本机「采购全流程跟进台账」，自动发现白天新增日采需求/新红灯缺口并全程推进至入库报销结案：
  - **商超日采**：加购完成 **1 小时后**自动核查商超订单（无需老板回复“已付款”）——已送达直接核单称重退差入库提报销，并在满足授权条件（助手核过原图与称重退差、无未说明差额且实报 ≤ ¥500）时自动审批通过并结案；已付款配送中则每 **30 分钟**静默复查直到送达；未付款则提醒付款并每 **30 分钟**跟进一次。
  - **线上补货 / 待取件 / 待拆箱**：未答复或未入库项每 **6 小时**自动跟进/轻提醒一次（仅限 08:00～18:00；纯等待老板确认或取件拆箱的提醒由轻量脚本直发、零额度消耗；已加购待付款项到期先核查平台订单看是否已付款）。
- **每月 1 日与 15 日 10:00**（`biweekly-dynamic-safety-stock-review`）：执行手册 `01` 动态安全库存复盘（按单个原料逐一拉取流水，防 200 条截断），输出调高/调低建议表供用户确认。
- **每分钟轻量监听**（`purchasing-wecom-inbox-listener`）：监听企业微信「七号厨房采购助手」安全收件箱并上报电脑在线心跳；无新消息零额度消耗，有老板消息（含免打扰时段老板主动发消息）自动送入当日采购会话按路由表处理、同步更新跟进台账并回复微信。
- **巡检与复盘留档目录**：`/Users/zhaochen/.sevenkitchen-auto-buy/patrol_logs/`；**经验记忆库**：`/Users/zhaochen/.sevenkitchen-auto-buy/memory.json`；**全流程跟进台账**：`/Users/zhaochen/.sevenkitchen-auto-buy/procurement-tracker.json`（统一经 `python3 /Users/zhaochen/.sevenkitchen-auto-buy/procurement-tracker.py` 读写）。
