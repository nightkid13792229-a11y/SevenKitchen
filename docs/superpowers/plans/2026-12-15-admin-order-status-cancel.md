# 小程序订单中心管理员状态管理（含取消订单）与统一订单状态机 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Unify order cancellation state machines, refund-coupled cancellation, and anti-misclick admin controls across Fresh Food (including Tasting Pack), Supplement, and Custom Recipe orders in `backend/`, `miniapp/`, and `admin-web/`.

**Architecture:** Enforce money-order consistency and stage locks in backend services/controllers first (`AdminGuard` + real `actorId`, strict WeChat `SUCCESS`-before-cancel with hard locks during `PROCESSING`, single-transaction full-amount offline refund + cancel, and new child tables for custom-recipe/supplement offline refunds so legacy `MANUAL` supplement financials remain untouched). Then expose unified `cancel-preview` + `cancel` endpoints consumed by a shared miniapp `AdminCancelOrderDrawer` component, a new miniapp staff custom-recipe detail page, restored fresh-food dog-switcher, and aligned `admin-web` dialogs.

**Tech Stack:** NestJS + Prisma (PostgreSQL) + Jest (`backend/tests/`), uni-app Vue 3 + TypeScript + Vitest (`miniapp/`), Vue 3 + Element Plus + TypeScript + Vitest (`admin-web/`).

**Spec:** `docs/superpowers/specs/2026-12-15-admin-order-status-cancel-design.md`

## Global Constraints

- Work strictly inside the task worktree `/Users/zhaochen/Documents/SevenKitchen/.worktrees/20261215-admin-order-status-cancel` (branch `task/20261215-admin-order-status-cancel`); never edit or commit in `/Users/zhaochen/Documents/SevenKitchen`. Commit via `bash scripts/session.sh commit -m "..."`.
- Database schema changes MUST go through Prisma migrations (`npx prisma migrate dev`), with explicit `@map` / `@@map` snake_case mappings matching `docs/DATABASE_NAMING_CONVENTIONS.md`.
- Only `ADMIN` (`role === 'ADMIN'`) may see or call admin cancel, confirm-payment, or offline-refund endpoints; `STAFF` gets 403 on backend and never renders admin danger actions on frontend.
- Every admin cancel & refund write MUST record real `actorId` (never `null`).
- Stage locks: Fresh Food locked from `PURCHASING` onward; Tasting Pack & Supplement locked from `SHIPPED` onward (and legacy `PACKING` / `PACKED` Supplement locked); Custom Recipe locked from `IN_PROGRESS` onward (direct cancel forbidden; customer-initiated aftersale refund approval remains allowed).
- Boss decision 1A: During Fresh Food `PURCHASING` / `IN_PRODUCTION` / `FREEZING`, bottom WeChat refund and offline refund MUST enforce `settledRefund + amount < amountTotal` (strictly partial); `cancelOrder` toggle only available on cancellable `PAID` orders.
- Boss decision 2A: Custom Recipe supports standalone non-status-changing offline refund registration (multiple partial/full up to paid amount, voidable with reason).
- Boss decision 3A: Offline-refund-and-cancel locks refund amount read-only to exact remaining balance (`amount === remaining`) on both frontend and backend.
- Boss decision 4A: Historical `SupplementOrder.paymentMethod = 'MANUAL'` rows MUST keep their existing financial classification (`isOnline = true`); new manual confirmations write `OFFLINE_WECHAT | OFFLINE_ALIPAY | OTHER` + `payerAccount`; new supplement offline refunds NEVER mark `isOnline = true` or claw back WeChat fees.
- Never run `npm run build` in `backend/` while a local dev server is running (`npx tsc --noEmit` for typecheck; only run full build when no dev server shares the worktree). Always verify miniapp with `npm test` and `npm run build:mp-weixin`, and admin-web with `npm test` and `npm run build`.

## Review Focus

1. **Legacy `SupplementOrder` with `paymentMethod = 'MANUAL'` cancelled after launch:** Must take the offline-refund-and-cancel path into `SupplementOfflineRefund` (`isOnline = false`, no WeChat fee clawback) without altering historical income rows for `MANUAL` orders. *(Pinned in Task 4 & Task 6)*
2. **WeChat refund returns `PROCESSING` and later webhook fails (`ABNORMAL` / `CLOSED`) or is missed:** Order MUST remain `PAID` while locked from purchasing/shipping/start-making/delivery; missed webhook is reconciled by active refund query (`GET /v3/refund/domestic/refunds/{out_refund_no}`), and `ABNORMAL`/`CLOSED` releases the lock WITHOUT cancelling the order. *(Pinned in Task 2, Task 5 & Task 6)*
3. **Concurrent or partial historical refund on a cancellable `PAID` order:** Fresh Food `PAID` with 1 prior successful partial WeChat refund MUST be blocked with the WeChat merchant-console guidance message; any order already 100% refunded takes scenario ③ (cancel without double-refunding); any order with an in-flight `PENDING`/`PROCESSING` refund rejects duplicate cancel calls. *(Pinned in Task 3, Task 4 & Task 5)*
4. **Custom Recipe `SELF` order manually confirmed by admin:** `confirm-payment` must write offline `paymentChannel` (unless already paid online via WeChat) so later cancellation takes scenario ④ instead of deadlocking as WeChat online; `OrderCenterService.mapCustom` must not double-count `PROCESSING` online refunds as both `settled` and `pending`. *(Pinned in Task 5 & Task 6)*
5. **`STAFF` role direct API call or UI navigation:** `STAFF` calling `POST /api/v1/admin/orders/:orderId/cancel`, `PATCH /api/v1/admin/custom-recipe/orders/:orderId/confirm-payment`, or viewing `/pages/staff-custom-recipe/detail` MUST get `403` on mutations and see read-only data with amounts hidden on miniapp. *(Pinned in Task 3, Task 5 & Task 8)*

---

## File Structure Overview

- **Schema & Migration:** `backend/prisma/schema.prisma`, `backend/prisma/migrations/<ts>_admin_order_cancel_offline_refunds/migration.sql`
- **Fresh Food / Tasting Pack Backend:** `backend/src/domain/order/order.entity.ts`, `backend/src/application/order/order.service.ts`, `backend/src/application/order/order-offline-refund.service.ts`, `backend/src/application/payment/wechat-payment.service.ts`, `backend/src/application/purchasing/purchasing.service.ts`, `backend/src/application/shipping/order-shipment.service.ts`, `backend/src/interfaces/controllers/admin.controller.ts`, `backend/src/interfaces/dto/orders/cancel-order.dto.ts`
- **Supplement Backend:** `backend/src/application/supplement-shop/supplement-order.service.ts`, `backend/src/application/supplement-shop/supplement-aftersale.service.ts`, `backend/src/interfaces/controllers/admin-supplement-shop.controller.ts`, `backend/src/interfaces/dto/supplement-shop.dto.ts`
- **Custom Recipe Backend:** `backend/src/domain/custom-recipe/custom-recipe.refund.ts`, `backend/src/application/custom-recipe/custom-recipe.service.ts`, `backend/src/application/custom-recipe/custom-recipe-delivery.service.ts`, `backend/src/application/custom-recipe/custom-recipe-action-resolver.ts`, `backend/src/application/custom-recipe/dto/custom-recipe.dto.ts`, `backend/src/interfaces/controllers/custom-recipe/admin-custom-recipe.controller.ts`
- **Refund Reconciliation, Finance & OrderCenter:** `backend/src/application/payment/wechat-payment.service.ts`, `backend/src/application/order/order-scheduler.service.ts`, `backend/src/application/supplement-shop/supplement-scheduler.service.ts`, `backend/src/application/custom-recipe/custom-recipe-scheduler.service.ts`, `backend/src/application/finance/finance-income.service.ts`, `backend/src/application/order-center/order-center.service.ts`
- **Miniapp:** `miniapp/src/components/order/AdminCancelOrderDrawer.vue`, `miniapp/src/api/orders.ts`, `miniapp/src/api/staff-supplement-orders.ts`, `miniapp/src/api/staff-custom-recipe.ts`, `miniapp/src/pages/staff-orders/detail.vue`, `miniapp/src/pages/staff-supplement-orders/detail.vue`, `miniapp/src/pages/staff-custom-recipe/detail.vue`, `miniapp/src/pages/staff-order-center/index.vue`, `miniapp/src/pages.json`
- **Admin Web:** `admin-web/src/api/orders.ts`, `admin-web/src/api/customRecipe.ts`, `admin-web/src/api/supplementShop.ts`, `admin-web/src/constants/customRecipeOrder.ts`, `admin-web/src/views/Orders/Detail.vue`, `admin-web/src/views/Orders/components/CancelDialog.vue`, `admin-web/src/views/CustomRecipes/OrderDetail.vue`, `admin-web/src/views/SupplementShop/components/SupplementOrdersPanel.vue`

---

### Task 1: Prisma Schema & Migration for Offline Refunds and Receipt Accounts

**Files:**
- Modify: `backend/prisma/schema.prisma:3120-3344` (`CustomRecipeOrder`), `backend/prisma/schema.prisma:5628-5728` (`SupplementOrder`), add `CustomRecipeOfflineRefund` and `SupplementOfflineRefund` models
- Create: `backend/prisma/migrations/<timestamp>_admin_order_cancel_offline_refunds/migration.sql`

**Interfaces:**
- Produces:
  - `CustomRecipeOrder.payerAccount: String? @map("payer_account") @db.VarChar(30)` and relation `offlineRefunds: CustomRecipeOfflineRefund[]`
  - `SupplementOrder.payerAccount: String? @map("payer_account") @db.VarChar(30)` and relation `offlineRefunds: SupplementOfflineRefund[]`
  - `model CustomRecipeOfflineRefund` (`@@map("custom_recipe_offline_refund")`): `id`, `orderId`, `amount Decimal @db.Decimal(10, 2)`, `refundedAt DateTime @db.Date`, `method String @db.VarChar(20)`, `payerAccount String? @db.VarChar(30)`, `note String? @db.VarChar(200)`, `createdById String`, `createdAt DateTime @default(now())`, `voidedAt DateTime?`, `voidReason String? @db.VarChar(200)` + `@@index([orderId])` + `@@index([refundedAt])`
  - `model SupplementOfflineRefund` (`@@map("supplement_offline_refund")`): identical columns mapped to `supplement_order(id)` + `@@index([orderId])` + `@@index([refundedAt])`

- [ ] **Step 1: Add schema fields and child tables to `backend/prisma/schema.prisma`**

Add `payerAccount` and `offlineRefunds` relation to `CustomRecipeOrder` and `SupplementOrder`; define `CustomRecipeOfflineRefund` and `SupplementOfflineRefund` matching `OrderOfflineRefund` (`backend/prisma/schema.prisma:1476-1497`) snake_case `@map`/`@@map` conventions. Do NOT remove legacy `CustomRecipeOrder.offlineRefund*` columns so historical rows stay readable.

- [ ] **Step 2: Validate schema and generate Prisma migration + client**

Run: `cd backend && npx prisma validate && npx prisma migrate dev --name admin_order_cancel_offline_refunds`
Expected: Migration SQL generated cleanly, `prisma validate` exits 0, Prisma Client regenerated with `customRecipeOfflineRefund` and `supplementOfflineRefund` delegates.

- [ ] **Step 3: Commit migration**

Run: `bash scripts/session.sh commit -m "chore(db): 新增定制单与补剂单线下退款表及收款账户字段"`

---

### Task 2: Fresh Food & Tasting Pack State Machine Locks, Partial-Refund Cap (1A) & Shipment/Purchasing Hard Locks

**Files:**
- Modify: `backend/src/domain/order/order.entity.ts:258-320,478-523`
- Modify: `backend/src/application/payment/wechat-payment.service.ts:336-700`
- Modify: `backend/src/application/order/order-offline-refund.service.ts:179-267`
- Modify: `backend/src/application/purchasing/purchasing.service.ts:2720-2735`
- Modify: `backend/src/application/order/order.service.ts:4107-4184`
- Modify: `backend/src/application/shipping/order-shipment.service.ts:140-260`
- Test: `backend/tests/domain/order/order.entity.spec.ts`
- Test: `backend/tests/application/payment/wechat-payment.service.spec.ts`
- Test: `backend/tests/application/order/order-offline-refund.service.spec.ts`
- Test: `backend/tests/application/purchasing/purchasing.service.spec.ts`
- Test: `backend/tests/application/order/order.service.spec.ts`

**Interfaces:**
- Produces:
  - `Order.canTransitionTo(newStatus)`: forbids direct `PURCHASING -> CANCELLED`, `IN_PRODUCTION -> CANCELLED`, `FREEZING -> CANCELLED`; preserves `PENDING_PAYMENT -> CANCELLED`, `PAID -> CANCELLED`, `AFTERSALE -> CANCELLED`.
  - `Order.cancelOrder(reason: string, cancelledBy: 'customer' | 'admin' | 'system')`: rejects `PURCHASING | IN_PRODUCTION | FREEZING | SHIPPED | COMPLETED | CANCELLED` (only `AFTERSALE` allowed when `cancelledBy === 'system'` or `'admin'` during aftersale approval).
  - `WechatPaymentService.createRefund(input)`: supports `source: 'ADMIN_CANCEL'`; enforces `settled + amount < amountTotal` for `FRESH_FOOD` in `PURCHASING | IN_PRODUCTION | FREEZING`; rejects `cancelOrder: true` outside cancellable statuses (`FRESH_FOOD` `PAID` not in purchasing/allocation, `TASTING_PACK` `PAID`); checks `purchaseList (ORDER_DEMAND)` + `inventoryAllocation (PRODUCTION, ACTIVE)` for `ADMIN_CANCEL`; `stopOrderAfterFullRefund` releases Tasting Pack stock and records `actorId`.
  - `OrderOfflineRefundService.register(...)` & `OrderOfflineRefundService.registerInTx(tx, operatorId, order, input)`: enforces `settled + amount < amountTotal` for `FRESH_FOOD` in `PURCHASING | IN_PRODUCTION | FREEZING` unless `allowFullForCancel === true` on `PAID`.
  - `OrderService.assertNoPendingOrFullWechatRefund(orderId)` (called by `shipOrder` and `OrderShipmentService.createShipment`).

- [ ] **Step 1: Write failing unit tests for state-machine locks, 1A partial-refund cap, purchasing filter, and shipping hard lock**

Add targeted test cases:
- `order.entity.spec.ts`: `rejects admin cancelOrder in PURCHASING, IN_PRODUCTION, FREEZING; allows PENDING_PAYMENT, PAID, and AFTERSALE`.
- `wechat-payment.service.spec.ts`: `rejects full WeChat refund in PURCHASING/IN_PRODUCTION/FREEZING (1A)`, `rejects cancelOrder=true in FREEZING`, `allows ADMIN_CANCEL full refund on PAID FRESH_FOOD not in purchasing and rejects when in ORDER_DEMAND purchaseList`, `releases tasting pack stock in stopOrderAfterFullRefund`.
- `order-offline-refund.service.spec.ts`: `rejects offline refund reaching amountTotal in PURCHASING/IN_PRODUCTION/FREEZING (1A)` and `allows full offline refund in SHIPPED/COMPLETED`.
- `purchasing.service.spec.ts`: `excludes PAID orders with in-flight ADMIN_CANCEL refund record from purchase list generation`.
- `order.service.spec.ts`: `shipOrder rejects TASTING_PACK or FRESH_FOOD order with PENDING/PROCESSING WeChat refund record`.

- [ ] **Step 2: Run tests to verify they fail**

Run: `cd backend && npx jest tests/domain/order/order.entity.spec.ts tests/application/payment/wechat-payment.service.spec.ts tests/application/order/order-offline-refund.service.spec.ts tests/application/purchasing/purchasing.service.spec.ts tests/application/order/order.service.spec.ts`
Expected: FAIL on the newly added assertions.

- [ ] **Step 3: Implement domain, refund, purchasing, and shipping guards**

Implement the exact transitions in `order.entity.ts`, the 1A cap + `ADMIN_CANCEL` + Tasting Pack release in `wechat-payment.service.ts` and `order-offline-refund.service.ts`, add `'ADMIN_CANCEL'` to `CANCEL_REFUND_SOURCES` in `purchasing.service.ts`, and wire `assertNoPendingOrFullWechatRefund` in `order.service.ts:shipOrder` and `order-shipment.service.ts:createShipment`.

- [ ] **Step 4: Run tests to verify all pass**

Run: `cd backend && npx jest tests/domain/order/order.entity.spec.ts tests/application/payment/wechat-payment.service.spec.ts tests/application/order/order-offline-refund.service.spec.ts tests/application/purchasing/purchasing.service.spec.ts tests/application/order/order.service.spec.ts`
Expected: PASS (0 failures).

- [ ] **Step 5: Commit**

Run: `bash scripts/session.sh commit -m "feat(order): 收口鲜食与试吃装取消状态机、锁死阶段退款上限及退款中发货硬锁"`

---

### Task 3: Fresh Food & Tasting Pack Unified Admin Cancel & Precheck Endpoints

**Files:**
- Modify: `backend/src/interfaces/dto/orders/cancel-order.dto.ts:1-25`
- Modify: `backend/src/application/order/order.service.ts:3719-3910`
- Modify: `backend/src/interfaces/controllers/admin.controller.ts:1358-1410`
- Test: `backend/tests/interfaces/controllers/admin.controller.spec.ts`
- Test: `backend/tests/application/order/order.service.spec.ts`

**Interfaces:**
- Consumes: `WechatPaymentService.createRefund`, `OrderOfflineRefundService.registerInTx`, `OrderService.releaseTastingPackStockIfNeeded` (Task 2).
- Produces:
  - `AdminCancelOrderDto`: `{ reason: string; offlineRefundMethod?: 'WECHAT' | 'ALIPAY' | 'BANK' | 'CASH' | 'OTHER'; offlineRefundPayerAccount?: FinanceAccount }`
  - `AdminOrderCancelPreviewResponse`: `{ cancellable: boolean; lockReason: string | null; scenario: 'NO_REFUND' | 'WECHAT_REFUND' | 'ALREADY_REFUNDED' | 'OFFLINE_REFUND' | 'BLOCKED'; paidAmount: number; refundedAmount: number; remainingRefundAmount: number; hasPendingRefund: boolean; blockReason: string | null; defaultRefundMethod: string | null; defaultPayerAccount: string | null }`
  - `GET /api/v1/admin/orders/:orderId/cancel-preview` (`@UseGuards(AuthGuard, AdminGuard)`)
  - `POST /api/v1/admin/orders/:orderId/cancel` (`@UseGuards(AuthGuard, AdminGuard)`): returns `{ orderId, outcome: 'CANCELLED' | 'REFUND_PROCESSING', status, refundedAmount, message }`

- [ ] **Step 1: Write failing tests for all 4 cancel scenarios, partial-WeChat block, `STAFF` 403, and real `actorId`**

In `admin.controller.spec.ts` & `order.service.spec.ts`:
- `STAFF role cannot access cancel-preview or cancel (403 via AdminGuard metadata)`.
- `records real req.user.userId as actorId (never null)`.
- `Scenario 1: PENDING_PAYMENT or 0-yuan PAID cancels directly and releases TASTING_PACK stock`.
- `Scenario 2: PAID WeChat order calls createRefund(source='ADMIN_CANCEL', cancelOrder=true) with full remaining; returns REFUND_PROCESSING while staying PAID when WeChat returns PROCESSING; blocks when 1 prior successful partial WeChat refund exists with merchant-console message; blocks when pending refund already exists`.
- `Scenario 3: PAID order already 100% refunded cancels directly without triggering new refund`.
- `Scenario 4: PAID offline order requires offlineRefundMethod + payerAccount, writes exact remaining amount (3A) into OrderOfflineRefund + cancels + logs in single transaction`.
- `Rejects PURCHASING / IN_PRODUCTION / FREEZING and PAID FRESH_FOOD already inside ORDER_DEMAND purchase list or ACTIVE PRODUCTION allocation`.

- [ ] **Step 2: Run tests to verify failure**

Run: `cd backend && npx jest tests/interfaces/controllers/admin.controller.spec.ts tests/application/order/order.service.spec.ts`
Expected: FAIL.

- [ ] **Step 3: Implement `getAdminCancelPreview` and `adminCancelOrder` in `OrderService` + wire `AdminController` with `AdminGuard`**

Reuse `purchaseList` (`ORDER_DEMAND`) and `inventoryAllocation` (`PRODUCTION`, `ACTIVE`) checks from `prepareCustomerPaidOrderCancel` via a shared helper `assertFreshFoodNotEnteredPurchasing(orderId)`. Persist `OrderOperationLog` (`action: 'ADMIN_CANCEL'`) alongside `OrderStatusHistory`.

- [ ] **Step 4: Run tests to verify pass**

Run: `cd backend && npx jest tests/interfaces/controllers/admin.controller.spec.ts tests/application/order/order.service.spec.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

Run: `bash scripts/session.sh commit -m "feat(order): 实现鲜食与试吃装管理员取消预检与四场景退款联动接口"`

---

### Task 4: Supplement Order Offline Payment Confirmation (4A), Unified Cancel + Precheck & Hard Locks

**Files:**
- Modify: `backend/src/interfaces/dto/supplement-shop.dto.ts:280-310`
- Modify: `backend/src/application/supplement-shop/supplement-order.service.ts:720-745,1004-1260`
- Modify: `backend/src/application/supplement-shop/supplement-aftersale.service.ts:164-256`
- Modify: `backend/src/interfaces/controllers/admin-supplement-shop.controller.ts:282-300,325-390,451-485`
- Test: `backend/tests/application/supplement-shop/supplement-order.service.spec.ts`
- Test: `backend/tests/application/supplement-shop/supplement-aftersale.service.spec.ts`
- Test: `backend/tests/interfaces/controllers/admin-supplement-shop.controller.spec.ts`

**Interfaces:**
- Consumes: `SupplementOfflineRefund` table & `SupplementOrder.payerAccount` (Task 1), `FINANCE_ACCOUNTS` (`finance-accounts.ts`).
- Produces:
  - `ConfirmSupplementPaymentDto`: `{ transactionId?: string; paymentMethod?: 'OFFLINE_WECHAT' | 'OFFLINE_ALIPAY' | 'OTHER'; payerAccount?: FinanceAccount }` (defaults `OFFLINE_WECHAT` + `PERSONAL_WECHAT`; never writes `'MANUAL'`).
  - `CancelSupplementOrderDto`: `{ reason: string; offlineRefundMethod?: 'WECHAT' | 'ALIPAY' | 'BANK' | 'CASH' | 'OTHER'; offlineRefundPayerAccount?: FinanceAccount }`
  - `GET /api/v1/admin/supplement-shop/orders/:id/cancel-preview` (`@UseGuards(AdminGuard)`)
  - `POST /api/v1/admin/supplement-shop/orders/:id/cancel` (`@UseGuards(AdminGuard)`): returns `{ orderId, outcome: 'CANCELLED' | 'REFUND_PROCESSING', status, refundedAmount, message }`.

- [ ] **Step 1: Write failing tests for new offline confirmation, legacy `MANUAL` offline cancel, `PACKING/PACKED` lock, and refund-processing ship/pack lock**

Tests must assert:
- `confirmPayment` writes `paymentMethod: 'OFFLINE_WECHAT'` (or chosen offline channel) + `payerAccount` instead of `'MANUAL'`.
- `cancel` on `PACKING` / `PACKED` / `SHIPPED` / `COMPLETED` is rejected with lock error.
- `cancel` on `PAID` legacy `paymentMethod = 'MANUAL'` OR new `OFFLINE_*` creates a `SupplementOfflineRefund` row with `amount === remaining` (3A), transitions to `CANCELLED`, and calls `inventoryService.releaseForOrder(tx, orderId)` in one transaction (does NOT write into `SupplementOrder.refundAmount`).
- `cancel` on `PAID` `WECHAT_PAY` initiates WeChat refund via `SupplementAftersaleService.cancelPaidOrder` and returns `REFUND_PROCESSING` if not immediately `SUCCESS`; `shipOrder` and `packOrder` reject when `hasOpenSupplementRefund` or `refundStatus in ['PENDING','PROCESSING']`.
- `cancel` on `PAID` 0-yuan `RESHIP` cancels directly, releases stock, and resets original `AftersaleCase` to `PROCESSING`.

- [ ] **Step 2: Run tests to verify failure**

Run: `cd backend && npx jest tests/application/supplement-shop/supplement-order.service.spec.ts tests/application/supplement-shop/supplement-aftersale.service.spec.ts tests/interfaces/controllers/admin-supplement-shop.controller.spec.ts`
Expected: FAIL.

- [ ] **Step 3: Implement supplement confirmPayment upgrade, cancel-preview, unified cancel, and pack/ship locks**

Add `getAdminCancelPreview(orderId)` and `adminCancelOrder(orderId, dto, actorId)` in `SupplementOrderService` (delegating WeChat `PAID` to `SupplementAftersaleService.cancelPaidOrder` and executing atomic `$transaction` with `tx.supplementOfflineRefund.create` + `inventoryService.releaseForOrder` for offline-paid orders). Guard `packOrder` and `shipOrder` against pending refunds.

- [ ] **Step 4: Run tests to verify pass**

Run: `cd backend && npx jest tests/application/supplement-shop/supplement-order.service.spec.ts tests/application/supplement-shop/supplement-aftersale.service.spec.ts tests/interfaces/controllers/admin-supplement-shop.controller.spec.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

Run: `bash scripts/session.sh commit -m "feat(supplement): 升级补剂线下收款口径、补齐已付款取消退款联动与锁死校验"`

---

### Task 5: Custom Recipe Payment Channel Fix, Unified Admin Cancel, Standalone Offline Refund (2A) & Locks

**Files:**
- Modify: `backend/src/application/custom-recipe/dto/custom-recipe.dto.ts:645-670`
- Modify: `backend/src/application/custom-recipe/custom-recipe.service.ts:1146-1285,1885-2025`
- Modify: `backend/src/application/custom-recipe/custom-recipe-delivery.service.ts:114-160,321-360,555-600`
- Modify: `backend/src/application/custom-recipe/custom-recipe-action-resolver.ts:286-408`
- Modify: `backend/src/interfaces/controllers/custom-recipe/admin-custom-recipe.controller.ts:868-1135`
- Test: `backend/tests/application/custom-recipe/custom-recipe-action-resolver.spec.ts`
- Test: `backend/tests/application/custom-recipe/custom-recipe-assisted-refund.spec.ts`
- Test: `backend/tests/application/custom-recipe/custom-recipe.refund-cancel.spec.ts`
- Test: `backend/tests/controllers/custom-recipe.offline-refund.spec.ts`
- Test: `backend/tests/regression/custom-recipe-cancel-refund.spec.ts`
- Test: `backend/tests/regression/custom-recipe-permissions.spec.ts`

**Interfaces:**
- Consumes: `CustomRecipeOfflineRefund` & `CustomRecipeOrder.payerAccount` (Task 1), `isOfflinePaidCustomRecipeOrder` (`custom-recipe.refund.ts`).
- Produces:
  - `ConfirmCustomRecipePaymentDto`: `{ paymentChannel?: 'OFFLINE_WECHAT' | 'OFFLINE_ALIPAY' | 'OTHER'; payerAccount?: FinanceAccount }` (defaults `OFFLINE_WECHAT` + `PERSONAL_WECHAT`; `PATCH /api/v1/admin/custom-recipe/orders/:orderId/confirm-payment` protected by `AdminGuard`; checks WeChat payment state first if `paymentTransactionId` exists).
  - `GET /api/v1/admin/custom-recipe/orders/:orderId/cancel-preview` (`@UseGuards(AuthGuard, AdminGuard)`).
  - `POST /api/v1/admin/custom-recipe/orders/:orderId/cancel` (`@UseGuards(AuthGuard, AdminGuard)`): accepts `{ reason, offlineRefundMethod?, offlineRefundPayerAccount? }`; returns `{ orderId, outcome: 'CANCELLED' | 'REFUND_PROCESSING', status, refundedAmount, message }`.
  - Standalone offline refund (2A, no status change):
    - `GET /api/v1/admin/custom-recipe/orders/:orderId/offline-refunds`
    - `POST /api/v1/admin/custom-recipe/orders/:orderId/offline-refunds` (`{ amount, method, payerAccount, refundedAt?, note? }`, supports multiple partial/full up to `actualPaidAmount ?? amount`, never alters `order.status`)
    - `POST /api/v1/admin/custom-recipe/orders/:orderId/offline-refunds/:refundId/void` (`{ reason }`)
  - Legacy `PATCH .../status` with `status=CANCELLED` and `POST .../offline-refund` tightened to reject `IN_PROGRESS` and enforce exact remaining full amount on `PAID` (and NEVER immediately set `CANCELLED` while WeChat refund is `PROCESSING`).

- [ ] **Step 1: Write failing tests covering `IN_PROGRESS` lock, `PROCESSING` wait-for-`SUCCESS`, `confirm-payment` channel write, standalone offline refund (2A), and start-making/deliver hard locks**

Add tests verifying:
- `confirmPayment` on a `SELF` `PENDING_PAYMENT` order requires `AdminGuard`, writes `paymentChannel: 'OFFLINE_WECHAT'` + `payerAccount`, so `isOfflinePaidCustomRecipeOrder` subsequently returns `true`.
- Direct admin cancel & offline-refund-and-cancel REJECT `IN_PROGRESS`, `DELIVERED`, `COMPLETED`; meanwhile `CustomRecipeRefundService.approve` (`IN_PROGRESS` customer aftersale refund) STILL cancels on `SUCCESS`.
- `PAID` WeChat cancel when `createCustomRecipeRefund` returns `PROCESSING` leaves order in `PAID` (NOT `CANCELLED`), does NOT release schedule slot yet, and blocks both `updateOrderStatus(..., IN_PROGRESS)` and `deliver/deliverBatch`.
- `PAID` offline cancel enforces `amount === remaining` (3A), creates `CustomRecipeOfflineRefund` + sets `CANCELLED` + releases schedule slot in a single transaction.
- Standalone `POST .../offline-refunds` works on offline-paid `IN_PROGRESS` / `DELIVERED` / `COMPLETED`, supports multiple partial refunds up to paid cap, rejects overflow, supports voiding with `voidReason`, and NEVER changes `order.status`.
- `CustomRecipeActionResolver.resolveStaffActions` emits `CANCEL_ADMIN` only for `PENDING_PAYMENT | PAID` (never `IN_PROGRESS` / `DELIVERED`).

- [ ] **Step 2: Run tests to verify failure**

Run: `cd backend && npx jest tests/application/custom-recipe/custom-recipe-action-resolver.spec.ts tests/application/custom-recipe/custom-recipe-assisted-refund.spec.ts tests/application/custom-recipe/custom-recipe.refund-cancel.spec.ts tests/controllers/custom-recipe.offline-refund.spec.ts tests/regression/custom-recipe-cancel-refund.spec.ts tests/regression/custom-recipe-permissions.spec.ts`
Expected: FAIL.

- [ ] **Step 3: Implement custom recipe cancel-preview, unified cancel, standalone offline refund CRUD/void, confirm-payment channel fix, and processing hard locks**

Compute effective offline refunded total on a custom recipe order via a single helper `getCustomRecipeOfflineRefundTotal(order, activeChildRows)` that avoids double-counting legacy inline `offlineRefundAmount` against new `CustomRecipeOfflineRefund` rows (new writes only go to `CustomRecipeOfflineRefund`).

- [ ] **Step 4: Run tests to verify pass**

Run: `cd backend && npx jest tests/application/custom-recipe/custom-recipe-action-resolver.spec.ts tests/application/custom-recipe/custom-recipe-assisted-refund.spec.ts tests/application/custom-recipe/custom-recipe.refund-cancel.spec.ts tests/controllers/custom-recipe.offline-refund.spec.ts tests/regression/custom-recipe-cancel-refund.spec.ts tests/regression/custom-recipe-permissions.spec.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

Run: `bash scripts/session.sh commit -m "feat(custom-recipe): 锁死制作中取消、补齐线下收款渠道与仅记账线下退款及退款中硬锁"`

---

### Task 6: Active WeChat Refund Reconciliation Fallback + Finance & OrderCenter Alignment

**Files:**
- Modify: `backend/src/application/payment/wechat-payment.service.ts:702-845,1431-1505,1999-2155` (add `queryWechatRefundByOutRefundNo` + `syncPendingRefunds`)
- Modify: `backend/src/application/order/order-scheduler.service.ts` (wire periodic pending refund reconciliation)
- Modify: `backend/src/application/finance/finance-income.service.ts:145-170,338-395,467-545,595-635`
- Modify: `backend/src/application/order-center/order-center.service.ts:520-590,838-975,1830-1940`
- Test: `backend/tests/application/payment/wechat-payment.service.spec.ts`
- Test: `backend/tests/application/payment/custom-recipe-refund-notify.spec.ts`
- Test: `backend/tests/application/finance/finance-income.service.spec.ts`
- Test: `backend/tests/application/order-center/order-center.service.spec.ts`

**Interfaces:**
- Consumes: `CustomRecipeOfflineRefund`, `SupplementOfflineRefund`, `SupplementOrder.payerAccount` (Task 1), `stopOrderAfterFullRefund` (Task 2), `finalizeSupplementCaseRefundSuccess` (Task 4), `cancelOrderAfterRefund` (Task 5).
- Produces:
  - `WechatPaymentService.syncPendingRefunds(): Promise<{ checked: number; succeeded: number; failed: number }>`: queries WeChat `GET /v3/refund/domestic/refunds/{out_refund_no}` for stale `PENDING`/`PROCESSING` refunds across Food (`OrderRefundRecord`), Supplement (`AftersaleCase`/`SupplementOrder`), and Custom Recipe (`CustomRecipeOrder`/`CustomRecipeRefundRequest`); routes `SUCCESS` through the exact same idempotent callback finalizers and marks `CLOSED`/`ABNORMAL` as failed without cancelling the order.
  - `FinanceIncomeService`: preserves `MANUAL` supplement income as `isOnline = true`; classifies new `OFFLINE_*` supplement income as `isOnline = false` with `resolveFinanceAccount(payerAccount)`; adds `buildSupplementOfflineRefundLines` (`isOnline = false`); extends `buildCustomRecipeOfflineRefundLines` to include active `CustomRecipeOfflineRefund` rows without double-counting legacy inline `offlineRefundAmount`.
  - `OrderCenterService`: fixes `mapCustom` refund bug (only counts `row.refundAmount` as `settled` when `refundStatus === 'SUCCESS'`), aggregates `CustomRecipeOfflineRefund` & `SupplementOfflineRefund` into `refundAmount`/`netAmount`/`summary`, and returns `isRefundProcessing: boolean` (`refundPendingAmount > 0`).

- [ ] **Step 1: Write failing tests for active refund reconciliation, finance 4A split + offline refunds, and OrderCenter custom/supplement aggregation**

Assert in tests:
- `syncPendingRefunds` transitions `PROCESSING -> SUCCESS` (cancelling order & releasing stock/slot) and transitions `PROCESSING -> ABNORMAL` (clearing pending lock while leaving order `PAID`).
- `finance-income.service.spec.ts`: legacy `SupplementOrder (paymentMethod: 'MANUAL')` still produces `isOnline: true` income; new `SupplementOrder (paymentMethod: 'OFFLINE_WECHAT', payerAccount: 'PERSONAL_WECHAT')` produces `isOnline: false` with `PERSONAL_WECHAT`; cancelling a legacy `MANUAL` supplement order via `SupplementOfflineRefund` produces an offline refund (`isOnline: false`, zero fee clawback); `CustomRecipeOfflineRefund` rows (non-voided) appear as offline refunds (`isOnline: false`) while voided rows are excluded and legacy inline rows are not double-counted.
- `order-center.service.spec.ts`: custom recipe order with `refundStatus: 'PROCESSING', refundAmount: 299` reports `refundAmount: 0, refundPendingAmount: 299, isRefundProcessing: true` (no double-counting); `CustomRecipeOfflineRefund` and `SupplementOfflineRefund` reduce `netAmount` and appear in `summary.refundAmount`.

- [ ] **Step 2: Run tests to verify failure**

Run: `cd backend && npx jest tests/application/payment/wechat-payment.service.spec.ts tests/application/payment/custom-recipe-refund-notify.spec.ts tests/application/finance/finance-income.service.spec.ts tests/application/order-center/order-center.service.spec.ts`
Expected: FAIL.

- [ ] **Step 3: Implement active refund sync, finance income/refund lines, and OrderCenter fixes**

Reuse existing signed WeChat v3 HTTP client inside `WechatPaymentService`; schedule `syncPendingRefunds()` every 2 minutes in `OrderSchedulerService` (guarded against overlapping runs).

- [ ] **Step 4: Run tests to verify pass**

Run: `cd backend && npx jest tests/application/payment/wechat-payment.service.spec.ts tests/application/payment/custom-recipe-refund-notify.spec.ts tests/application/finance/finance-income.service.spec.ts tests/application/order-center/order-center.service.spec.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

Run: `bash scripts/session.sh commit -m "feat(payment,finance): 补齐微信退款主动查单兜底、补剂新老财务划断与订单中心退款汇总修复"`

---

### Task 7: Miniapp Shared `AdminCancelOrderDrawer` + Fresh Food & Supplement Detail Upgrades

**Files:**
- Create: `miniapp/src/components/order/AdminCancelOrderDrawer.vue`
- Modify: `miniapp/src/api/orders.ts:360-470,595-625`
- Modify: `miniapp/src/api/staff-supplement-orders.ts:245-315`
- Modify: `miniapp/src/pages/staff-orders/detail.vue:188-235,535-580,770-875,1300-1500,3050-3160`
- Modify: `miniapp/src/pages/staff-supplement-orders/detail.vue:170-225,595-740`
- Test: `miniapp/src/pages/staff-orders.regression.spec.ts`
- Test: `miniapp/src/pages/staff-supplement-orders.regression.spec.ts`
- Test: `miniapp/src/pages/offline-refund.ui.regression.spec.ts`

**Interfaces:**
- Consumes: Task 3 (`GET/POST /admin/orders/:id/cancel*`), Task 4 (`POST confirm-payment`, `GET/POST cancel*`), existing `AccountPicker` component & `switchOrderDog` API.
- Produces:
  - `AdminCancelOrderDrawer.vue` props: `{ visible: boolean; preview: AdminCancelPreview | null; orderMeta: { orderNo: string; typeLabel: string; customerName: string; dogName?: string; statusLabel: string }; submitting: boolean }`; emits `close`, `confirm(payload: { reason: string; offlineRefundMethod?: string; offlineRefundPayerAccount?: string })`.
  - Implements Boss Scheme A verbatim: 4-scenario warning banner, verification card, read-only remaining full amount + method + `AccountPicker` for `OFFLINE_REFUND`, 4 quick reason chips (`下错狗狗`, `顾客改主意`, `测试 / 自用单`, `信息填错重下`) + 200-char textarea, mandatory checkbox「我已核对订单与狗狗信息，确认退回 ¥XXX.XX 并取消此单」unlocking red submit button for `WECHAT_REFUND` / `OFFLINE_REFUND`, submit debounce lock.

- [ ] **Step 1: Write failing regression tests in miniapp**

Add assertions in `staff-orders.regression.spec.ts` & `staff-supplement-orders.regression.spec.ts`:
- `staff-orders/detail.vue` renders a trigger button calling `openDogSwitcher` when `!['SHIPPED', 'COMPLETED', 'CANCELLED'].includes(order.status)`.
- `staff-orders/detail.vue` gates cancel button by `isAdmin`, uses `AdminCancelOrderDrawer`, restricts `refundStopsOrderAvailable` to cancellable `PAID` states only, and enforces `< remaining` cap notice in `PURCHASING`/`IN_PRODUCTION`/`FREEZING`.
- `staff-supplement-orders/detail.vue` gates confirm-payment & cancel by `isAdmin`, uses offline channel/account selector on confirm-payment, allows cancel in `PENDING_PAYMENT` & `PAID` via `AdminCancelOrderDrawer`, and disables ship when refund processing.
- `AdminCancelOrderDrawer.vue` contains Scheme A checkbox lock, read-only offline refund amount, and all 4 quick reason chips.

- [ ] **Step 2: Run miniapp tests to verify failure**

Run: `cd miniapp && npx vitest run src/pages/staff-orders.regression.spec.ts src/pages/staff-supplement-orders.regression.spec.ts src/pages/offline-refund.ui.regression.spec.ts`
Expected: FAIL.

- [ ] **Step 3: Implement `AdminCancelOrderDrawer.vue`, API wrappers, and detail page updates**

Restore「切换狗狗」button beside `dogLine` in `staff-orders/detail.vue`; fetch `getAdminOrderCancelPreview` on detail load for `isAdmin` (so `PAID` fresh food already pulled into purchasing/allocation immediately renders the lock notice instead of an active cancel button); wire `AdminCancelOrderDrawer` and locked-stage notices into both `staff-orders/detail.vue` and `staff-supplement-orders/detail.vue`.

- [ ] **Step 4: Run miniapp tests to verify pass**

Run: `cd miniapp && npx vitest run src/pages/staff-orders.regression.spec.ts src/pages/staff-supplement-orders.regression.spec.ts src/pages/offline-refund.ui.regression.spec.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

Run: `bash scripts/session.sh commit -m "feat(miniapp): 新增防误操作取消抽屉、恢复鲜食换狗按钮并升级补剂详情取消与收款"`

---

### Task 8: Miniapp Staff Custom Recipe Detail Page & Order Center Alignment

**Files:**
- Create: `miniapp/src/api/staff-custom-recipe.ts`
- Create: `miniapp/src/pages/staff-custom-recipe/detail.vue`
- Modify: `miniapp/src/pages.json` (register `pages/staff-custom-recipe/detail` in staff subpackage)
- Modify: `miniapp/src/pages/staff-order-center/index.vue:150-200,535-590,805-830`
- Test: `miniapp/src/pages/staff-order-center.regression.spec.ts`
- Create Test: `miniapp/src/pages/staff-custom-recipe-detail.regression.spec.ts`

**Interfaces:**
- Consumes: Task 5 endpoints (`GET /admin/custom-recipe/orders/:orderId`, `PATCH confirm-payment`, `PATCH status`, `GET/POST cancel*`, `GET/POST offline-refunds*`), `AdminCancelOrderDrawer.vue` (Task 7), `AccountPicker`.
- Produces:
  - Route `/pages/staff-custom-recipe/detail?orderId=<id>` reachable from `staff-order-center/index.vue` for all `CUSTOM_RECIPE` cards (both delivered and undelivered).
  - `STAFF` role sees read-only overview (hides amounts, no admin action buttons); `ADMIN` role gets「确认收款」(offline channel/account selector) in `PENDING_PAYMENT`,「开始制作」(disabled if refund processing) in `PAID`, `AdminCancelOrderDrawer` in `PENDING_PAYMENT`/`PAID`, and lock notice + standalone「登记线下退款（仅记账）」drawer in `IN_PROGRESS`/`DELIVERED`/`COMPLETED`.

- [ ] **Step 1: Write failing regression tests for Order Center routing, refund-processing ship lock, and staff custom-recipe detail**

Assert:
- `staff-order-center/index.vue` `openOrder` navigates `CUSTOM_RECIPE` items to `/pages/staff-custom-recipe/detail?orderId=...` instead of toasting `'这单还没交付食谱'`.
- `canShipItem` and `canMergeItem` in `staff-order-center/index.vue` return `false` when `hasPendingRefund(item)` is true, and card renders「退款处理中 · 到账后自动取消」.
- `staff-custom-recipe/detail.vue` hides price/amounts and all danger actions for non-`isAdmin`, uses `AdminCancelOrderDrawer` only for `PENDING_PAYMENT`/`PAID`, locks `IN_PROGRESS`/`DELIVERED`/`COMPLETED`, and provides standalone offline refund registration (2A).

- [ ] **Step 2: Run miniapp tests to verify failure**

Run: `cd miniapp && npx vitest run src/pages/staff-order-center.regression.spec.ts src/pages/staff-custom-recipe-detail.regression.spec.ts`
Expected: FAIL.

- [ ] **Step 3: Implement `staff-custom-recipe.ts`, `staff-custom-recipe/detail.vue`, `pages.json`, and `staff-order-center/index.vue` updates**

Follow the card layout and read-only sections of `miniapp/src/pages/staff-customer-service/custom-order.vue` while adding role-gated admin action bars and drawers. Keep list cards free of cancel buttons per Spec 1 §5.1.

- [ ] **Step 4: Run miniapp tests to verify pass**

Run: `cd miniapp && npx vitest run src/pages/staff-order-center.regression.spec.ts src/pages/staff-custom-recipe-detail.regression.spec.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

Run: `bash scripts/session.sh commit -m "feat(miniapp): 新增员工定制单详情页并补齐订单中心退款中锁死与跳转"`

---

### Task 9: Admin Web Consistency Alignment & Full Cross-Module Verification

**Files:**
- Modify: `admin-web/src/api/orders.ts:75-150`
- Modify: `admin-web/src/api/customRecipe.ts:955-1020`
- Modify: `admin-web/src/api/supplementShop.ts:450-490`
- Modify: `admin-web/src/constants/customRecipeOrder.ts:320-360`
- Modify: `admin-web/src/views/Orders/Detail.vue:490-575` & `admin-web/src/views/Orders/components/CancelDialog.vue`
- Modify: `admin-web/src/views/CustomRecipes/OrderDetail.vue:975-1135,1565-1610`
- Modify: `admin-web/src/views/SupplementShop/components/SupplementOrdersPanel.vue:50-145,320-405,1105-1155`
- Test: `admin-web/src/constants/customRecipeOrder.spec.ts`, `admin-web/src/views/CustomRecipes/assistedRefund.regression.spec.ts`, `admin-web/src/views/CustomRecipes/giftOrderCancel.regression.spec.ts`, `admin-web/src/views/CustomRecipes/manualRefund.regression.spec.ts`

**Interfaces:**
- Consumes: All cancel-preview, unified cancel, confirm-payment channel, and standalone offline-refund APIs from Tasks 3–5.

- [ ] **Step 1: Write failing admin-web unit & regression tests**

Update & add tests asserting:
- `admin-web/src/views/Orders/Detail.vue` does NOT render cancel button for `PURCHASING`, `IN_PRODUCTION`, or `FREEZING`, and caps locked-stage refund inputs strictly below remaining paid amount (1A).
- `customRecipeOrder.ts` & `CustomRecipes/OrderDetail.vue` disallow cancel and offline-refund-and-cancel on `IN_PROGRESS`, lock `PAID` offline-refund-and-cancel amount read-only (3A), pass offline `paymentChannel` + `payerAccount` in confirm-payment, and expose standalone offline refund registration & void for locked stages (2A).
- `SupplementOrdersPanel.vue` supports offline channel/account selection on confirm-payment and offline-refund-and-cancel on `PAID`.

- [ ] **Step 2: Run admin-web tests to verify failure**

Run: `cd admin-web && npm test`
Expected: FAIL on new assertions.

- [ ] **Step 3: Implement admin-web API updates and view alignments**

Update the three admin-web views and dialogs to match miniapp Scheme A rules (verification card, required reason, read-only offline refund full amount, checkbox unlock for refund-linked cancel) and locked-stage notices.

- [ ] **Step 4: Run full verification across backend, miniapp, and admin-web**

Run:
1. `cd backend && npm test && npx tsc --noEmit`
2. `cd miniapp && npm test && npm run build:mp-weixin`
3. `cd admin-web && npm test && npm run build`

Expected: All unit/regression tests PASS, zero TypeScript errors, miniapp `dist/build/mp-weixin` builds cleanly, admin-web production build succeeds.

- [ ] **Step 5: Commit**

Run: `bash scripts/session.sh commit -m "feat(admin-web): 对齐电脑后台三类订单锁死规则、收款渠道与统一取消退款弹窗"`
