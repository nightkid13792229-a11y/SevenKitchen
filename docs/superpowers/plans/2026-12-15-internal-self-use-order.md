# 管理员内部自用单一键下单与自动完结 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Enable `ADMIN` users to place 0-yuan, immediately-`PAID` internal self-use orders for Fresh Food (`FRESH_FOOD`) and Custom Recipe (`CustomRecipeOrder`) directly from miniapp checkout pages, auto-complete them upon full kitchen completion / recipe delivery, and isolate them cleanly from commercial revenue, AOV, and fake-loss displays across `backend/`, `miniapp/`, and `admin-web/`.

**Architecture:** Builds cleanly on top of Spec 1 (`task/20261215-admin-order-status-cancel`, merged to `main` first per Option A), reusing Spec 1's unified 0-yuan no-refund cancellation, stage locks, and miniapp staff custom-recipe detail page. Adds explicit `isSelfUse` boolean columns to `Order` and `CustomRecipeOrder`, fixes domain hydration and self-use-only batch cost settlement, wires completion hooks in `StaffProductionService.completeProductionTask` and `CustomRecipeDeliveryService`, and adds orthogonal `selfUseScope` filtering while exempting real self-use orders from `hideInternal`.

**Tech Stack:** NestJS + Prisma (PostgreSQL) + Jest (`backend/tests/`), uni-app Vue 3 + TypeScript + Vitest (`miniapp/`), Vue 3 + Element Plus + TypeScript + Vitest (`admin-web/`).

**Spec:** `docs/superpowers/specs/2026-12-15-internal-self-use-order-design.md`

## Global Constraints

- **Execution Prerequisite (Option A):** Before starting Task 1, rebase this worktree (`task/20261215-internal-self-use-order`) onto the latest `origin/main` AFTER Spec 1 (`task/20261215-admin-order-status-cancel`) has been merged to `main`, and ensure `node_modules` are installed (`npm install` if worktree was created with `--no-deps`).
- Work strictly inside `/Users/zhaochen/Documents/SevenKitchen/.worktrees/20261215-internal-self-use-order`; never edit or commit in `/Users/zhaochen/Documents/SevenKitchen`. Commit via `bash scripts/session.sh commit -m "..."`.
- Schema changes MUST go through Prisma migrations (`npx prisma migrate dev`), with `@map("is_self_use")` matching `docs/DATABASE_NAMING_CONVENTIONS.md`.
- Scope strictly covers `Order` (`type = FRESH_FOOD` ONLY — never `TASTING_PACK`) and `CustomRecipeOrder` (never `SupplementOrder`); never merge with gift orders (`isGift` MUST remain `false`).
- Only `ADMIN` (`role === 'ADMIN'`) may see the miniapp self-use toggle or pass `isSelfUse: true` to backend endpoints; `CUSTOMER` and `STAFF` receive `403 Forbidden`.
- Custom Recipe self-use orders MUST occupy daily external booking quota via `createOrderAtNextAvailableSlot` (no capacity bypass).
- Fresh Food self-use auto-complete MUST fire ONLY in `StaffProductionService.completeProductionTask` (when ALL packaging units of the order are completed and inventory deduction has run) or manual `OrderService.markAsFreezing` — NEVER in `uploadProductionPhotos`.
- Preserve `backend/tests/contracts/custom-recipe-redlines.spec.ts` (**GD-01**: do NOT add any new `customRecipeOrder.update`/`updateMany` call sites in `backend/src`; **GD-02**: do NOT add hardcoded status/goal label maps in custom-recipe frontend files).
- Boss decisions confirmed during Builder Check:
  - **Lightweight cost display**: record real per-order `actualCost` in `OrderCostSettlement` and show real cost without negative margin / `-100%` fake-loss styling on `Orders/Detail.vue`; do NOT create a new aggregate monthly cost/margin report page.
  - **`hideInternal` exemption**: checking「隐藏内部测试单」hides ONLY non-self-use internal test orders (`role !== 'CUSTOMER' AND isSelfUse = false`), keeping real `isSelfUse = true` orders visible; self-use visibility is controlled orthogonally by `selfUseScope` (`ALL | PAID_ONLY | SELF_USE_ONLY`).
- Never run `npm run build` in `backend/` while a local dev server is running (`npx tsc --noEmit` for typecheck). Always verify miniapp with `npm test && npm run build:mp-weixin`, and admin-web with `npm test && npm run build`.

## Review Focus

1. **Multi-pot Fresh Food self-use order where pot 1 uploads prep photos (`uploadProductionPhotos`) before pot 2 finishes:** Order transitions `IN_PRODUCTION -> FREEZING` on photo upload, MUST NOT auto-complete yet; when pot 1 completes, pot 2 is still incomplete so MUST STILL stay `FREEZING`; only when pot 2 completes (`areAllPackagingUnitsForOrderCompleted === true`) does it auto-complete `FREEZING -> COMPLETED` after inventory deduction. *(Pinned in Task 3)*
2. **Production batch containing ONLY self-use orders:** All orders in the batch auto-complete to `COMPLETED` inside `completeProductionTask` right before `checkAndCompleteBatch` runs; `checkAndCompleteBatch` MUST NOT short-circuit before calling `ProductionCostSettlementService.settleCompletedBatch(batchId)`, so real `actualCost` is still recorded in `OrderCostSettlement`. *(Pinned in Task 3)*
3. **`PrismaOrderRepository.mapToDomain` silent reset bug:** Previously never hydrated `noShippingRequired`, which would silently break `FREEZING -> COMPLETED` on every reloaded self-use order. Must hydrate both `noShippingRequired` and `isSelfUse`. *(Pinned in Task 1)*
4. **Custom Recipe `OrderDesignSubmitService` idempotent replay after delivery auto-complete + GD-01 redline count:** Self-use custom recipe jumps directly to `COMPLETED` on delivery; if slot-marking fails and retries, `submitOrderDesigns` must replay when `order.isSelfUse && order.status === COMPLETED`, and delivery updates must edit existing `.update()` calls in-place so `custom-recipe-redlines.spec.ts` stays green. *(Pinned in Task 4)*
5. **`OrderCenterService.computeTodoCounts` object-spread `OR` collision:** `foodToShip` spreads `...foodInternal` next to a top-level `OR` key; `foodInternal` MUST wrap its `isSelfUse` exemption in `AND: [{ OR: [...] }]` so pending-ship counts never drop their status filter. *(Pinned in Task 5)*

---

## File Structure Overview

- **Schema & Domain:** `backend/prisma/schema.prisma`, `backend/prisma/migrations/<ts>_internal_self_use_orders/migration.sql`, `backend/src/domain/order/order.entity.ts`, `backend/src/infrastructure/repositories/prisma-order.repository.ts`, `backend/src/infrastructure/repositories/in-memory-order.repository.ts`, `backend/src/infrastructure/repositories/file-backed-order.repository.ts`, `backend/src/domain/order/order.repository.ts`
- **Fresh Food Backend:** `backend/src/interfaces/dto/orders/create-order.dto.ts`, `backend/src/interfaces/dto/orders/order-response.dto.ts`, `backend/src/interfaces/dto/orders/admin-order-stats.dto.ts`, `backend/src/interfaces/controllers/orders.controller.ts`, `backend/src/interfaces/controllers/admin.controller.ts`, `backend/src/application/order/order.service.ts`, `backend/src/application/production/kitchen.service.ts` (`StaffProductionService`), `backend/src/application/production/production.service.ts`
- **Custom Recipe Backend:** `backend/src/application/custom-recipe/dto/custom-recipe.dto.ts`, `backend/src/interfaces/controllers/custom-recipe/custom-recipe.controller.ts`, `backend/src/interfaces/controllers/custom-recipe/admin-custom-recipe.controller.ts`, `backend/src/application/custom-recipe/custom-recipe.service.ts`, `backend/src/application/custom-recipe/custom-recipe-delivery.service.ts`, `backend/src/application/custom-recipe/order-design-submit.service.ts`, `backend/src/application/custom-recipe/custom-recipe-action-resolver.ts`, `backend/src/application/custom-recipe/custom-recipe-view.service.ts`, `backend/src/application/shipping/wechat-shipping-upload.service.ts`, `backend/src/application/recipe-designer/order-recipe-design.service.ts`
- **Order Center & Finance Backend:** `backend/src/interfaces/dto/supplement-prepack.dto.ts`, `backend/src/application/order-center/order-center.service.ts`, `backend/src/application/finance/finance-income.service.ts`
- **Miniapp:** `miniapp/src/pages/checkout/index.vue`, `miniapp/src/pages/custom-recipe/confirm.vue`, `miniapp/src/api/custom-recipe.ts`, `miniapp/src/pages/staff-order-center/index.vue`, `miniapp/src/pages/staff-orders/detail.vue`, `miniapp/src/pages/staff-custom-recipe/detail.vue`, `miniapp/src/pages/orders-list/index.vue`, `miniapp/src/pages/order-detail/index.vue`, `miniapp/src/pages/custom-recipe/order-detail.vue`
- **Admin Web:** `admin-web/src/api/orderCenter.ts`, `admin-web/src/views/OrderCenter/orderCenterHelpers.ts`, `admin-web/src/views/OrderCenter/index.vue`, `admin-web/src/types/order.ts`, `admin-web/src/types/orderRecipeDesign.ts`, `admin-web/src/views/Orders/Detail.vue`, `admin-web/src/views/CustomRecipes/OrderDetail.vue`, `admin-web/src/views/RecipeDesigner/OrderDesignWorkspace.vue`, `admin-web/src/views/Dashboard.vue`

---

### Task 1: Schema Migration (`isSelfUse`) & `Order` Domain Hydration Fix

**Files:**
- Modify: `backend/prisma/schema.prisma:10-101,3120-3344`
- Create: `backend/prisma/migrations/<timestamp>_internal_self_use_orders/migration.sql`
- Modify: `backend/src/domain/order/order.entity.ts:100-175`
- Modify: `backend/src/infrastructure/repositories/prisma-order.repository.ts:89-139,176-219,248-358`
- Test: `backend/tests/domain/order/order.entity.spec.ts`

**Interfaces:**
- Produces:
  - `Order.isSelfUse: Boolean @default(false) @map("is_self_use")` + `@@index([isSelfUse])`
  - `CustomRecipeOrder.isSelfUse: Boolean @default(false) @map("is_self_use")` + `@@index([isSelfUse])`
  - `Order.isSelfUse: boolean` class property (default `false`, following `payerAccount` pattern at `order.entity.ts:122`) hydrated in `Order.fromPrismaData` and persisted/hydrated in `PrismaOrderRepository.save` & `mapToDomain` (alongside fixing the missing `noShippingRequired` hydration at `prisma-order.repository.ts:350-357`).

- [ ] **Step 1: Add `isSelfUse` to `Order` and `CustomRecipeOrder` in `backend/prisma/schema.prisma` and run migration**

Run: `cd backend && npx prisma validate && npx prisma migrate dev --name internal_self_use_orders`
Expected: Migration created and applied cleanly, Prisma Client regenerated.

- [ ] **Step 2: Write failing unit tests for `Order.isSelfUse` & `noShippingRequired` hydration and `FREEZING -> COMPLETED`**

Add tests in `backend/tests/domain/order/order.entity.spec.ts`:
- `fromPrismaData preserves noShippingRequired=true and isSelfUse=true`.
- `Order with noShippingRequired=true & isSelfUse=true transitions FREEZING -> COMPLETED via markAsNoShippingRequired`.
- `PrismaOrderRepository.mapToDomain` (mocked unit test or repository spec) hydrates both `noShippingRequired` and `isSelfUse`.

- [ ] **Step 3: Run tests to verify failure**

Run: `cd backend && npx jest tests/domain/order/order.entity.spec.ts`
Expected: FAIL.

- [ ] **Step 4: Implement `Order.isSelfUse` and fix `PrismaOrderRepository.save` / `mapToDomain`**

Hydrate `Boolean((record as any).noShippingRequired)` and assign `order.isSelfUse = Boolean((record as any).isSelfUse)` inside `mapToDomain`, and persist `isSelfUse: order.isSelfUse ?? false` in both create and update branches of `save()`.

- [ ] **Step 5: Run tests to verify pass & commit**

Run: `cd backend && npx jest tests/domain/order/order.entity.spec.ts`
Expected: PASS.
Run: `bash scripts/session.sh commit -m "chore(db,order): 新增鲜食与定制食谱 isSelfUse 字段并修复仓储字段还原"`

---

### Task 2: Fresh Food Self-Use One-Click Checkout Backend

**Files:**
- Modify: `backend/src/interfaces/dto/orders/create-order.dto.ts:115-180`
- Modify: `backend/src/interfaces/dto/orders/order-response.dto.ts:198-542,544-648`
- Modify: `backend/src/interfaces/controllers/orders.controller.ts:108-174,1268-1530`
- Modify: `backend/src/interfaces/controllers/admin.controller.ts:2877-2985`
- Modify: `backend/src/application/order/order.service.ts:168-196,1365-1624`
- Test: `backend/tests/interfaces/controllers/orders.controller.spec.ts`
- Test: `backend/tests/application/order/order.service.spec.ts`

**Interfaces:**
- Consumes: `Order.isSelfUse` & `PrismaOrderRepository` (Task 1), `RequestUser.role`.
- Produces:
  - `POST /api/v1/orders` accepting `CreateOrderDto.isSelfUse?: boolean`:
    - Non-`ADMIN` sending `isSelfUse: true` -> `403 Forbidden` (ensure `OrdersController.createOrder` rethrows `ForbiddenException`!).
    - `type !== OrderType.FRESH_FOOD` (e.g. `TASTING_PACK`) with `isSelfUse: true` -> `400 Bad Request`.
    - `ADMIN` + `FRESH_FOOD` + `isSelfUse: true`: skips `addressId` requirement (`addressId = undefined`, `shippingAddressSnapshot = null`), preserves full `pricingBreakdownSnapshot` (with `ingredientDetails` & estimated costs), sets `amountProduct = 0`, `amountShipping = 0`, `amountTotal = 0`, `status = OrderStatus.PAID`, `paidAt = now`, `paymentStatus = 'SUCCESS'`, `paymentMethod = 'SELF_USE'`, `noShippingRequired = true`, `isSelfUse = true`, marks snapshot used, logs `OrderStatusHistory` (`actorType: 'admin'`, `actorId`) and `OrderOperationLog` (`action: 'SELF_USE_CREATE'`).
  - `OrderDto`, `OrderSummaryDto`, and `AdminOrderDto` include `isSelfUse: boolean`.

- [ ] **Step 1: Write failing tests for Fresh Food self-use creation, `STAFF`/`CUSTOMER` 403, `TASTING_PACK` 400, and snapshot cost preservation**

In `orders.controller.spec.ts` and `order.service.spec.ts`:
- `rejects CUSTOMER and STAFF passing isSelfUse=true with ForbiddenException (403)`.
- `rejects TASTING_PACK with isSelfUse=true with BadRequestException (400)`.
- `ADMIN creating FRESH_FOOD with isSelfUse=true and no addressId creates PAID 0-yuan order with noShippingRequired=true, isSelfUse=true, paymentMethod='SELF_USE', intact pricingBreakdownSnapshot.ingredientDetails, statusHistory, and operationLog`.

- [ ] **Step 2: Run tests to verify failure**

Run: `cd backend && npx jest tests/interfaces/controllers/orders.controller.spec.ts tests/application/order/order.service.spec.ts`
Expected: FAIL.

- [ ] **Step 3: Implement DTO fields, role guard in `OrdersController`, and self-use branch in `OrderService.createOrderFromSnapshot`**

Also map `isSelfUse` in `OrdersController.mapOrderToDto`, `mapOrderToSummaryDto`, and `AdminController.mapOrderToAdminDto`.

- [ ] **Step 4: Run tests to verify pass & commit**

Run: `cd backend && npx jest tests/interfaces/controllers/orders.controller.spec.ts tests/application/order/order.service.spec.ts`
Expected: PASS.
Run: `bash scripts/session.sh commit -m "feat(order): 支持管理员鲜食内部自用单一步生成0元已付款免发货订单"`

---

### Task 3: Fresh Food Self-Use Auto-Complete on Production Completion & Cost Settlement Fix

**Files:**
- Modify: `backend/src/application/production/kitchen.service.ts:59-80,919-1071` (`StaffProductionService`)
- Modify: `backend/src/application/production/production.service.ts:1220-1352` (`checkAndCompleteBatch`)
- Modify: `backend/src/application/order/order.service.ts:210-230,603-698,4423-4447` (`getOrderFinancialSummary`, `markAsFreezing`)
- Test: `backend/tests/application/kitchen/kitchen.service.spec.ts`
- Test: `backend/tests/application/order/order-financial-summary.spec.ts`
- Create/Extend Test: `backend/tests/application/production/production-self-use-autocomplete.spec.ts`

**Interfaces:**
- Consumes: `Order.isSelfUse`, `Order.markAsNoShippingRequired()`, `StaffProductionService.areAllPackagingUnitsForOrderCompleted`, `ProductionCostSettlementService.settleCompletedBatch`.
- Produces:
  - `StaffProductionService.completeProductionTask`: for each affected order in `IN_PRODUCTION` or (`FREEZING && order.isSelfUse`), once `areAllPackagingUnitsForOrderCompleted(order, batch)` is `true` and inventory deduction ran, moves `IN_PRODUCTION -> FREEZING` (if needed) and immediately transitions `isSelfUse` orders `FREEZING -> COMPLETED` via `markAsNoShippingRequired()` + logs `OrderStatusHistory` (`actorType: 'system'`, `metadata: { triggeredBy: 'self_use_auto_complete', unitId, batchId }`).
  - `StaffProductionService.uploadProductionPhotos`: explicitly NEVER auto-completes self-use orders.
  - `ProductionService.checkAndCompleteBatch`: includes `OrderStatus.COMPLETED` (or always runs `settleCompletedBatch(batchId)` when `orderItemIds.length > 0`) so self-use-only batches always write `OrderCostSettlement.actualCost`.
  - `OrderService.markAsFreezing`: auto-completes `isSelfUse` orders to `COMPLETED` as fallback.
  - `OrderFinancialSummaryDto`: adds `isSelfUse: boolean`; keeps `estimatedCost` & `actualCost` accurate while setting `estimatedMargin: null` and `actualMargin: null` when `order.isSelfUse === true`.

- [ ] **Step 1: Write failing tests for multi-pot auto-complete, photo-upload non-completion, self-use-only batch settlement, and single-order financial summary**

Assert:
- `uploadProductionPhotos` on a self-use order moves `IN_PRODUCTION -> FREEZING` and NEVER sets `COMPLETED`.
- Multi-pot self-use order (2 packaging units, already `FREEZING` after photo upload): completing pot 1 leaves order `FREEZING`; completing pot 2 transitions it `FREEZING -> COMPLETED` (`completedAt` set, `noShippingRequired = true`, statusHistory appended) with zero shipping notification.
- `checkAndCompleteBatch` on a batch whose ONLY order is a self-use order already in `COMPLETED` STILL invokes `productionCostSettlementService.settleCompletedBatch(batchId)` and records `actualCost > 0`.
- `OrderService.markAsFreezing` on a self-use order auto-completes to `COMPLETED`.
- `getOrderFinancialSummary` for a self-use order returns `isSelfUse: true, revenue: 0, actualCost: <real cost>, estimatedMargin: null, actualMargin: null`.

- [ ] **Step 2: Run tests to verify failure**

Run: `cd backend && npx jest tests/application/production/production-self-use-autocomplete.spec.ts tests/application/kitchen/kitchen.service.spec.ts tests/application/order/order-financial-summary.spec.ts`
Expected: FAIL.

- [ ] **Step 3: Implement auto-complete in `StaffProductionService` & `OrderService.markAsFreezing`, fix `checkAndCompleteBatch`, and update `getOrderFinancialSummary`**

Inject `@Optional() @Inject(ORDER_STATUS_HISTORY_REPOSITORY)` in `StaffProductionService` so existing mocks don't break.

- [ ] **Step 4: Run tests to verify pass & commit**

Run: `cd backend && npx jest tests/application/production/production-self-use-autocomplete.spec.ts tests/application/kitchen/kitchen.service.spec.ts tests/application/order/order-financial-summary.spec.ts`
Expected: PASS.
Run: `bash scripts/session.sh commit -m "feat(production): 鲜食自用单全部锅次完工自动结案、修复纯自用批成本结算与去假亏损口径"`

---

### Task 4: Custom Recipe Self-Use Checkout, Quota Occupancy, Delivery Auto-Complete & Redline Guard

**Files:**
- Modify: `backend/src/application/custom-recipe/dto/custom-recipe.dto.ts:101-260`
- Modify: `backend/src/interfaces/controllers/custom-recipe/custom-recipe.controller.ts:75-255,413-480`
- Modify: `backend/src/interfaces/controllers/custom-recipe/admin-custom-recipe.controller.ts:434-460,693-860`
- Modify: `backend/src/application/custom-recipe/custom-recipe.service.ts:597-739`
- Modify: `backend/src/application/custom-recipe/custom-recipe-delivery.service.ts:114-311,321-530,555-840,1223-1240`
- Modify: `backend/src/application/custom-recipe/order-design-submit.service.ts:113-204`
- Modify: `backend/src/application/custom-recipe/custom-recipe-action-resolver.ts:160-385`
- Modify: `backend/src/application/custom-recipe/custom-recipe-view.service.ts`
- Modify: `backend/src/application/shipping/wechat-shipping-upload.service.ts:390-435`
- Modify: `backend/src/application/recipe-designer/order-recipe-design.service.ts:159-215,837-875`
- Test: `backend/tests/controllers/custom-recipe.submit-order.spec.ts`
- Test: `backend/tests/application/custom-recipe/custom-recipe-delivery.service.spec.ts`
- Test: `backend/tests/application/custom-recipe/custom-recipe-delivery-batch.spec.ts`
- Test: `backend/tests/application/custom-recipe/custom-recipe-redeliver-batch.spec.ts`
- Test: `backend/tests/application/custom-recipe/order-design-submit.service.spec.ts`
- Test: `backend/tests/application/custom-recipe/custom-recipe-action-resolver.spec.ts`
- Test: `backend/tests/contracts/custom-recipe-redlines.spec.ts`

**Interfaces:**
- Consumes: `CustomRecipeOrder.isSelfUse` (Task 1), `syncPaidOrderToHealthProfile`, `createOrderAtNextAvailableSlot`.
- Produces:
  - `POST /api/v1/custom-recipe/orders` accepting `isSelfUse?: boolean`: non-`ADMIN` gets `403 Forbidden`; `ADMIN` occupies daily schedule slot via `createOrderAtNextAvailableSlot`, creates `status = PAID`, `isSelfUse = true`, `isGift = false`, `amount = 0`, `actualPaidAmount = 0`, `paymentChannel = 'SELF_USE'`, `paymentConfirmedAt = now`, preserves quote snapshot, immediately runs `syncPaidOrderToHealthProfile(created.id)`, and returns `{ ..., status: 'PAID', isSelfUse: true }`.
  - `deliver`, `deliverBatch`, and `redeliverBatchItems`: update the **existing** `tx.customRecipeOrder.update(...)` call in-place (zero new `.update()` call sites so GD-01 passes!) to write `status: CustomRecipeStatus.COMPLETED`, `deliveredAt: now`, `completedAt: now`, `autoCompleteAt: null` when `order.isSelfUse === true`; skip `uploadWechatVirtualShippingSafely` when `order.isSelfUse === true`; preserve in-app `DELIVERY` notification.
  - `OrderDesignSubmitService.submitOrderDesigns`: replays `replayDeliveredOrder` when `order.status === DELIVERED || (order.isSelfUse && order.status === COMPLETED)`.
  - `CustomRecipeActionResolver`: suppresses `CONFIRM_RECEIPT` and `APPLY_AFTERSALE` when `ctx.isSelfUse`, keeps `VIEW_DELIVERY` / `ORDER_FINISHED_FOOD` / staff redeliver, and adjusts `CANCEL_SELF` copy to no-refund when `isSelfUse && PAID`.
  - `OrderRecipeDesignService.getWorkspace`: returns `isSelfUse: Boolean(order.isSelfUse)`.

- [ ] **Step 1: Write failing tests covering self-use creation + quota booking + health sync, delivery auto-complete across all 3 paths, replay idempotency, WeChat virtual shipping skip, and action resolver**

Assert:
- Non-`ADMIN` calling `POST /api/v1/custom-recipe/orders` with `isSelfUse: true` gets `403`.
- `ADMIN` calling with `isSelfUse: true` occupies schedule slot (`createOrderAtNextAvailableSlot`), creates `PAID` order with `amount = 0, isSelfUse = true, isGift = false, paymentChannel = 'SELF_USE'`, and calls `syncPaidOrderToHealthProfile`.
- `deliver`, `deliverBatch`, and `redeliverBatchItems` set `status: COMPLETED, deliveredAt: now, completedAt: now, autoCompleteAt: null` for `isSelfUse = true` and do NOT call `uploadVirtualForCustomRecipeOrder`.
- `OrderDesignSubmitService.submitOrderDesigns` replays cleanly when `order.isSelfUse === true && order.status === COMPLETED` with remaining `READY` slots.
- `CustomRecipeActionResolver` omits `CONFIRM_RECEIPT` and `APPLY_AFTERSALE` for `isSelfUse` orders while keeping `VIEW_DELIVERY` and staff `DELIVER`.

- [ ] **Step 2: Run tests to verify failure**

Run: `cd backend && npx jest tests/controllers/custom-recipe.submit-order.spec.ts tests/application/custom-recipe/custom-recipe-delivery.service.spec.ts tests/application/custom-recipe/custom-recipe-delivery-batch.spec.ts tests/application/custom-recipe/custom-recipe-redeliver-batch.spec.ts tests/application/custom-recipe/order-design-submit.service.spec.ts tests/application/custom-recipe/custom-recipe-action-resolver.spec.ts`
Expected: FAIL.

- [ ] **Step 3: Implement custom recipe self-use creation, delivery auto-complete, replay, and views**

Keep `deliver`, `deliverBatch`, and `redeliverBatchItems` modifying their existing `tx.customRecipeOrder.update` statements in-place (never add extra `.update` calls!).

- [ ] **Step 4: Run tests including GD-01/GD-02 redline contract spec & commit**

Run: `cd backend && npx jest tests/controllers/custom-recipe.submit-order.spec.ts tests/application/custom-recipe/custom-recipe-delivery.service.spec.ts tests/application/custom-recipe/custom-recipe-delivery-batch.spec.ts tests/application/custom-recipe/custom-recipe-redeliver-batch.spec.ts tests/application/custom-recipe/order-design-submit.service.spec.ts tests/application/custom-recipe/custom-recipe-action-resolver.spec.ts tests/contracts/custom-recipe-redlines.spec.ts`
Expected: PASS (0 redline violations).
Run: `bash scripts/session.sh commit -m "feat(custom-recipe): 支持定制食谱内部自用单占名额下单、健康同步与交付自动完成"`

---

### Task 5: Order Center (`hideInternal` Exemption & `selfUseScope`), Finance Isolation & Dashboard Stats Split

**Files:**
- Modify: `backend/src/interfaces/dto/supplement-prepack.dto.ts:148-285`
- Modify: `backend/src/application/order-center/order-center.service.ts:97-237,393-677,782-1065,1348-1939`
- Modify: `backend/src/application/finance/finance-income.service.ts:91-170,307-395,545-600`
- Modify: `backend/src/domain/order/order.repository.ts:69-82`
- Modify: `backend/src/infrastructure/repositories/prisma-order.repository.ts:550-624`
- Modify: `backend/src/infrastructure/repositories/in-memory-order.repository.ts:134-180`
- Modify: `backend/src/infrastructure/repositories/file-backed-order.repository.ts:413-460`
- Modify: `backend/src/interfaces/dto/orders/admin-order-stats.dto.ts:7-58`
- Modify: `backend/src/interfaces/controllers/admin.controller.ts:1652-1682`
- Test: `backend/tests/application/order-center/order-center.service.spec.ts`
- Test: `backend/tests/application/order-center/order-center-redesign.service.spec.ts`
- Test: `backend/tests/application/finance/finance-income.service.spec.ts`
- Test: `backend/tests/interfaces/controllers/admin.controller.spec.ts`

**Interfaces:**
- Consumes: `Order.isSelfUse`, `CustomRecipeOrder.isSelfUse` (Task 1).
- Produces:
  - `OrderCenterQuery.selfUseScope?: 'ALL' | 'PAID_ONLY' | 'SELF_USE_ONLY'`, `OrderCenterItem.isSelfUse: boolean`, `OrderCenterSummary.paidOrderCount: number` & `selfUseOrderCount: number`.
  - `hideInternal` predicate in `buildFoodWhere`, `buildCustomWhere`, and `computeTodoCounts`: `{ AND: [{ OR: [{ customerId: { notIn: ctx.internalUserIds } }, { isSelfUse: true }] }] }` (exempts real self-use orders from hidden internal test orders without colliding with `foodToShip`'s top-level `OR`).
  - `FinanceIncomeService`: explicitly excludes `isSelfUse: true` and `'SELF_USE'` from both Fresh Food and Custom Recipe income & WeChat fee calculations.
  - `OrderRepository.getStats()` & `AdminOrderStatsDto`: preserves all existing fields (`total`, `todayNew`, `paidRevenue` with `isSelfUse: false`, and full operational queue counts) and adds `paidOrderCount`, `selfUseOrderCount`, `todayPaidNew`, `todaySelfUseNew`.

- [ ] **Step 1: Write failing tests for `hideInternal` exemption, `selfUseScope` filtering, `computeTodoCounts` non-collision, finance exclusion, and `getStats()` split**

Assert:
- `OrderCenterService.list({ hideInternal: true })` hides non-self-use orders by ADMIN/STAFF while KEEPING `isSelfUse: true` orders in list, summary, and `computeTodoCounts` (including `foodToShip` without overwriting `OR`).
- `OrderCenterService.list({ hideInternal: true, selfUseScope: 'SELF_USE_ONLY' })` returns self-use Fresh Food & Custom Recipe orders (NOT 0) and 0 Supplement orders; `selfUseScope: 'PAID_ONLY'` returns only `isSelfUse: false` orders.
- `OrderCenterService` summary returns accurate `paidOrderCount` and `selfUseOrderCount`.
- `FinanceIncomeService` excludes Fresh Food (`isSelfUse: true`) and Custom Recipe (`isSelfUse: true`) orders even if a rogue non-zero amount existed, producing 0 income and 0 WeChat fee.
- `PrismaOrderRepository.getStats()` returns `paidOrderCount + selfUseOrderCount === total` and `todayPaidNew + todaySelfUseNew === todayNew` while status queue counts include self-use orders.

- [ ] **Step 2: Run tests to verify failure**

Run: `cd backend && npx jest tests/application/order-center/order-center.service.spec.ts tests/application/order-center/order-center-redesign.service.spec.ts tests/application/finance/finance-income.service.spec.ts tests/interfaces/controllers/admin.controller.spec.ts`
Expected: FAIL.

- [ ] **Step 3: Implement `OrderCenterService`, `FinanceIncomeService`, and all 3 `OrderRepository.getStats()` implementations + DTO**

Ensure `in-memory-order.repository.ts` and `file-backed-order.repository.ts` also return `paidOrderCount`, `selfUseOrderCount`, `todayPaidNew`, `todaySelfUseNew` so TypeScript compiles cleanly everywhere.

- [ ] **Step 4: Run tests to verify pass & commit**

Run: `cd backend && npx jest tests/application/order-center/order-center.service.spec.ts tests/application/order-center/order-center-redesign.service.spec.ts tests/application/finance/finance-income.service.spec.ts tests/interfaces/controllers/admin.controller.spec.ts`
Expected: PASS.
Run: `bash scripts/session.sh commit -m "feat(order-center,finance): 实现自用单筛选、隐藏测试单豁免自用、财务隔离与看板单量拆分"`

---

### Task 6: Miniapp Self-Use Checkout Flows (`checkout/index.vue` & `custom-recipe/confirm.vue`)

**Files:**
- Modify: `miniapp/src/pages/checkout/index.vue:1-110,235-315,580-605,1310-1455`
- Modify: `miniapp/src/pages/custom-recipe/confirm.vue:16-30,185-275,695-720,1104-1226`
- Modify: `miniapp/src/api/custom-recipe.ts` (add `isSelfUse?: boolean` to submit payload & response type)
- Test: `miniapp/src/pages/checkout.regression.spec.ts`
- Test: `miniapp/src/pages/custom-recipe-confirm.regression.spec.ts`

**Interfaces:**
- Consumes: Task 2 (`POST /orders` with `isSelfUse: true`), Task 4 (`POST /custom-recipe/orders` with `isSelfUse: true`), `getStoredUser()` (`miniapp/src/utils/account.ts`).

- [ ] **Step 1: Write failing miniapp regression tests for both checkout pages**

Assert:
- `checkout/index.vue`: renders「内部自用单」switch ONLY when `isAdmin && !isStockOrder` (default off); when enabled, hides address card, skips address requirement in `canSubmitOrder` and `submitOrder`, updates delivery hint to「厨房制作完工并进入急冻后，订单将自动完成」, shows `¥0.00` +「提交内部自用单（免支付）」, sends `isSelfUse: true` without `addressId`, and skips `/orders/:id/confirm` & `createWechatPayment`.
- `custom-recipe/confirm.vue`: renders「内部自用单」switch ONLY when `isAdmin && !createdOrder` (default off); when enabled, shows「照常占用当天对外接单名额」, shows `¥0.00` +「提交内部自用单（免支付）」, passes `isSelfUse: true`, skips `payCreatedOrder()`, retains/cleans drafts, and redirects directly to the created order.

- [ ] **Step 2: Run miniapp tests to verify failure**

Run: `cd miniapp && npx vitest run src/pages/checkout.regression.spec.ts src/pages/custom-recipe-confirm.regression.spec.ts`
Expected: FAIL.

- [ ] **Step 3: Implement self-use toggle and zero-pay submission flow in both miniapp pages**

Check `getStoredUser()?.role === 'ADMIN'` cleanly in `onShow`/`computed` (consistent with `staff-order-center/index.vue`).

- [ ] **Step 4: Run miniapp tests to verify pass & commit**

Run: `cd miniapp && npx vitest run src/pages/checkout.regression.spec.ts src/pages/custom-recipe-confirm.regression.spec.ts`
Expected: PASS.
Run: `bash scripts/session.sh commit -m "feat(miniapp): 鲜食结算页与定制确认页新增管理员内部自用单开关与免支付直达"`

---

### Task 7: Miniapp Self-Use Badges, Order Center Filter & Staff/Customer Detail Views

**Files:**
- Modify: `miniapp/src/pages/staff-order-center/index.vue:65-185,259-317,475-500`
- Modify: `miniapp/src/pages/staff-orders/detail.vue:11-45,300-325,530-575,1285-1330`
- Modify: `miniapp/src/pages/staff-custom-recipe/detail.vue` (created by Spec 1)
- Modify: `miniapp/src/pages/orders-list/index.vue`
- Modify: `miniapp/src/pages/order-detail/index.vue`
- Modify: `miniapp/src/pages/custom-recipe/order-detail.vue`
- Test: `miniapp/src/pages/staff-order-center.regression.spec.ts`
- Test: `miniapp/src/pages/staff-orders.regression.spec.ts`
- Test: `miniapp/src/pages/staff-custom-recipe-detail.regression.spec.ts`
- Test: `miniapp/src/pages/orders-list.regression.spec.ts`
- Test: `miniapp/src/pages/order-detail.regression.spec.ts`
- Test: `miniapp/src/pages/custom-recipe/order-detail.s1.regression.spec.ts`

**Interfaces:**
- Consumes: Task 5 `OrderCenterItem.isSelfUse` & `selfUseScope` query param, Task 2/4 `isSelfUse` fields on detail DTOs.

- [ ] **Step 1: Write failing regression tests for miniapp badges, filter, and self-use action suppression**

Assert:
- `staff-order-center/index.vue` renders `selfUseScope` filter (`全部 / 仅付费单 / 仅自用单`), displays distinct「自用」tag (`item.isSelfUse`) and `内部自用 ¥0.00`.
- `staff-orders/detail.vue` displays「自用」tag,「制作完工已自动完成（内部自用）」when `isSelfUse && COMPLETED`, maps `'SELF_USE' -> '内部自用'`, suppresses missing-address warning & refund/aftersale triggers for `isSelfUse`.
- `staff-custom-recipe/detail.vue` displays「自用」tag &「交付即自动完成（内部自用）」and hides offline refund trigger on `isSelfUse` orders.
- Customer `orders-list`, `order-detail`, and `custom-recipe/order-detail` show「内部自用」tag and hide pay / confirm-receipt / aftersale / refund buttons when `isSelfUse`.

- [ ] **Step 2: Run miniapp tests to verify failure**

Run: `cd miniapp && npx vitest run src/pages/staff-order-center.regression.spec.ts src/pages/staff-orders.regression.spec.ts src/pages/staff-custom-recipe-detail.regression.spec.ts src/pages/orders-list.regression.spec.ts src/pages/order-detail.regression.spec.ts src/pages/custom-recipe/order-detail.s1.regression.spec.ts`
Expected: FAIL.

- [ ] **Step 3: Implement miniapp tags, filter, and detail view adjustments**

Use a cyan/slate pill style for「自用」clearly distinct from「赠送」. Do NOT introduce hardcoded custom-recipe status label maps (keep GD-02 clean).

- [ ] **Step 4: Run miniapp tests to verify pass & commit**

Run: `cd miniapp && npx vitest run src/pages/staff-order-center.regression.spec.ts src/pages/staff-orders.regression.spec.ts src/pages/staff-custom-recipe-detail.regression.spec.ts src/pages/orders-list.regression.spec.ts src/pages/order-detail.regression.spec.ts src/pages/custom-recipe/order-detail.s1.regression.spec.ts`
Expected: PASS.
Run: `bash scripts/session.sh commit -m "feat(miniapp): 订单中心与详情页补齐自用单标签、筛选与状态文案"`

---

### Task 8: Admin Web Self-Use Tags, Order Center Filter, Single-Order Cost Display, Dashboard Split & Full Verification

**Files:**
- Modify: `admin-web/src/api/orderCenter.ts:84-175`
- Modify: `admin-web/src/views/OrderCenter/orderCenterHelpers.ts:20-35,105-135,345-485`
- Modify: `admin-web/src/views/OrderCenter/index.vue:149-350`
- Modify: `admin-web/src/types/order.ts:103-140,199-285`
- Modify: `admin-web/src/types/orderRecipeDesign.ts`
- Modify: `admin-web/src/views/Orders/Detail.vue:70-180,328-430`
- Modify: `admin-web/src/views/CustomRecipes/OrderDetail.vue:15-95,820-865,1360-1380,1585-1605`
- Modify: `admin-web/src/views/RecipeDesigner/OrderDesignWorkspace.vue:1-25`
- Modify: `admin-web/src/views/Dashboard.vue:135-255`
- Test: `admin-web/src/views/OrderCenter/orderCenterHelpers.spec.ts`
- Test: `admin-web/src/views/OrderCenter/orderCenter.regression.spec.ts`
- Test: `admin-web/src/views/CustomRecipes/customRecipeOrderPage.regression.spec.ts`
- Test: `admin-web/src/views/RecipeDesigner/orderDesignWorkspace.regression.spec.ts`

**Interfaces:**
- Consumes: Task 5 OrderCenter & Dashboard stats APIs, Task 3 `OrderFinancialSummaryDto.isSelfUse`, Task 4 `OrderDesignWorkspace.isSelfUse`.

- [ ] **Step 1: Write failing admin-web unit & regression tests**

Assert:
- `orderCenterHelpers.spec.ts`: `resolveSettlementBadge` returns `{ label: '内部自用', kind: 'self_use' }` for `isSelfUse: true` or `paymentMethod: 'SELF_USE'`; `parseOrderCenterQuery` / `serializeOrderCenterQuery` round-trip `selfUseScope`.
- `orderCenter.regression.spec.ts`: `OrderCenter/index.vue` renders `selfUseScope` filter alongside `hideInternal`, splits summary into paid vs self-use counts, and shows「自用」tag (not danger「内部测试」) on self-use rows.
- `Orders/Detail.vue` renders「自用」badge, shows real `estimatedCost` / `actualCost`, and hides negative margin / `-100%` loss indicators when `isSelfUse` is true.
- `CustomRecipes/OrderDetail.vue` & `OrderDesignWorkspace.vue` render「自用」tag.
- `Dashboard.vue` renders commercial-paid vs self-use split in `note` on `总订单数` and `今日新增订单` cards.

- [ ] **Step 2: Run admin-web tests to verify failure**

Run: `cd admin-web && npm test`
Expected: FAIL on newly added tests.

- [ ] **Step 3: Implement admin-web tags, filters, single-order cost display, and Dashboard split**

Ensure `Orders/Detail.vue` maps `paymentMethod === 'SELF_USE'` to `'内部自用'` and displays real ingredient cost cleanly without red negative-margin text; do NOT add any new aggregate cost/margin report page (Boss decision).

- [ ] **Step 4: Run full cross-module verification across backend, miniapp, and admin-web**

Run:
1. `cd backend && npm test && npx tsc --noEmit` (confirm `tests/contracts/custom-recipe-redlines.spec.ts` passes!)
2. `cd miniapp && npm test && npm run build:mp-weixin`
3. `cd admin-web && npm test && npm run build`

Expected: All tests PASS, zero TypeScript errors, miniapp `dist/build/mp-weixin` builds cleanly, admin-web production build succeeds.

- [ ] **Step 5: Commit**

Run: `bash scripts/session.sh commit -m "feat(admin-web): 电脑后台补齐自用单标签、订单中心筛选、单笔成本去假亏损与首页看板拆分"`
