# 管理员内部自用单一键下单与自动完结设计方案

> 日期：2026-12-15
> 状态：设计完稿（已通过 Builder Check 复核与关键业务口径确认，待老板最终签字批准）
> 范围：成品鲜食（`Order`, `type = FRESH_FOOD`）与定制食谱（`CustomRecipeOrder`）—— 小程序管理员一键勾选自用下单 + 后台直达已付款 + 完工/交付自动完结 + 全端「自用」标签与财务/成本口径隔离

---

## 1. 背景与意图（Why）

目前管理员给自家狗狗下成品鲜食或定制食谱时，没有专门的「内部自用单」入口，只能手动绕一圈完成四步操作：
1. 在小程序像普通顾客一样正常下单但不付款；
2. 切到订单中心把订单手动改价为 0 元；
3. 手动点击「确认收款」让订单进入采购/制作流程；
4. 等厨房做完进入急冻后，再手动点「无需发货」结案（定制单则要等交付后确认收货或等 7 天自动完成）。

这不仅操作繁琐，还容易造成两类业务隐患：
- **标签与账务混杂**：自用单缺少独立的显式标识，既容易与「管理员测试单」「对外赠送单（给朋友或老客免费送）」混淆，也容易在订单统计、毛利与客单价口径中造成干扰。
- **尾程冗余手工动作**：自用鲜食不走快递、自用定制食谱交付给自己无需售后观察期，最后一步仍需人工点结案。

本次设计目标是把「给自家狗狗下单」压缩成**勾选即下单、做完/交付即自动完成**的清爽闭环，同时保持真实采购、排产、原料扣减与食材成本记账完整不失真。

---

## 2. 目标、非目标与反目标

### 目标（Goals）
1. **一键生成 0 元已付款自用单**：仅管理员（`role === 'ADMIN'`）在小程序平时下单的结算/确认页可见并勾选「内部自用单」，提交后一步生成 **0 元、已付款** 的自用单，免改价、免手动确认收款、不拉起微信支付；其中成品鲜食免填收货地址、自动标记免发货。
2. **真实履约与排期不走捷径**：
   - 成品鲜食自用单照常选制作日期、进采购单、进厨房排产分装，并如实生成用量快照与扣减原料库存；
   - 定制食谱自用单**照常占用当天的对外接单名额**（老板明确拍板），并照常完成付款后健康档案同步与营养师制作交付流程。
3. **完工 / 交付自动完结**：
   - 成品鲜食自用单在厨房**完成该单全部锅次制作并进入急冻那一刻**，系统自动转为「已完成」，彻底省去手动点「无需发货」；
   - 定制食谱自用单在营养师**交付食谱后**直接自动转为「已完成」，无需等待 7 天售后窗或手动确认收货。
4. **标签醒目、账务干净**：
   - 订单中心（小程序与电脑后台）、详情页与工作台统一挂醒目「自用」标签；
   - 财务收入记 0 元、不计微信手续费，与普通付费单分开统计（不计入付费单数、不拉低客单价，但真实食材采购支出与单均食材成本照常入账）。
5. **与统一订单状态机（需求一）口径一致**：自用单属于 0 元已付款单，未动工（鲜食未进采购 / 定制未开始制作）前管理员可直接取消且不触发退款（定制单同步释放排期名额）；一旦进入采购或制作中即锁死不可取消。

### 非目标（Non-Goals）
- **不覆盖试吃装（`TASTING_PACK` 现货）与补剂（`SupplementOrder`）**：老板已明确聚焦成品鲜食与定制食谱；试吃装与补剂维持现有流程。
- **不替代对外赠送单**：给朋友、老客免费送单继续走原有的「代客下单 / 赠送单（`isGift = true`）」，不与自家「内部自用单」混用。
- **不向普通顾客或员工（`STAFF`）开放**：仅 `ADMIN` 账号可见可用，前后端严格鉴权。
- **暂不在电脑后台新增创建自用单入口（设计方默认判断）**：管理员给自家狗狗下单统一在小程序完成；电脑后台同步完成「自用」标签展示、筛选和统计隔离。
- **不新建专门的「月度自用成本 / 商业毛利汇总报表页」（老板明确拍板）**：本次聚焦每笔自用单详情的真实食材成本展示（去掉 `-100%` 假亏损标红）、财务采购支出照常入账以及订单中心按自用单筛选，不额外扩展新的汇总报表页。
- **不改变厨房正常制作规范与备料拍照流程（设计方默认判断）**：自用鲜食在车间里仍按正常鲜食单合批制作、留痕和扣料，避免现场工人区分两套操作规则出错。

### 反目标（Anti-Goals —— 即使技术可用也算失败的情况）
1. **越权生成 0 元单**：普通顾客或 `STAFF` 通过前端绕过或直接调接口传入自用参数生成 0 元已付款订单。
2. **提前错误完结鲜食单**：厨房刚上传备料照片（`uploadTaskPhotos`）、或一单拆多锅只完工了第一锅，系统就把自用单提前标为「已完成」，导致漏做或漏扣原料库存。
3. **污染财务与经营指标**：自用单被算进财务营收、被扣了微信支付手续费、被算进客单价分母拉低客单价，或者在商业毛利分析里因 0 元收入造成 `-100%` 假亏损告警。
4. **丢失真实食材成本与库存消耗**：因为订单金额为 0 元，导致采购清单算不出原料需求、或厨房完工不扣原料库存、或单均食材成本丢失。
5. **破坏定制单交付幂等与后续可读性**：定制自用单交付后直达 `COMPLETED`，导致工作台提交幂等回放失败、管理员打不开交付食谱、无法售后改稿重交，或误向微信上报 0 元单虚拟发货。

---

## 3. 成品鲜食内部自用单全链路设计

### 3.1 下单入口与前端交互（`miniapp/src/pages/checkout/index.vue`）
- **可见条件**：仅当当前登录用户 `role === 'ADMIN'` **且** 本单为成品鲜食（`!isStockOrder`，即 `type === FRESH_FOOD`；试吃装/现货不展示）时，在结算页顶部显示「内部自用单」开关卡片，**默认关闭**。
- **开启「内部自用单」后的页面联动**：
  1. **收货地址区**：隐藏地址选择卡片，替换为轻量提示条「内部自用免邮寄，无需填写收货地址」；提交前跳过「必须先添加收货地址」校验。
  2. **制作日期区**：保留制作日期选择（按现有早上 6 点切日规则预约，用于采购与排产）；下方「预计发货 / 预计收货」说明改为「厨房制作完工并进入急冻后，订单将自动完成」。
  3. **金额明细区**：保留食谱、狗狗与喂食量核对信息；费用区展示「商品金额 ¥0.00 / 运费 ¥0.00（内部自用）」，可附小字显示原系统估算参考价（划掉或灰显），清楚表明不收费。
  4. **底部提交按钮**：主金额显示 `¥0.00` +「自用」小标，按钮文案变为「提交内部自用单（免支付）」。
  5. **提交后跳转**：后端一步生成已付款自用单，前端**跳过 `/orders/:id/confirm` 与微信支付拉起**，直接跳转至订单详情页并轻提示「内部自用单已生成，等待采购排产」。

### 3.2 后端下单与落库口径
- **权限与类型强校验**：
  - 请求携带 `isSelfUse: true` 时，服务端必须校验当前 JWT 用户 `role === 'ADMIN'`，否则返回 `403 Forbidden`；
  - 必须校验 `type === OrderType.FRESH_FOOD`，若为 `TASTING_PACK` 返回 `400 Bad Request`；
  - 校验制作日期 `targetProductionDate` 合法（按正常鲜食规则），**不再要求 `addressId`**。
- **数据模型与落库字段（`Order`）**：
  - 新增显式布尔列 `isSelfUse`（`@map("is_self_use")`，默认 `false`），与 `noShippingRequired` 区分语义（历史上部分老单可能只有 `noShippingRequired = true` 而无 `isSelfUse`，新自用单两者同时为 `true`）。
  - 金额与成本快照：
    - `amountProduct = 0`、`amountShipping = 0`、`amountTotal = 0`、`totalAmount = 0`；
    - **`pricingBreakdownSnapshot` 必须保留原价格快照中的 `ingredientDetails` 及各项估算成本**（仅在最终应付字段记 0 或在快照元数据中标明自用），确保下游采购清单（`PurchasingService`）、生产配方算料与成本结算（`ProductionCostSettlementService`）完全正常读取原料明细。
  - 收货与支付字段：
    - `addressId = null`、`shippingAddressSnapshot = null`、`noShippingRequired = true`；
    - `status = OrderStatus.PAID`、`paidAt = now`、`paymentStatus = 'PAID'`、`paymentMethod = 'SELF_USE'`（与微信线上支付、线下收款、`RESHIP` 清晰隔离，确保财务侧识别为非线上、0 手续费）。
  - 审计与状态留痕：
    - 写入 `OrderStatusHistory`（记录创建即 `PAID`，`actorType = 'admin'`、`actorId = currentAdminId`、`metadata = { source: 'self_use_checkout' }`）；
    - 写入 `OrderOperationLog`（记录内部自用单创建人与时间）；
    - 标记所用价格快照已消费，防重复提交。

### 3.3 采购、厨房排产与「入急冻即自动完成」机制
- **采购与排产**：订单处于 `PAID` 且拥有完整的 `items`、`dogId`、`targetProductionDate` 与原料明细，采购单生成（`PAID -> PURCHASING`）与生产批次排产（`PURCHASING -> IN_PRODUCTION`）与普通鲜食单完全一致。
- **关键防坑 —— 严禁在上传备料照片时自动完成**：
  - 现有 `KitchenService.uploadTaskPhotos` 在首次上传备料照片时会触发一次 `IN_PRODUCTION -> FREEZING`。但此时厨师可能尚未烹制分装完毕、也尚未触发 `completeProductionTask` 中的用量快照生成与原料库存扣减；对于多锅订单，更不能在第一锅传图时就完结订单。
  - 因此，**自动完结的唯一自动触发点设在 `KitchenService.completeProductionTask`**（以及后台手动 `OrderService.markAsFreezing` 兜底）。
- **准确触发时机与动作**：
  - 在 `KitchenService.completeProductionTask` 完成本锅 `ingredientsUsageSnapshot` 生成、包材/原料库存扣减（`deductInventoryIfEnabled`）后，逐一检查受影响订单：
  - 当该订单满足 `areAllPackagingUnitsForOrderCompleted(order, batch) === true`（本单在该批次的**全部锅次都已完工**）：
    1. 若当前状态为 `IN_PRODUCTION`，先调用 `order.markAsFreezing()`（写入 `freezingSince = now` 并记状态历史 `IN_PRODUCTION -> FREEZING`）；
    2. 若当前状态为 `FREEZING`（含上一步刚进入，或先前因 `uploadTaskPhotos` 已先行置为 `FREEZING`）且 `order.isSelfUse === true`：
       - 立即执行自动完结：`FREEZING -> COMPLETED`（设置 `completedAt = now`，确保 `noShippingRequired = true`）；
       - 写入 `OrderStatusHistory`（`fromStatus = FREEZING`, `toStatus = COMPLETED`, `actorType = 'system'`, `metadata = { triggeredBy: 'self_use_auto_complete', unitId, batchId }`）；
       - **不产生**快递单号与实际运费、**不上报**微信发货信息、**不发送**「已发货」顾客通知。
  - 若后台管理员手动调用 `OrderService.markAsFreezing` 处理一张 `isSelfUse === true` 的订单，同样按上述逻辑自动推进至 `COMPLETED`。
  - **状态机校验**：现有 `Order.canTransitionTo` 已允许 `noShippingRequired && FREEZING -> COMPLETED`，完全复用；无需破坏现有 `FREEZING` 阶段约束。

### 3.4 鲜食自用单的取消与异常边界（对齐需求一）
- `PAID` 且未进入采购单/未占用生产库存前：管理员可在详情页底部直接取消（0 元单直接置 `CANCELLED`，不触发任何退款流程）。
- 进入 `PURCHASING` / `IN_PRODUCTION` 后：按统一状态机锁死不可取消；厨房删除整批回退到 `PURCHASING` 后仍保持锁死。
- 自动进入 `COMPLETED` 后：终态不可取消；因 0 元且内部自用，订单详情页不展示退款/发起售后按钮（设计方默认判断）。
- **与需求一（统一订单状态机）的交付依赖边界（设计方默认判断）**：
  - 推荐先实施并合并需求一（`2026-12-15-admin-order-status-cancel-design.md`），本需求直接复用其统一取消处理器中的「0 元单免退款取消」与锁死规则；
  - 若需先于需求一独立上线，则仅针对 `isSelfUse = true` 的订单在取消入口（含顾客侧 `OrdersController.executeCustomerPaidOrderCancel` 与后台 `AdminController.cancelOrder`）加上「严禁调微信退款」与「进入采购/生产起锁死不可取消」防线，不提前改动普通商业单的取消逻辑，避免与需求一冲突。

---

## 4. 定制食谱内部自用单全链路设计

### 4.1 下单入口与前端交互（`miniapp/src/pages/custom-recipe/confirm.vue`）
- **可见条件**：仅当当前登录用户 `role === 'ADMIN'` 且尚未创建订单（`!createdOrder`）时，在确认页费用区上方展示「内部自用单」开关卡片，**默认关闭**。
- **开启「内部自用单」后的页面联动**：
  1. **定制信息与份数/主蛋白选择**：全部照常填写和核对（支持单份与多份、支持营养师配或指定主蛋白）。
  2. **排期展示**：照常展示当前占用的排期日期与预计交付日期，并附一行小字说明「照常占用当天对外接单名额」。
  3. **费用汇总区**：应付金额变为 `¥0.00`（带「内部自用」标签，原报价以灰字/划线保留作参考）。
  4. **底部提交按钮**：文案变为「提交内部自用单（免支付）」。
  5. **提交后跳转**：后端一步生成已付款自用单，前端**跳过拉起微信支付**，照常清理本地草稿与弃用的过敏报告附件，直接进入成功页或订单详情页并提示「内部自用定制单已生成，已排入制作计划」。

### 4.2 后端下单与落库口径（`CustomRecipeService.createOrder`）
- **权限校验**：请求携带 `isSelfUse: true` 时，服务端强校验 `role === 'ADMIN'`，非管理员一律 `403 Forbidden`。
- **排期名额规则（老板明确拍板）**：
  - **照常走 `createOrderAtNextAvailableSlot(recipeQuantity, config, ...)` 校验并占用当天对外接单名额**；
  - 每天排期日历（`ScheduleCalendar`）与可约名额计算完全照常把自用单计入已占名额，不另开后门超卖。
- **数据模型与落库字段（`CustomRecipeOrder`）**：
  - 新增显式布尔列 `isSelfUse`（`@map("is_self_use")`，默认 `false`）；
  - 与赠送单明确隔离：`isGift = false`、`giftReason = null`；
  - 价格与支付字段：
    - `unitAmount`、`originalAmount`、`discountRate`、`discountAmount`、`pricingSnapshot` 保留下单瞬间的系统原报价快照；
    - `amount = 0`、`actualPaidAmount = 0`；
    - `status = CustomRecipeStatus.PAID`、`paymentConfirmedAt = now`、`paymentChannel = 'SELF_USE'`；
    - `createdByStaffId = currentAdminId`（审计留痕）。
  - **幂等键（`clientRequestId`）**：保持原有 `(customerId, clientRequestId)` 幂等保护，网络重试返回同一张已付款自用单，不重复占名额。
  - **付款后健康档案同步**：自用单创建即 `PAID`，必须在创建后**立即触发 `syncPaidOrderToHealthProfile(order.id)`**（将过敏检测报告草稿、过敏项等同步到狗狗健康档案），确保与常规付费单体验完全一致。

### 4.3 制作、交付与「交付即自动完成」机制
- **制作阶段**：营养师工作台与排期表照常展示该单并挂醒目「自用」标签；管理员/营养师照常推进 `PAID -> IN_PROGRESS` 并在工作台设计食谱。
- **交付即自动完成（覆盖全部交付入口）**：
  - 覆盖三条既有交付链路：`CustomRecipeDeliveryService.deliver`（单份旧入口）、`CustomRecipeDeliveryService.deliverBatch`（多份整批交付）与 `OrderDesignSubmitService.submitOrderDesigns`（订单设计工作台提交），以及改稿重交 `redeliverSelected`：
  - 在交付事务创建 `CustomRecipeDelivery` / `CustomRecipeDeliveryBatch` 与明细快照、写入 `deliveredAt = now` 与 `recipeId` 时：
    - 若 `order.isSelfUse === true`，订单状态直接写为 `CustomRecipeStatus.COMPLETED`，设置 `completedAt = now`、`autoCompleteAt = null`（不设 7 天自动完成闹钟，不等待确认收货）。
  - **关键兼容性保护**：
    1. **工作台槽位幂等回放（`OrderDesignSubmitService.submitOrderDesigns`）**：当前仅对 `order.status === DELIVERED` 走 `replayDeliveredOrder`，必须扩展为 `order.status === DELIVERED || (order.isSelfUse && order.status === COMPLETED)`，保证交付成功后若槽位标完前发生网络中断，重试仍可幂等补标槽位而不报错。
    2. **跳过微信虚拟发货上报**：`uploadWechatVirtualShippingSafely` 遇到 `isSelfUse === true`（或无微信支付流水）直接跳过，不向微信上报 0 元单虚拟发货。
    3. **保留食谱查看与改稿重交**：`COMPLETED` 状态下，管理员自己的小程序端可正常查看全部已交付食谱与喂食参数；若营养师需要微调配方重交，仍允许走现有 `COMPLETED` 重交入口，且重交完成后再次保持 `COMPLETED`。
    4. **站内消息**：保留给下单管理员本人账号的站内「食谱已交付」消息，方便直接点开查阅食谱。

### 4.4 定制自用单的取消与排期释放（对齐需求一）
- `PAID`（未开始制作）前：管理员可在详情页底部直接取消（0 元单无需退款），系统置 `CANCELLED` 并**自动释放当天占用的排期名额**。
- 进入 `IN_PROGRESS` 或 `COMPLETED` 后：按统一状态机锁死不可取消。
- **与需求一的独立交付兜底（设计方默认判断）**：若先于需求一独立上线，同样仅对 `isSelfUse = true` 定制单在取消入口（`CustomRecipeService.cancelOrderByCustomer` 及管理员取消入口）阻断微信退款调用并在 `IN_PROGRESS` 起锁死不可取消，避免与需求一冲突。

---

## 5. 全端「自用」标签、订单中心与财务/统计口径隔离

### 5.1 全端醒目「自用」标签
所有面向员工与管理员的订单视图，以及管理员在顾客侧看到的自己订单列表/详情，均统一展示醒目的「自用」标签（与「赠送」标签区分色系，例如青/蓝灰系「自用」，避免与橙/紫系「赠送」混淆）：
- **小程序端**：
  - 订单中心列表（`staff-order-center/index.vue`）：订单卡片挂「自用」标签，金额展示 `内部自用 ¥0.00`；
  - 鲜食管理详情页（`staff-orders/detail.vue`）与定制单管理详情页：顶部状态区挂「自用」标签；鲜食自用单隐藏快递地址缺失告警，自动完成后显示「制作完工已自动完成（内部自用）」；
  - 顾客侧订单列表与详情页（`orders-list`、`order-detail`、`custom-recipe/order-detail`）：对管理员自己的自用单展示「内部自用」标识，隐藏无意义的「去支付」「确认收货」「申请退款」按钮。
- **电脑后台（`admin-web`）**：
  - 统一订单中心（`OrderCenter/index.vue`）：挂「自用」标签，结算状态显示「内部自用」；
  - 鲜食详情页（`Orders/Detail.vue`）、定制单详情页（`CustomRecipes/OrderDetail.vue`）、排期日历（`ScheduleCalendar.vue`）与订单设计工作台（`OrderDesignWorkspace.vue`）：均展示「自用」标签。

### 5.2 订单中心筛选与汇总隔离
- **筛选能力**：在订单中心（电脑后台与小程序订单中心）增加独立的自用单筛选控制（「全部 / 仅付费单 / 仅自用单」，默认展示「全部」以确保日常采购、排产与设计不漏单；也可一键切到「仅付费单」看纯商业单，或「仅自用单」查看自家狗狗订单）。
- **与现有「隐藏内部测试单（`hideInternal`）」的配合口径（老板明确拍板）**：
  - 勾选「隐藏内部测试单」时，**仅隐藏非自用的内部测试单（即 `role !== 'CUSTOMER' AND isSelfUse = false`），豁免并保留真实需要履约的 `isSelfUse = true` 内部自用单**；
  - 这样日常勾选「隐藏内部测试单」看订单中心与待办卡片（待排产 / 待接单 / 制作中）时，不会把自家狗狗要做的饭藏丢；是否展示自用单统一由独立的「全部 / 仅付费单 / 仅自用单」筛选正交控制，两者组合不会互相打架。
- **汇总条口径（`OrderCenterService`）**：
  - 顶部汇总区将**付费有效单数**与**自用单数**明确拆开呈现（例如：`当前结果 X 单（付费 A 单 · 自用 B 单）`），自用单金额恒为 0 元，**绝不计入付费单数分母**，确保客单价计算纯净。

### 5.3 财务报表、看板与食材成本口径
| 维度 | 内部自用单处理口径 | 说明 |
|---|---|---|
| **财务收入（`FinanceIncomeService`）** | **显式排除，收入记 ¥0.00** | 鲜食与定制收入过滤条件显式增加 `isSelfUse: false`（双重保险：既过滤 `isSelfUse` 又过滤金额 `<= 0`），不出现在收入汇总与收入明细中 |
| **微信支付手续费** | **¥0.00（不计费）** | `paymentMethod / paymentChannel = 'SELF_USE'`，非微信线上收款，绝不扣手续费 |
| **电脑后台首页看板（`OrderRepository.getStats()` & `Dashboard.vue`）（设计方默认判断）** | **履约队列全包含，商业单量拆分展示** | 既有 `total`、`todayNew` 及各状态队列数（待采购、采购中、制作中、急冻中、已完成）保持全量包含（保证 `sum(status) === total` 且厨房/采购工作队列不漏单）；同时新增 `paidOrderCount`、`selfUseOrderCount`（及今日拆分）字段，在首页看板上明确拆分展示「商业付费单」与「内部自用单」，绝不拉低客单价、不虚增商业单量 |
| **财务支出 —— 食材采购支出** | **照常入账** | 鲜食自用单正常进入采购清单，实际采买花掉的钱照常归入财务「原料支出」 |
| **生产库存扣减** | **照常扣减** | 厨房完工照常生成锅次用量快照并按配方扣减原料库存 |
| **单笔食材成本核算（`OrderCostSettlement` & `Orders/Detail.vue`）（老板明确拍板）** | **轻量化落地：单笔如实记录食材成本，不标假亏损，暂不新建汇总报表页** | 即使整批只有自用单也照常执行 `ProductionCostSettlementService.settleCompletedBatch` 留存真实 `actualCost`；单笔财务摘要（`getOrderFinancialSummary`）与鲜食详情页（`admin-web/src/views/Orders/Detail.vue`）识别 `isSelfUse = true` 后，展示「内部自用 ¥0.00 + 真实食材成本 ¥XX.XX」，**不展示 `-¥XX.XX / -100%` 假亏损毛利与标红告警**；本次不新建专门的月度毛利/自用成本汇总报表页 |

---

## 6. 老板明确拍板事项 vs 设计方默认判断

### 老板明确拍板
1. **覆盖范围**：聚焦**成品鲜食**与**定制食谱**两类内部自用单（不含试吃装、补剂）。
2. **成品鲜食一键化与自动完成**：管理员在平时下单页勾选「内部自用单」一步生成 0 元、已付款、免发货单；厨房照常采购、排产、分装与扣料；**制作完工进入急冻那一刻系统直接自动算作「已完成」**，省去点「无需发货」。
3. **定制食谱名额占用**：给自家狗狗下定制食谱自用单时，**照常占用当天的对外接单名额**。
4. **定制食谱交付自动完成与对外赠送区分（对齐未提异议）**：定制食谱自用单交付后直接自动变为「已完成」；给朋友或老客免费送单继续走原有的「代客下单 / 赠送单」，不混用。
5. **标签与账务口径（对齐未提异议）**：挂醒目「自用」标签，收入记 0 元、不计手续费、与普通付费单分开统计（不拉低客单价），真实食材成本照常入账。
6. **成本展示轻量化落地**：每笔自用单详情如实记录真实食材成本（去掉 `-100%` 假亏损提示），实际采购支出照常入财务账，订单中心支持单独筛选自用单；暂不新建专门的月度毛利/自用成本汇总报表页。
7. **「隐藏内部测试单」与自用单的配合**：勾选「隐藏内部测试单」时仅隐藏普通内部测试单、**保留真实自用单**，不藏掉自家狗狗的待履约订单；需要看纯外部单时用独立的「仅付费单 / 仅自用单」筛选切开。

### 设计方默认判断（供老板审阅确认）
1. **权限限定为仅管理员（`ADMIN`）可见可用**，员工（`STAFF`）和普通顾客完全看不到开关且接口拦截。
2. **仅在小程序下单页提供勾选入口**，暂不在电脑后台额外做自用单下单页；电脑后台同步完成标签、筛选与统计隔离。
3. **厨房现场制作规范保持一致**（仍按正常流程传备料照片、点完工扣料），避免厨房区分两套操作出错；且**严格在最后一锅点完「完工」扣完料后再自动完成**，绝不在上传备料照片时提前完结。
4. **定制自用单交付后保留站内消息与改稿重交能力**：管理员仍会在小程序收到交付消息方便一键打开食谱，如需微调配方仍可重交并保持「已完成」。
5. **电脑后台首页看板口径**：工作队列数（待采购、采购中、制作中、待发货）照常包含自用单以防漏做，总单量与今日新增则拆分展示「商业付费单」与「内部自用单」。
6. **与需求一（统一订单状态机）的衔接**：推荐先实施需求一再实施本需求以无缝复用取消规则；若需先做本需求，则仅针对 `isSelfUse = true` 自用单加「0 元不调微信退款 + 进采购/制作中锁死」保护，不提前改动普通商业单的取消逻辑。
7. **历史旧单不回溯补标**：上线前的历史 0 元/免发货老单保持原样不动，仅从本次上线起通过「内部自用单」开关创建的新单写入 `isSelfUse = true`。

---

## 7. 留给实现规划阶段（Builder）自主决定的事项
- 数据库 Prisma migration 细节（`Order.isSelfUse`、`CustomRecipeOrder.isSelfUse` 的索引策略与默认值、`paymentMethod / paymentChannel` 使用 `'SELF_USE'` 字符串还是复用/新增枚举）。
- 成品鲜食自用单下单接口是复用 `POST /orders`（支持 `isSelfUse: true` 时在单次事务内直接创建并推进至 `PAID`）还是新增专用端点，以及幂等与价格快照消费的事务边界。
- `OrderService.getStats()`、`OrderCenterService` 与 `ProductionCostSettlementService` 返回字段的向下兼容扩展方式（如新增 `selfUseOrderCount` / `paidOrderCount` 等）。
- 小程序端角色判断（复用现有 auth/user store 中 `role === 'ADMIN'` 口径）与自用单下单/自动完结/财务隔离的完整单元与集成测试清单。
