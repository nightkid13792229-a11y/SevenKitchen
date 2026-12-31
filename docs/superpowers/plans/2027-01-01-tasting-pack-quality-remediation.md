# 试吃装板块全链路质量审查修复执行文档（Implementation Plan · P01）

- **制定日期**：2027-01-01
- **计划版本**：`P01`（基于全链路静态质量审计 + `Independent Quality Reviewer A` 独立复核定稿）
- **权威代码基线**：`origin/main @ e247000d2`（已在初始审计快照 `6b1d7e2cb` 基础上完成 `e247000d2` 埋点提交重核）
- **关联设计基线**：
  - `docs/superpowers/specs/2026-12-15-tasting-pack-full-chain-design.md`（试吃装全链路 v2）
  - `docs/superpowers/specs/2026-12-15-admin-order-status-cancel-design.md`（§3.2 试吃装状态机与发货前取消红线）
  - 2026-12-31 已上线业务升级（每道固定 `2 袋 × 100g`、顺丰冷链包邮一口价、详情页 `1/2/3 套` 快捷切换与多狗过敏原核验）

---

## 一、接续快照与全局契约（Slice-Dev 唯一调度入口）

### 1.1 接续快照
- **项目与主工作区**：`/Users/zhaochen/Documents/SevenKitchen`（严格只读，仅用于合并与部署）
- **当前目标**：按单模块隔离铁律分 4 个独立批次（`S01+S02` Backend → `S03` AdminWeb → `S04` MiniApp → `S05` Docs）闭环修复试吃装板块审查确认的 16 项质量问题（`F-01`～`F-16`），守住 6 项健康保留边界。
- **当前推进点**：第一轮四个批次（`S01～S05`）及二轮独立交叉审查后的三批收口修复（`R2-Backend` / `R2-AdminWeb` / `R2-MiniApp`）均已合并 `origin/main`，生产后端与电脑后台已上线，小程序体验版已更新至 `2027.01.01.2`。
- **唯一下一行动**：无待办（人工可在体验版 `2027.01.01.2` 与 `https://sevenkitchen.cloud` 抽查验收；二轮复核余留的两项极低概率可选备忘见 §四 附注）。

### 1.2 全局执行红线（所有批次强制遵守）
1. **严格单模块隔离（`AGENTS.md` 硬规则）**：
   - `backend/`、`admin-web/`、`miniapp/` **严禁在同一工位/同一分支跨模块混改**；每个批次独立执行 `bash scripts/session.sh start` → 模块内提交与验证 → `session.sh merge` → 部署/上传 → `session.sh cleanup`。
2. **现行有效业务基线（严禁回退）**：
   - **固定规格**：每套试吃装内，每道选中食谱固定 **2 袋 × 100g**（`TASTING_PACK_BAGS_PER_RECIPE = 2`，`TASTING_PACK_SPEC_G = 100`）。
   - **定价公式（方式 A 顺丰冷链包邮一口价）**：`单套自动售价 = 取整(单套商品总成本 ÷ (1 − targetMargin) + 单套顺丰冷链运费)`，顾客结算页 `amountShipping = 0`（无划线原价、无优惠券、无售罄展示）。
   - **取消与锁死边界**：
     - **顾客自助取消**：仅开放 `PAID` 状态（现货待发货、未进入缺货排产）且微信在线支付的试吃装订单，微信退款 `SUCCESS` 后自动置 `CANCELLED` 并释放锁定的 100g 试吃袋。
     - **管理员取消（防误触核对抽屉 + 强制联动全额退款）**：试吃装厨房制作的是 `40 袋 × 100g` 标准公共库存袋（非某只狗专属定制克数），对齐 `2026-12-15-admin-order-status-cancel-design.md`「试吃装自 `SHIPPED` 起锁死」原则——在**未发货前全阶段**（`PENDING_PAYMENT / PAID / PURCHASING / IN_PRODUCTION / FREEZING`）管理员均可取消并联动退全款、释放占袋并清零该单待产额（已启动的 40 袋公共补库计划照常完工入公共库存，不撤锅、零浪费）；一旦 `SHIPPED / COMPLETED` 一律锁死直接取消，改走售后退款或免费补发。
3. **零破坏性数据库结构删除**：
   - 全程**不删除** `backend/prisma/schema.prisma` 中的历史表与历史字段（`TastingPackStockBatch`、`TastingPackStockLedger`、`TastingPackConfig` 旧列），本计划所有修复**零 Prisma Schema 破坏性迁移**。
4. **本地联调保护与发布纪律**：
   - 后端开发/自检期间**严禁执行 `npm run build`**（`deleteOutDir: true` 会打死本机正在运行的联调后端），统一使用 `cd backend && npx tsc --noEmit && npm test`。
   - 后端与电脑后台合并 `main` 后可直接发布生产（`bash backend/scripts/remote_deploy_v2.sh`、`bash /Users/zhaochen/Documents/SevenKitchen/deploy-admin-web.sh`）；**小程序绝对禁止发布正式版**，仅执行 `bash scripts/upload-trial.sh "..."` 静默上传体验版并汇报体验版版本号与构建目录 `miniapp/dist/build/mp-weixin`。
   - 给用户展示任何管理后台链接一律使用 `https://sevenkitchen.cloud/...`，严禁使用裸 IP。

### 1.3 必须守住的保留边界（严禁误删）
1. **保留小程序历史跳转兼容页** `miniapp/src/pages/tasting-pack/multi-order.vue`：它是历史分享卡片与旧路径跳往 `/pages/fresh-cart/index` 的活跃重定向入口，禁止删除。
2. **保留后端历史整盒批次表与取消回退分支**：保留 `schema.prisma` 中 v1 批次表结构及 `OrderService.releaseTastingPackStockIfNeeded` 中的老批次释放兜底，直至生产库行数另行核实归零前不作物理删除；本次仅下线 `AdminTastingPackController` 上前端零调用的 13 个 v1 管理路由。
3. **保留既有健康隔离机制**：
   - `backend/src/application/production/production-gate.ts`：未完成的 `试吃装采购` 单不阻塞常规顾客鲜食自动排产；
   - `backend/src/application/production/production.service.ts`：`STOCK` 试吃补库批次强制 `disallowAllergenicSwitch: true`（禁止致敏源自动替换）；
   - `backend/src/interfaces/controllers/orders.controller.ts`：历史试吃装订单详情中若某道食谱事后下架，安全置灰展示「已下架」而不报错；
   - `miniapp/src/utils/tasting-handoff.ts`：0 狗新客从试吃装订单去定制食谱时，先建狗档案再回跳仍保留试吃偏好草稿。

---

## 二、分片总览、问题映射与独审关口

| 批次 | 切片 ID | 负责模块 | 覆盖问题编号 | 风险与必审要求 | 交付停点与部署动作 |
|---|---|---|---|---|---|
| **批次一** | `S01` | 仅 `backend/` | `F-01`, `F-02`, `F-06`, `F-07(后端)`, `F-14` | **L2**｜命中核心计价/包材计算 + 取消退款状态机安全边界；批次一集成后**必须**通过独立 `Reviewer B` 差异审查 | `S01 → S02` 同工位分步提交；通过单测与独审后合并 `main` 并部署生产后端 |
| **批次一** | `S02` | 仅 `backend/` | `F-03(后端)`, `F-04`, `F-05`, `F-09`, `F-10(后端)`, `F-13(后端)`, `F-15(后端)`, `F-16(后端)` | **L2**｜命中定价异常传播、40 袋排产并发事务与 13 个旧接口下线治理；与 `S01` 合并接受独立 `Reviewer B` 验收 | 合并 `main` → `bash backend/scripts/remote_deploy_v2.sh` → 清理工位 |
| **批次二** | `S03` | 仅 `admin-web/` | `F-03(后台)`, `F-07(后台)`, `F-10(后台)`, `F-13(后台)` | **L2**｜依赖批次一后端接口已进 `main`；合并前完成构建、单测与差异复核 | 合并 `main` → `bash /Users/zhaochen/Documents/SevenKitchen/deploy-admin-web.sh` → 清理工位 |
| **批次三** | `S04` | 仅 `miniapp/` | `F-07(员工端)`, `F-08`, `F-10(小程序)`, `F-11`, `F-12`, `F-13(小程序)`, `F-15(小程序)` | **L2**｜依赖批次一轻量预览接口已进 `main`；合并前完成单测、`build:mp-weixin` 与差异复核 | 合并 `main` → `bash scripts/upload-trial.sh` 上传体验版（禁发正式版）→ 清理工位 |
| **批次四** | `S05` | 仅 `docs/` | `F-16(文档)` | **L1**｜纯设计基线与活文档索引对齐，零代码改动 | 合并 `main` → 跳过全部部署与上传 → 清理工位 |

### 16 项审查发现全量归属核对表

| 编号 | 级别 | 问题摘要 | 归属切片 |
|---|---|---|---|
| `F-01` | P0 | 现货 `PAID` 试吃装前端显示「取消订单」，后端硬编码仅允许 `FRESH_FOOD` 导致 100% 报错 | `S01` |
| `F-02` | P0 | 未发货试吃装在「售后同意退款」「缺货排产阶段退单」「无需发货自用结案」三条路径永久泄漏 `reservedBags`（且 `PAID` 自用单状态跃迁报错） | `S01` |
| `F-03` | P0 | 任一关联食谱下架拖垮整个顾客端货架与电脑后台列表（全页 404），且算价吞掉运费报错按 0 元运费裸卖 | `S02` + `S03` |
| `F-04` | P1 | 付款/采购完成/厨房完工 3 处异步 `try/catch` 吞错无补偿（失败缺货单误进「待发货」）；嵌套事务外写库有死锁与孤儿计划风险 | `S02` |
| `F-05` | P1 | 试吃装采购单「撤销完成」未联动已建厨房批次；大单拆多锅首锅完工即提前置 `STOCKED`；多缺口单仅 1 道采完即提前进 `IN_PRODUCTION`；待支付期间新锅入库付款后未优先吃现货 | `S02` |
| `F-06` | P1 | 跨 `18:00` 截单延迟付款未重算 `promisedShippingDate` 导致次日误报发货逾期；今日新锅刚直补单当日退单回池会穿透 `06:00` 急冻窗口 | `S01` |
| `F-07` | P1 | 顾客端承诺「免费补发」且后端已有接口，但电脑后台与员工端小程序均无按钮，且后端 `createReshipOrderFrom` 未拦截未发货订单 | `S01` + `S03` + `S04` |
| `F-08` | P1 | 多狗家庭在详情页选无过敏狗狗 `B`，进入结算页仍回退扫描全家的狗并误弹过敏狗狗 `A` 的阻断确认框 | `S04` |
| `F-09` | P1 | `TastingPackService.remove` 未查 `OrderItem` / `TastingPackProductionPlan` 可误删已有真实订单的商品；13 个废弃 v1 路由仍暴露 | `S02` |
| `F-10` | P1 | `tasting-pack-pricing.spec.ts` 断言停留在包邮改版前导致当前 `main` 单测红灯；前端/后台测试多为源码文本包含扫描 | `S02` + `S03` + `S04` |
| `F-11` | P1 | 顾客申请售后页未对试吃装隐藏「申请重做」，填完文案传完 6 张图提交才被后端 400 驳回 | `S04` |
| `F-12` | P2 | 首页试吃装卡片多商品时取 `items[0].unitPrice` 而非最低价展示 `¥X起` | `S04` |
| `F-13` | P2 | 未登录游客切 `2/3 套` 不更新预计发货日；已登录用户每次看详情/切套数都在数据库写废快照；后台算价缺请求序号防乱序；库存页硬编码 `40 袋`；厨房标签打印上限 `200 < 500` | `S02` + `S03` + `S04` |
| `F-14` | P2 | 多套试吃装（`2～10 套`）算价收了 `sets` 套包材成本，发货核销却固定只扣 1 套密封袋与 1 个泡沫箱 | `S01` |
| `F-15` | P2 | 试吃装详情单道「预定」与订单列表「再次购买」漏发转化埋点；后端漏斗④把详情页点击 `tasting_pack_tap_buy` 混入「生成试吃装订单（后端真源）」 | `S02` + `S04` |
| `F-16` | P3 | `schema.prisma` / 服务注释 / 设计文档残留 `1 袋 / 80g / 试吃倍率 / 运费另计` 旧表述；`hasUnfrozenSpotOnly` 死参数；架构与蓝图活文档漏记试吃装与多食谱结算页 | `S02` + `S05` |

---

## 三、分批次详细施工步骤与验收案例

### 批次一：后端核心规则、库存闭环与自动排产加固（仅 `backend/`）

#### 0. 开工与基线对照
```bash
cd /Users/zhaochen/Documents/SevenKitchen
bash scripts/gate.sh status
bash scripts/session.sh start "试吃装后端质量审查修复" --slug tasting-pack-backend-fixes
cd /Users/zhaochen/Documents/SevenKitchen/.worktrees/20270101-tasting-pack-backend-fixes/backend
npx tsc --noEmit
```

---

#### 切片 `S01`：自助取消、未发货全路径库存释放、跨截单发货期与包材核销对齐

**修改文件清单（严格限 `backend/`）：**
1. `backend/src/domain/order/order.entity.ts`
   - `canTransitionTo`（约 `:313-345`）：
     - 修复 `noShippingRequired` 跃迁漏项：当 `this.noShippingRequired && newStatus === OrderStatus.COMPLETED` 时，同时允许 `this.status === OrderStatus.FREEZING` 与 `this.type === OrderType.TASTING_PACK && this.status === OrderStatus.PAID`；
     - 补齐试吃装未发货阶段取消跃迁：当 `this.type === OrderType.TASTING_PACK && newStatus === OrderStatus.CANCELLED` 时，允许从 `PURCHASING / IN_PRODUCTION / FREEZING` 跃迁至 `CANCELLED`（`FRESH_FOOD` 保持原锁死规则不变）。
   - `cancelOrder`（约 `:503-535`）：
     - `cancelledBy === 'customer'` 保持仅 `INIT / PENDING_PAYMENT`（已付款顾客自助取消继续走退款驱动的 `prepareCustomerPaidOrderCancel` → 微信退款回调 `admin` 停单链路）；
     - `cancelledBy !== 'customer'` 时，对 `this.type === OrderType.TASTING_PACK` 额外放行 `PURCHASING / IN_PRODUCTION / FREEZING`。
2. `backend/src/application/order/order.service.ts`
   - `prepareCustomerPaidOrderCancel`（约 `:5100-5175`）：
     - 将 `order.type !== OrderType.FRESH_FOOD` 放宽为允许 `OrderType.FRESH_FOOD` 与 `OrderType.TASTING_PACK`（仅限 `order.status === OrderStatus.PAID`；对 `FRESH_FOOD` 执行 `checkFreshFoodEnteredPurchasing`，对 `TASTING_PACK` 校验无已挂靠且进入排产的状态冲突，保留微信在线支付、无部分退款、无有效线下退款校验）。
   - `getAdminCancelPreview`（约 `:5300-5345`）：
     - `PURCHASING / IN_PRODUCTION / FREEZING` 锁死拦截仅针对 `order.type !== OrderType.TASTING_PACK`；未发货试吃装在上述状态返回 `cancellable: true` 及对应 `WECHAT_REFUND / OFFLINE_REFUND / ALREADY_REFUNDED / NO_REFUND` 场景。
   - `shipOrder`（约 `:6035-6075`）：
     - 将试吃装 `tastingRecipeBagStockService.consumeOnShipment` 提前至 `shippingType === 'NOT_REQUIRED'` 分支之前执行（既拦住缺口未完工的试吃装提前按自用单结案，又确保现货自用单结案时正确扣减 `reservedBags` 并写 `ORDER_SHIP` 台账）。
   - `resolveAftersale`（约 `:7400-7450`）：
     - 当 `targetStatus === OrderStatus.CANCELLED` 且 `!order.shippedAt` 时，调用 `await this.releaseTastingPackStockIfNeeded(savedOrder.id, actorId)`，确保任何未发货试吃装经售后全额退款关单时 100% 释放锁定的 100g 试吃袋。
   - `createReshipOrderFrom`（约 `:7030-7055`）：
     - 收紧前置校验：仅允许 `original.shippedAt !== null` 且 `original.status` 处于 `SHIPPED / COMPLETED / AFTERSALE` 的已发货试吃装创建 0 元免费补发单；未发货或待付款单直接抛 `BadRequestException`。
   - 付款时刻重算 `promisedShippingDate`（`onFoodOrderPaid` / `confirmPaymentAdmin` / `confirmOfflinePayment`）：
     - 对全现货试吃装订单（`pendingProductionBags === 0`），按实际付款时刻 `paidAt` 重新调用 `computeSmartShippingDate`；若建单在 `17:50`（原承诺今日发）、实际付款在 `18:10`（已过 `dailyCutoffTime`），自动将 `Order.promisedShippingDate` 顺延至下一发货日。
3. `backend/src/application/payment/wechat-payment.service.ts` 与 `backend/src/application/order/order-offline-refund.service.ts`
   - `stopOrderAfterFullRefund`（`wechat-payment.service.ts:850-925`）：对 `order.type === 'TASTING_PACK'` 允许在 `PAID / PURCHASING / IN_PRODUCTION / FREEZING / AFTERSALE` 全额退款到账后自动执行 `orderService.cancelOrder`（内部自动调用 `releaseTastingPackStockIfNeeded`）；`FRESH_FOOD` 仍严格限制在 `PAID（未进采购）/ AFTERSALE`。
   - `OrderOfflineRefundService`：对齐管理员在试吃装未发货阶段（`PAID / PURCHASING / IN_PRODUCTION / FREEZING`）的「线下全额退款并取消」能力，同事务释放试吃袋库存。
4. `backend/src/application/tasting-pack/tasting-recipe-bag-stock.service.ts`
   - `releaseForOrder` & `getUnfrozenAvailableBagsMap`（约 `:244-342`）：
     - 当释放的 `alloc.fulfilledAt` 落在当前 `06:00` 急冻窗口内（`alloc.fulfilledAt >= getCurrentFreezeWindowStart(now)`）时，在 `ORDER_RELEASE` 台账记录 `availableDelta: toRelease`（否则 `availableDelta: 0`）；
     - `getUnfrozenAvailableBagsMap` 汇总当前急冻窗口内 `reason in ('PRODUCTION_IN', 'ORDER_RELEASE')` 的正 `availableDelta`，确保刚出锅未冻满的袋子不会因当日退单回池而被误判为可当日直发的已冻满现货。
   - `listStocks`（约 `:616-625`）：汇总 `pendingProductionBags` 时增加 `order: { status: { not: 'CANCELLED' } }` 过滤。
5. `backend/src/application/inventory/packaging-consumption.service.ts`
   - `countTastingOrderRecipes` 及单笔发货外箱计算（约 `:135-178, 577-598`）：按订单实际套数 `sets` 乘算密封袋耗用，并在超重多箱时遍历全部 `containers` 扣减泡沫箱与冰袋，与定价 `costBreakdown` 完全对齐。

**`S01` 必测验收案例：**
- **正常案例 1（现货自助取消）**：顾客微信支付 1 套全现货试吃装（`status = PAID`，锁定 5 道 × 2 袋 = 10 袋），调用 `POST /api/v1/orders/:id/cancel` → 发起全额微信退款 → 回调 `SUCCESS` 后订单变为 `CANCELLED`，5 道食谱 `reservedBags` 各减 2、`availableBags` 各加 2。
- **失败/边界案例 2（缺货排产单取消与防穿透）**：缺货试吃装处于 `PURCHASING` 或 `FREEZING`（今日新锅刚直补 2 袋，`fulfilledAt` 在今日 `06:00` 后）：① 顾客直调自助取消接口仍返回 400 提示联系客服；② 管理员走取消订单联动全额退款后订单置 `CANCELLED`，`reservedBags / pendingProductionBags` 归零，且回池的 2 袋在今日 `18:00` 前仍被识别为「未冻满」，下一单不会误判「今日直发」；③ 已启动的 40 袋补库计划不被删除，完工后全数入公共库存。
- **边界案例 3（无需发货 + 跨 18:00 付款 + 多套包材）**：① `PAID` 现货试吃装选 `NOT_REQUIRED` 无需发货 → 成功变 `COMPLETED` 且 `reservedBags` 扣减归零；② `17:50` 下单、`18:10` 付款 → `promisedShippingDate` 自动顺延至明日，次日不报逾期；③ 购买 `3 套` 试吃装发货 → 密封袋按 `3 套` 倍数扣减。

---

#### 切片 `S02`：食谱下架故障隔离、40 袋排产事务加固、商品防误删、旧接口收敛与单测修复

**修改文件清单（严格限 `backend/`）：**
1. `backend/src/application/tasting-pack/tasting-pack-pricing.service.ts`
   - `quote`（约 `:275-295`）：移除吞掉 `shippingService.calculateShippingFeePreview` 异常并以 `singleSetShippingFee = 0` 裸算售价的 `try/catch`，改为记录错误并抛出明确业务异常，防止运费模板异常时亏运费出单。
2. `backend/src/application/tasting-pack/tasting-pack.service.ts`
   - `listShelf`（约 `:295-318`）：逐个商品独立捕获报价异常；单个商品关联食谱无 `PUBLIC` 版本时打 `Logger.warn` 并从顾客货架结果集中跳过，保证其余正常试吃装照常售卖。
   - `remove`（约 `:276-290`）：除检查历史 `tastingPackStockBatch.count` 外，新增检查 `prisma.orderItem.count({ where: { tastingPackId: id } })` 与 `prisma.tastingPackProductionPlan.count({ where: { packId: id } })`；任一 `> 0` 抛 `BadRequestException('该试吃装已有历史订单或排产记录，不可删除，请改为下架')`。
3. `backend/src/interfaces/controllers/tasting-pack.controller.ts`
   - `AdminTastingPackController.listPacks` & `getPack`（约 `:131-165`）：逐个捕获 `quoteForPack` 异常；报价失败时返回基础商品数据 + `pricingAvailable: false` + `pricingError: error.message`（绝不整页抛 404），使后台随时可打开列表与详情替换下架食谱。
   - **移除 13 个零调用的 v1 废弃管理端点**（约 `:258-479` 的整盒 `/stock*`、`/restock-suggestions`、手工整盒 `/production-plans*` 路由），保留全部 v2 `recipe-stocks*` 与配置/商品 CRUD 路由。
   - `CustomerTastingPackController`（约 `:500-555`）：新增免快照轻量预览接口 `GET /api/v1/tasting-packs/:idOrCode/preview?sets=N`（`@Public()`，只读计算单价、总价、`estimatedShippingDate`、`isShipsToday`，**不写 `OrderPricingSnapshot` 表**）。
4. `backend/src/application/tasting-pack/tasting-pack-auto-production.service.ts`、`purchasing.service.ts`、`order-center.service.ts`、`order-scheduler.service.ts`
   - **付款时先吃待支付期间新入库现货**：`onTastingOrderPaid` 先在行锁内检查当前 `availableBags`，优先扣减现货补齐 `pendingProductionBags`（若全补齐则按冻满状态留 `PAID` 或进 `FREEZING`，不再多开 40 袋新计划）。
   - **消除嵌套事务外写库与孤儿计划**：整理 `attachOrCreateRecipePlan`，不在持有 `tx` 锁连接的同时用根 `this.prisma` 开启第二写事务；建计划与挂采购单失败同回滚，不留 `purchaseListId: null` 孤儿 `PLANNED` 计划；在 `PurchasingService.deletePurchaseList`（`purchasing.service.ts:4893-4916`）拦截删除仍关联未完结试吃排产计划的试吃采购单。
   - **采购完成后建锅容错**：`onTastingPurchaseListCompleted` 中若某道食谱在顾客付款后被下架导致 `findLatestPublicById` 为空，回退使用 `recipeRepository.findById`（最新非归档版本）生成厨房投料快照，确保已采购食材顺利建锅。
   - **采购单撤销完成（Reopen）守卫**：`PurchasingService.reopenPurchaseList`（`purchasing.service.ts:5649-5713`）检测 `TastingPackProductionPlan`；若已生成未撤销的 `STOCK` 生产批次则抛 `BadRequestException` 引导先撤销生产批次；若无活跃生产批次则同步将计划状态退回 `PURCHASING`。
   - **多锅与多缺口状态门禁**：
     - `onStockUnitCompleted`（`:314-353`）：仅当同一 `productionBatchId` 下所有 `PackagingUnit` 均 `COMPLETED` 时，才将 `TastingPackProductionPlan` 置为 `STOCKED` 并完结 `InventoryAllocation`；
     - `onTastingPurchaseListCompleted`（`:243-259`）：仅当同一订单所有 `pendingProductionBags > 0` 的关联计划均已进入 `SCHEDULED / STOCKED` 时，才将订单从 `PURCHASING` 推进至 `IN_PRODUCTION`。
   - **异步失败补偿与待发货隔离**：
     - `order-center.service.ts`（`:1567, 1663`）：若试吃装订单存在 `pendingProductionBags > 0`，即使状态仍停在 `PAID`，也不归入可发货 `TO_SHIP`，防止误打单发货；
     - `OrderSchedulerService`：定时扫描 `status = PAID` 且存在 `pendingProductionBags > 0 && linkedProductionPlanId === null` 超过 2 分钟的试吃装订单，幂等重放 `onTastingOrderPaid`。
5. `backend/src/application/analytics/customer-analytics-query.service.ts`（约 `:1015-1028`）
   - 修正漏斗④ `tasting_pack`：将详情页点击 `tasting_pack_tap_buy` 独立为点击结算步（或从 `tasting_order_created` 移除），使 `tasting_order_created`（「生成试吃装订单（后端真源）」）严格对齐真实建单真源 `tastingCreatedOcc`。
6. **代码注释、死字段清理与单测修复**
   - 清理 `backend/src/domain/shipping/shipping-readiness.ts:44` 零调用的 `hasUnfrozenSpotOnly` 参数；更新 `backend/prisma/schema.prisma` 与 `backend/src/application/tasting-pack/*.ts` 中残留的 `1 袋 / 80g / 试吃倍率 / 运费另计` 注释；
   - 更新 `backend/tests/domain/pricing/tasting-pack-pricing.spec.ts:228-317` 陈旧断言以对齐包邮一口价（`rawUnitPrice = 85.2, unitPrice = 86, amountShipping = 0`），并新增 `S01 + S02` 全量边界单测。

**批次一收尾验证、独审与部署：**
1. 本地验证：`cd <worktree>/backend && npx tsc --noEmit && npm test`（全绿，零新增失败，原 `tasting-pack-pricing.spec.ts` 恢复绿灯）。
2. 模块范围核对：`git diff --stat origin/main` 确认 **100% 仅含 `backend/` 文件**。
3. **强制独立审查（`VERIFY B`）**：派发全新上下文隔离的只读 `Reviewer B`，仅传入基线提交、最终 `git diff`、本执行文档契约与反例方向，逐项核验计价、取消退款库存释放与并发排产无回归。
4. 合并与部署：
   ```bash
   bash scripts/session.sh commit -m "..."
   bash scripts/session.sh finish
   bash scripts/session.sh merge
   bash scripts/session.sh cleanup task/20270101-tasting-pack-backend-fixes
   cd /Users/zhaochen/Documents/SevenKitchen && bash backend/scripts/remote_deploy_v2.sh
   ```

---

### 批次二：电脑管理后台体验与售后补发闭环（仅 `admin-web/`）

> **前置依赖**：批次一已合并至 `origin/main` 并部署。

#### 0. 开工
```bash
cd /Users/zhaochen/Documents/SevenKitchen
bash scripts/gate.sh status
bash scripts/session.sh start "试吃装管理后台修复" --slug tasting-pack-admin-fixes
```

#### 切片 `S03`：免费补发操作入口、下架食谱降级提示与实时算价防竞态

**修改文件清单（严格限 `admin-web/`）：**
1. `admin-web/src/views/Orders/Detail.vue`（及关联 `orderShippingActions.ts` / `CancelDialog.vue` 适配）
   - **售后审批免费补发**：当 `order.type === 'TASTING_PACK'` 且 `order.status === 'AFTERSALE'` 时，售后处理弹窗开放「免费补发（生成 0 元补发单）」处理方式，调用已有 `ordersApi.resolveAftersale(order.id, { resolutionType: 'reshipped', adminNote })`。
   - **已发货直达免费补发**：当 `order.type === 'TASTING_PACK'` 且处于 `SHIPPED` 或 `COMPLETED`（顾客经企微沟通补发、未在小程序提售后单）时，详情页操作栏展示「免费补发」按钮，填写补发原因确认后调用已有 `ordersApi.reshipOrder(order.id, reason)`，成功后提示新补发单号并支持点击跳转。
   - **未发货试吃装取消入口对齐**：确保 `PURCHASING / IN_PRODUCTION / FREEZING` 阶段的未发货试吃装在电脑后台详情页展示统一的管理员「取消订单」入口（普通鲜食保持锁死不变）。
2. `admin-web/src/api/tastingPack.ts` 与 `admin-web/src/views/TastingPack/List.vue`
   - 对接后端新增的 `pricingAvailable / pricingError` 字段：当某款试吃装包含已下架食谱时，列表正常渲染且售价列显示醒目橙色预警标签（如「关联食谱已下架，顾客货架已自动隐藏」），「编辑 / 下架」按钮保持可用。
   - 为编辑抽屉 `watch` 触发的 `quotePreview`（`List.vue:368-393`）增加递增 `previewRequestSeq` 令牌，忽略过期响应，消除快速勾选食谱时的价格闪跳与错位。
3. `admin-web/src/views/TastingPack/Stock.vue`（约 `:81`）
   - 将硬编码的 `"在途 40 袋制作任务"` 替换为动态读取当前配置 `autoProduceBags`（默认 40）。
4. `admin-web/src/views/TastingPack/__tests__/`（及订单详情测试）
   - 新增真实组件挂载行为测试：验证含下架食谱时不白屏且展示橙色预警、乱序算价响应只认最后一次、试吃装已发货/售后中可见并可触发「免费补发」。

**批次二收尾验证与部署：**
1. 本地验证：`cd <worktree>/admin-web && npm test && npm run build`（全部通过）。
2. 模块范围核对：`git diff --stat origin/main` 确认 **100% 仅含 `admin-web/` 文件**。
3. 合并与部署：
   ```bash
   bash scripts/session.sh commit -m "fix(admin-web): 补齐试吃装免费补发入口、下架食谱降级提示与算价防竞态"
   bash scripts/session.sh finish
   bash scripts/session.sh merge
   bash scripts/session.sh cleanup task/20270101-tasting-pack-admin-fixes
   bash /Users/zhaochen/Documents/SevenKitchen/deploy-admin-web.sh
   ```

---

### 批次三：小程序顾客端与员工端体验修复（仅 `miniapp/`）

> **前置依赖**：批次一已合并至 `origin/main` 并部署。

#### 0. 开工
```bash
cd /Users/zhaochen/Documents/SevenKitchen
bash scripts/gate.sh status
bash scripts/session.sh start "试吃装小程序修复" --slug tasting-pack-miniapp-fixes
```

#### 切片 `S04`：多狗过敏防误报、售后去重做、免快照多套预览、员工端补发与打印上限对齐

**修改文件清单（严格限 `miniapp/`，严禁删除 `miniapp/src/pages/tasting-pack/multi-order.vue`）：**
1. `miniapp/src/pages/tasting-pack/index.vue`（约 `:578-715`）与 `miniapp/src/pages/checkout/index.vue`（约 `:2211-2269, 2651-2755`）
   - **多狗过敏核验状态精确透传（修复 `F-08`）**：
     - 详情页写入 `direct_buy_order_config` 时，同步写入 `allergyChecked: true`、`selectedDogId: activeDog?.id ?? null`、`selectedDogName: activeDog?.name ?? null`（无冲突时 `allergyWarning: null`）；
     - 结算页读取 `direct_buy_order_config` 时，凡 `allergyChecked === true`，严格采用详情页针对所选狗狗的核验结论，**不再回退扫描用户名下全部其它狗狗**；仅当 `allergyChecked !== true`（外部直达未核验）时才执行兜底核验（若带 `selectedDogId` 仅核验该狗狗）。
2. `miniapp/src/api/tastingPack.ts` 与 `miniapp/src/pages/tasting-pack/index.vue`
   - **免快照多套发货期实时预览（修复 `F-13`）**：
     - 详情页初始化、`onShow` 及点击 `1 套 / 2 套 / 3 套` 切换时，统一调用批次一新增的免登录轻量接口 `GET /api/v1/tasting-packs/:idOrCode/preview?sets=N`；未登录游客切 `2 套 / 3 套` 也能立即看到跨现货阈值后的真实预计发货日，已登录顾客浏览不再往数据库写无效定价快照；
     - 仅在顾客点击「立即购买」通过过敏确认后，调用一次 `POST /api/v1/tasting-packs/quote` 生成结算所需的 `pricingSnapshotId`。
3. `miniapp/src/pages/aftersale-apply/index.vue`（约 `:318-335`）
   - **移除试吃装无效的「申请重做」选项（修复 `F-11`）**：
     - `aftersaleTypes` 中 `REMAKE` 增加 `orderInfo.value?.type !== 'TASTING_PACK'` 过滤；试吃装售后页仅展示「申请退款」与「问题反馈/投诉」，并补充温和引导文案「如需免费补发，可直接点击下方联系客服快速安排」，彻底避免填完表单传完照片才报错及露出「现货商品」内部词。
4. `miniapp/src/pages/home/index.vue`（约 `:4232-4242`）
   - **首页起步价取真实最低价（修复 `F-12`）**：多款试吃装在售时，以 `Math.min(...items.map((i) => Number(i.unitPrice)))` 展示 `¥X起`。
5. `miniapp/src/pages/staff-orders/detail.vue` 与 `miniapp/src/pages/staff-production/print-label.vue`
   - **员工端订单详情（`staff-orders/detail.vue`）**：对已发货/已完成/售后中的试吃装订单补齐管理员「免费补发」操作入口；对未发货缺货排产阶段的试吃装对齐管理员「取消订单」入口显示条件。
   - **员工端厨房标签打印（`print-label.vue:985`）**：将试吃装标签单次打印上限从 `200` 提升至 `500`，与后台 `autoProduceBags` 上限一致。
6. `miniapp/src/pages/order-detail/index.vue`（`:1857-1865`）与 `miniapp/src/pages/orders-list/index.vue`（`:1792-1806`）及单测
   - 补齐试吃装详情页单道点击「预定」时的 `tasting_upgrade_fresh`（`mode: 'single'`）埋点与订单列表「再次购买」的 `order_buy_again` 埋点；
   - 新增行为级回归单测（多狗选无过敏狗不误弹、试吃装售后不含 `REMAKE`、首页最低起步价计算）。

**批次三收尾验证与体验版上传（严格遵守 MiniApp 硬规则）：**
1. 本地验证：`cd <worktree>/miniapp && npm test && npm run build:mp-weixin`（全部通过；明确验证 `miniapp/dist/build/mp-weixin` 构建成功，默认不同步到统一预览目录）。
2. 模块范围核对：`git diff --stat origin/main` 确认 **100% 仅含 `miniapp/` 文件**。
3. 合并与静默上传体验版（**严禁发布正式版**）：
   ```bash
   bash scripts/session.sh commit -m "fix(miniapp): 修复试吃装多狗过敏误报、售后重做选项、多套发货期预览与员工端补发"
   bash scripts/session.sh finish
   bash scripts/session.sh merge
   bash scripts/session.sh cleanup task/20270101-tasting-pack-miniapp-fixes
   cd /Users/zhaochen/Documents/SevenKitchen && bash scripts/upload-trial.sh "试吃装质量审查修复（多狗过敏、售后体验、多套发货期与员工端补发）"
   ```
4. 向老板汇报：体验版版本号 + 微信开发者工具本地可打开目录 `miniapp/dist/build/mp-weixin`。

---

### 批次四：设计基线与架构活文档同步（仅 `docs/`）

> **前置依赖**：批次一至三全部合并完结。

#### 切片 `S05`：清理旧规格文案并补齐活文档地图

**修改文件清单（严格限 `docs/`）：**
1. `docs/superpowers/specs/2026-12-15-tasting-pack-full-chain-design.md`
   - 在顶部及规格/定价/取消规则章节原位更新 2026-12-31 与本次收口后的现行有效口径（每道固定 `2 袋 × 100g`、顺丰冷链包邮一口价、详情页 `1/2/3 套` + 多狗过敏核验、现货 `PAID` 自助取消与未发货全阶段管理员联动退款取消）。
2. `docs/03_Features_and_UI_Blueprints.md` 与 `docs/07_Core_Architecture.md`
   - 补齐 `pages/tasting-pack/list`、`pages/tasting-pack/index`、`pages/tasting-pack/multi-order`（历史兼容重定向）、`pages/fresh-cart/index`（多食谱合并鲜食结算）及 `backend/src/application/tasting-pack/` 模块职责说明。

**批次四收尾：**
- 独立工位提交 → `session.sh merge` → `session.sh cleanup` → `session.sh status` 确认全仓零遗留工位与零占用门禁（仅 `docs/` 变动，不触发后端/后台部署与小程序上传）。

---

## 四、当前窗口状态表

| 切片 ID | 所属批次与模块 | 当前状态 | 必审关口 | 证据位置 / 恢复条件 |
|---|---|---|---|---|
| `S01` | 批次一（`backend/`） | 已完成并上线 | `VERIFY B` PASS | 提交 `00a1e7e3d`，已部署生产后端并通过 6 项核验 |
| `S02` | 批次一（`backend/`） | 已完成并上线 | `VERIFY B` PASS | 提交 `00a1e7e3d`（注：保留 `hasUnfrozenSpotOnly` 因 `shipping-readiness.spec.ts` 仍在测） |
| `S03` | 批次二（`admin-web/`） | 已完成并上线 | 定向单测 19/19 通过 + 正式部署构建成功 | 提交 `fe14231b8`，已部署至 `https://sevenkitchen.cloud` |
| `S04` | 批次三（`miniapp/`） | 已完成并传体验版 | 回归单测 + `build:mp-weixin` 通过 | 提交 `5fa31c850`，已执行静默上传微信体验版 `2027.01.01.1` |
| `S05` | 批次四（`docs/`） | 已完成 | 回读核实一致 | 提交 `fd9075d7b`，同步 `2026-12-15-tasting-pack-full-chain-design.md`、`03`、`07` 及本表 |
| `R2-Backend` | 二轮审查收口（`backend/`） | 已完成并上线 | `VERIFY B` PASS + 12 套 151 项单测通过 | 提交 `363a681a3`（微信未发取消放行、删批防死锁与防复活、完采/完工幂等补偿、急冻窗口精确记账、表注释清理），已部署生产后端并通过 6 项核验 |
| `R2-AdminWeb` | 二轮审查收口（`admin-web/`） | 已完成并上线 | 4 套 25 项测试（含行为级）通过 + 正式构建 1986 模块 | 提交 `498c8ccfc`（补发单点击跳转、退款类售后员工权限门禁、下架食谱快照菜名与故障区分提示），已部署至 `https://sevenkitchen.cloud` |
| `R2-MiniApp` | 二轮审查收口（`miniapp/`） | 已完成并传体验版 | 7 套 119 项测试（含行为级）通过 + `build:mp-weixin` 零警告 | 提交 `d01390b7f`（员工端售后补发与去重做、未发货试吃装底部全额退款停单开关、多套预览失败防误回退今日发、移除重复键警告），已静默上传微信体验版 **`2027.01.01.2`**（产物目录 `miniapp/dist/build/mp-weixin`） |

> **二轮独立复核（`VERIFY B`）非阻断可选备忘**：
> 1. 若某笔锅次恰巧在「提交 `PRODUCTION_IN` 入库流水」与「更新计划 `stockedSets`」之间瞬间崩溃，重放补推进状态时为防双倍加袋会跳过累加，`stockedSets` 展示值会少记该锅袋数（不影响实际冷库可用库存与订单发货）。
> 2. `alreadyStocked` 幂等重放仅重扫挂靠 `linkedProductionPlanId` 的已齐套订单，不扫描极少数无挂靠计划的手工锅次 FIFO 订单。
