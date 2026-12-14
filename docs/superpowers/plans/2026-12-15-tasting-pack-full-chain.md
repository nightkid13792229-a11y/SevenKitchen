# 试吃装全链路完善与多食谱合并预定 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Rebuild the SevenKitchen tasting-pack end-to-end chain (Web-only target-margin pricing, fixed 100g/bag per recipe, recipe-bag stock + smart shipping with 18:00 cutoff and auto-40-bag production, clear staff purchasing/production/order-center distinction, and post-tasting multi-recipe merged fresh-food booking & custom-recipe handoff).

**Architecture:** Keep `OrderType.TASTING_PACK` inside the unified `order` table under the fresh-food umbrella. Replace set-level FIFO stock batches with per-recipe 100g bag inventory (`TastingRecipeBagStock`) plus per-order bag allocations (`TastingOrderBagAllocation`) that silently route paid orders to immediate shipping or auto-merged 40-bag `试吃装采购` → `试吃装制作单` fulfillment. Add a dedicated multi-recipe fresh-food quote/order path (`MULTI_FRESH_FOOD` pricing snapshot) with per-recipe cycle discounts, merged cold-chain packaging/weight shipping (saving base fee only), and an all-units-completed gate before moving an order to `FREEZING`.

**Tech Stack:** NestJS + Prisma + PostgreSQL + Jest (`backend/`), Vue 3 + Element Plus + Vitest (`admin-web/`), Uni-app Vue 3 + TypeScript + Vitest (`miniapp/`).

**Spec:** `docs/superpowers/specs/2026-12-15-tasting-pack-full-chain-design.md`

## Global Constraints

- Database naming strictly follows `docs/DATABASE_NAMING_CONVENTIONS.md` (Prisma camelCase + `@map` snake_case, singular snake_case table names) and all schema changes go through Prisma migration.
- Single global tasting-pack spec: **100g/bag**, **1 bag per selected recipe** in every tasting pack (no bag-count or gram-spec inputs anywhere).
- Zero promotional UI/pricing copy anywhere in tasting pack: no strike-through list price, no "立省", no coupons, no "已售罄", no arrival-notification subscription.
- Customer-facing tasting-pack pages ONLY display `预计 X月X日 发货` (or `预计 X月X日（今日）发货` when shipping same day); NEVER expose stock counts, "现货充足", "库存不足", or "现做排产".
- All recipe cover thumbnails across tasting-pack detail, recipe drawer, order detail, multi-recipe booking, and admin-web MUST render at strict **`16:9`** aspect ratio without square cropping.
- Customer post-tasting fresh-food CTA copy MUST use **「预定」** (single row: `预定`; multi-select CTA: `预定选中的 X 道`).
- Tasting-pack pricing configuration exists ONLY in `admin-web` (`/settings/pricing?tab=tasting`) using `targetMargin` (`商品售价 = ceil(单套总成本 ÷ (1 − targetMargin))`); shipping fee is outside `targetMargin`.
- Tasting-pack kitchen tasks (`source = 'STOCK'`) MUST NOT require mandatory prep photos, and customer tasting-pack order detail MUST NOT render any prep photos block.
- Work strictly inside worktree `/Users/zhaochen/Documents/SevenKitchen/.worktrees/20261215-t012935`; commit via `bash scripts/session.sh commit`.

## Review Focus

1. **Concurrent out-of-stock burst does not spawn duplicate 40-bag plans**: Two customers paying simultaneously for a tasting pack containing an out-of-stock recipe (`availableBags = 0`) must share ONE 40-bag auto-production plan/purchase list (`freeInTransit = 40 - 2 = 38`), not two 40-bag tasks — pinned in **Task 4**.
2. **Tasting-pack purchase list never blocks regular fresh-food auto-scheduling**: An incomplete `试吃装采购` list on date `D` must NOT cause `assertPurchaseListsCompleted` to block normal customer `FRESH_FOOD` auto-scheduling on date `D` — pinned in **Task 5**.
3. **Partial-stock multi-set order ships together, never splits**: Buying `2` sets when a recipe only has `1` bag available must lock the `1` bag, record `pendingProductionBags = 1`, and compute the whole order's `estimatedShippingDate` using fresh-food production rules (`prodDate + 1`) rather than same-day shipping — pinned in **Task 3**.
4. **Multi-recipe merged order holds in `IN_PRODUCTION` until ALL recipes complete**: Completing pot 1 of a 2-recipe `FRESH_FOOD` order must keep the order in `IN_PRODUCTION`; only completing the final pot transitions it to `FREEZING` — pinned in **Task 6**.
5. **Tasting-pack order containing a later-unpublished recipe degrades safely**: If one of the 5 recipes in an older tasting-pack order is later unpublished (`INACTIVE`/`DRAFT`), order detail renders it as disabled ("已下架") and prevents checking/booking it while allowing the other 4 recipes to be booked or sent to custom recipe — pinned in **Task 10**.

---

## File Structure

### Backend (`backend/`)
- `prisma/schema.prisma` + new migration: `TastingPackConfig` (`targetMargin`, `dailyCutoffTime`, `autoProduceBags`), `Order.promisedShippingDate`, `TastingRecipeBagStock`, `TastingRecipeBagLedger`, `TastingOrderBagAllocation`, `TastingPackProductionPlan.recipeId` / `plannedBags`.
- `src/domain/pricing/pricing.service.ts`: `calculateTastingPackPriceByMargin` (replacing multiplier pricing) and `calculateMultiRecipeFreshFoodPrice` (per-recipe cycle discount + merged box/weight shipping).
- `src/application/tasting-pack/tasting-pack-config.service.ts`: validate and persist `targetMargin`, `priceRoundingMode`, `dailyCutoffTime`, `autoProduceBags`, `shelfLifeMonths`, `enabled`.
- `src/application/tasting-pack/tasting-pack-pricing.service.ts`: fixed `1 × 100g` per recipe quote with cost breakdown + target-margin derivation; remove `unitListPrice` / `costBasis`.
- `src/application/tasting-pack/tasting-recipe-bag-stock.service.ts` *(new)*: per-recipe 100g bag stock read/adjust/ledger, smart `computeSmartShippingDate`, atomic `reserveAndRecordShortfall`, `releaseForOrder`, `consumeOnShipment`, and `stockInFromProduction` (auto-allocating waiting orders and promoting fully fulfilled orders to `FREEZING`).
- `src/application/tasting-pack/tasting-pack-auto-production.service.ts` *(new)*: on tasting-pack payment, attach shortfall to existing in-transit 40-bag plan or create new 40-bag plan + merge into same-day `试吃装采购` list; on purchase-list completion, auto-create `STOCK` production batch (`100g × 40袋`).
- `src/application/tasting-pack/tasting-pack.service.ts`: lock `bagsPerRecipe = 1`, `packSpecG = 100`, enrich item snapshots with `coverImageUrl` + `mainIngredientsSummary`, return `estimatedShippingDate` & `isShipsToday` on shelf/detail/quote (no stock counts / `soldOut` / `unitListPrice`).
- `src/interfaces/controllers/tasting-pack.controller.ts`: expose updated config, quote-preview, recipe-bag-stock list/adjust/manual-40-bag trigger, and stripped customer endpoints.
- `src/application/order/order.service.ts` & `src/interfaces/controllers/orders.controller.ts`: tasting-pack smart-shipping order creation & payment hook (`handleTastingPackPaid`), `quoteMultiRecipeOrder`, `createMultiRecipeOrderFromSnapshot`, `promisedShippingDate` output, suppress `productionPhotos` for `TASTING_PACK`.
- `src/application/payment/wechat-payment.service.ts`: call `orderService.onFoodOrderPaid(orderId)` after WeChat payment marks `Order` `PAID`.
- `src/application/production/production-gate.ts`, `src/application/purchasing/purchasing.service.ts`, `src/application/production/kitchen.service.ts`, `src/application/order-center/order-center.service.ts`: isolate tasting-pack purchase lists from regular gate, trigger auto-scheduling on tasting purchase completion, expose `source`/`stockPortionPlan` to staff kitchen + skip prep-photo gate for `STOCK` units, trigger `stockInFromProduction` on `STOCK` unit completion, enforce all-order-items-completed gate for multi-recipe `FRESH_FOOD` orders, distinguish `试吃装` in order center & allow filtering.

### Admin Web (`admin-web/`)
- `src/api/tastingPack.ts`: sync DTOs for new config, cost-breakdown preview, recipe-bag stock, ledger, manual 40-bag trigger.
- `src/views/TastingPack/Config.vue`: Web-only pricing config with `targetMargin` step-by-step explanation & live verification card, `dailyCutoffTime`, `autoProduceBags`, `shelfLifeMonths`.
- `src/views/TastingPack/List.vue`: remove bag/gram/multiplier/list-price/max-sets inputs; add `16:9` cover uploader (`recipeApi.uploadImage`), `16:9` recipe selector/cards, live cost→price preview, optional `manualPrice`.
- `src/views/TastingPack/Stock.vue` & `src/views/TastingPack/index.vue`: switch to 2 tabs (`商品`, `100g试吃袋库存`) showing per-recipe available/reserved/in-transit bags, ledger table, manual adjust, and "主动制作 40 袋" button.
- `src/views/Orders/` list/filter: show `试吃装` badge under fresh food + subtype filter (`全部鲜食 / 常规鲜食 / 试吃装`).

### MiniApp (`miniapp/`)
- `src/api/tastingPack.ts`: updated customer shelf/detail/quote types (`estimatedShippingDate`, `isShipsToday`, `ingredientsSummary`) + `quoteMultiRecipeFreshFood`.
- `src/pages/home/index.vue`: always show tasting-pack entry when enabled & `>= 1` active pack (remove `!item.soldOut` filter); navigate directly to detail when `items.length === 1`, else list.
- `src/pages/tasting-pack/list.vue` & `index.vue`: de-bloated UI, strict `16:9` hero & recipe thumbnails, pure `预计 X月X日 发货` line, recipe ingredients drawer, no strike-through/stock count/soldOut.
- `src/pages/tasting-pack/multi-order.vue` *(new)* + `src/pages.json`: multi-recipe merged fresh-food booking page (DogContextPanel, per-recipe energy-density gram calculation, per-recipe 7/15/30-day cycle discount, merged packaging & weight shipping, `>= 1000g` order-level minimum, `合并结算` → checkout).
- `src/pages/checkout/index.vue`: support `estimatedShippingDate` on `stockBuy` and multi-item `MULTI_FRESH_FOOD` checkout mode.
- `src/pages/order-detail/index.vue`: hide prep photos for `TASTING_PACK`; render `16:9` recipe rows with checkbox + `预定` button + bottom bar (`按这 X 道去定制` & `预定选中的 X 道`); disable unpublished recipes safely.
- `src/pages/custom-recipe/index.vue`: accept `fromTastingRecipes` query/storage handoff and prefill/append `【试吃装偏好参考】...` into the active dog's custom-recipe notes draft.
- `src/pages/staff-purchasing/index.vue` & `detail.vue`: highlight `试吃装采购` badge distinctly from `鲜食日采`.
- `src/pages/staff-production/index.vue`, `detail.vue`, `print-label.vue`: highlight `试吃装制作单 · 100g × 40袋`, hide customer/dog & prep-photo blocks for `STOCK`, support 40-copy `试吃装 · 100g` thermal label printing (no dog name, no QR code).
- `src/pages/staff-order-center/index.vue`: keep `TASTING_PACK` under `鲜食`, add prominent `试吃装` badge + fresh-food sub-filter (`全部 / 常规鲜食 / 试吃装`), show multi-recipe title `食谱A 等X道` cleanly.

---

### Task 1: Backend Schema Migration & TastingPackConfig Target-Margin Upgrade

**Files:**
- Modify: `backend/prisma/schema.prisma`
- Create: `backend/prisma/migrations/20261215100000_tasting_pack_full_chain_v2/migration.sql`
- Modify: `backend/src/application/tasting-pack/tasting-pack-config.service.ts`
- Test: `backend/tests/application/tasting-pack/tasting-pack-config.service.spec.ts`

**Interfaces:**
- Produces:
  - Prisma models: `TastingRecipeBagStock`, `TastingRecipeBagLedger`, `TastingOrderBagAllocation`; new columns `TastingPackConfig.targetMargin`, `dailyCutoffTime`, `autoProduceBags`, `Order.promisedShippingDate`, `TastingPackProductionPlan.recipeId`, `TastingPackProductionPlan.plannedBags`.
  - `TastingPackConfigDto`: `{ enabled: boolean; targetMargin: number; priceRoundingMode: PriceRoundingMode; dailyCutoffTime: string; autoProduceBags: number; shelfLifeMonths: number; updatedAt: string | null }`.
  - `TastingPackConfigService.getConfig(): Promise<TastingPackConfigDto>` and `updateConfig(dto: UpdateTastingPackConfigDto): Promise<TastingPackConfigDto>`.

- [ ] **Step 1: Write failing unit tests for `TastingPackConfigService`**

In `backend/tests/application/tasting-pack/tasting-pack-config.service.spec.ts`, add/update tests asserting:
- default config returns `{ enabled: false, targetMargin: 0.25, priceRoundingMode: 'CEIL_TO_1', dailyCutoffTime: '18:00', autoProduceBags: 40, shelfLifeMonths: 6 }`;
- `updateConfig({ targetMargin: 0.35, dailyCutoffTime: '17:30', autoProduceBags: 50 })` persists and returns normalized values;
- `updateConfig({ targetMargin: 0.75 })` throws `BadRequestException` (bounds `[0, 0.70]`);
- `updateConfig({ targetMargin: -0.05 })` throws `BadRequestException`;
- `updateConfig({ dailyCutoffTime: '25:00' })` throws `BadRequestException` (must match `HH:mm`);
- `updateConfig({ autoProduceBags: 0 })` throws `BadRequestException` (positive integer `1..500`).

- [ ] **Step 2: Run config tests to verify they fail**

Run: `cd backend && npx jest tests/application/tasting-pack/tasting-pack-config.service.spec.ts`
Expected: FAIL (`targetMargin`, `dailyCutoffTime`, `autoProduceBags` not supported yet).

- [ ] **Step 3: Update `backend/prisma/schema.prisma`, create migration, and regenerate Prisma client**

Add the columns and 3 new tables following `docs/DATABASE_NAMING_CONVENTIONS.md`:
- `TastingPackConfig`: `targetMargin Decimal @default(0.25) @map("target_margin") @db.Decimal(5, 4)`, `dailyCutoffTime String @default("18:00") @map("daily_cutoff_time") @db.VarChar(5)`, `autoProduceBags Int @default(40) @map("auto_produce_bags")` (keep old columns nullable/defaulted for safe backward migration).
- `TastingPack`: default `bagsPerRecipe @default(1)`, `packSpecG @default(100)`.
- `Order`: `promisedShippingDate DateTime? @map("promised_shipping_date")`.
- `TastingPackProductionPlan`: make `tastingPackId String?` nullable, add `recipeId String? @map("recipe_id")`, `plannedBags Int? @map("planned_bags")` with `@@index([recipeId, status])`.
- New models `TastingRecipeBagStock` (`@@map("tasting_recipe_bag_stock")`), `TastingRecipeBagLedger` (`@@map("tasting_recipe_bag_ledger")`, enum `TastingRecipeBagLedgerReason`: `PRODUCTION_IN`, `MANUAL_ADJUST`, `ORDER_RESERVE`, `ORDER_RELEASE`, `ORDER_SHIP`, `RESHIP_RESERVE`), `TastingOrderBagAllocation` (`@@map("tasting_order_bag_allocation")`, unique `[orderId, recipeId]`).
Write `migration.sql` (including SQL backfill `target_margin = ROUND(GREATEST(0, LEAST(0.70, 1 - 1 / NULLIF(tasting_multiplier, 0))), 4)` where needed) and run `cd backend && npx prisma generate`.

- [ ] **Step 4: Implement updated `TastingPackConfigService`**

Update `backend/src/application/tasting-pack/tasting-pack-config.service.ts` to read/validate/persist `enabled`, `targetMargin` (`[0, 0.70]`), `priceRoundingMode`, `dailyCutoffTime` (`/^([01]\d|2[0-3]):([0-5]\d)$/`), `autoProduceBags` (`1..500`), `shelfLifeMonths` (`1..24`).

- [ ] **Step 5: Run config tests and verify pass**

Run: `cd backend && npx jest tests/application/tasting-pack/tasting-pack-config.service.spec.ts`
Expected: PASS.

- [ ] **Step 6: Commit Task 1**

```bash
bash scripts/session.sh commit backend/prisma/schema.prisma backend/prisma/migrations/20261215100000_tasting_pack_full_chain_v2 backend/src/application/tasting-pack/tasting-pack-config.service.ts backend/tests/application/tasting-pack/tasting-pack-config.service.spec.ts -m "feat(backend): add tasting-pack targetMargin config and 100g recipe-bag stock schema"
```

---

### Task 2: Target-Margin Tasting Pack Pricing & Fixed 100g Catalog Service

**Files:**
- Modify: `backend/src/domain/pricing/pricing.service.ts`
- Modify: `backend/src/application/tasting-pack/tasting-pack-pricing.service.ts`
- Modify: `backend/src/application/tasting-pack/tasting-pack.service.ts`
- Modify: `backend/src/application/tasting-pack/tasting-pack-snapshot.ts`
- Test: `backend/tests/domain/pricing/tasting-pack-pricing.spec.ts`
- Test: `backend/tests/application/tasting-pack/tasting-pack.service.spec.ts`

**Interfaces:**
- Consumes: `TastingPackConfigService.getConfig()`.
- Produces:
  - `PricingService.calculateTastingPackPrice(input: { recipes, targetMargin, globalConfig })` returning `{ productPrice: number; totalProductCost: number; costBreakdown; perRecipe; ... }` (NO `listPrice`, NO `tastingMultiplier`, shipping excluded from margin).
  - `TastingPackPricingService.quote({ specs, sets, manualUnitPrice? })` returning `{ unitCost, unitPrice, unitProfit, actualMarginRate, rawUnitPrice, targetMargin, priceRoundingMode, amountProduct, amountShipping, amountTotal, costBreakdown, perRecipe, totalNetFoodWeightG, totalPacks, totalWeightWithPackagingG }`.
  - `TastingPackService.create/update`: enforces `bagsPerRecipe = 1`, `packSpecG = 100`, stores `coverImageUrl` & `mainIngredientsSummary` in `TastingPackItem.recipeSnapshot`, returns clean shelf/detail DTOs without `unitListPrice` / `soldOut` / `availableSets`.

- [ ] **Step 1: Write failing pricing & catalog tests**

In `backend/tests/domain/pricing/tasting-pack-pricing.spec.ts`:
- assert `totalProductCost = 51`, `targetMargin = 0.25` produces `productPrice = 68` (formula `51 / (1 - 0.25) = 68`);
- assert `targetMargin = 0` produces `productPrice = 51` (cost price);
- assert `targetMargin = 0.25` with `totalProductCost = 50.4` (`50.4 / 0.75 = 67.2`) rounded with `CEIL_TO_1` produces `unitPrice = 68`, `unitProfit = 17.6`, `actualMarginRate = 0.2588`;
- assert existing `pricing-characterization.spec.ts` remains 100% unchanged for regular fresh food.
In `backend/tests/application/tasting-pack/tasting-pack.service.spec.ts`:
- assert `create()` always persists `bagsPerRecipe = 1` and `packSpecG = 100` regardless of caller input;
- assert `TastingPackItem.recipeSnapshot` captures `coverImageUrl` and `mainIngredientsSummary`;
- assert private/draft recipes are rejected;
- assert `listShelf()` and `getShelfItem()` do NOT expose `unitListPrice`, `availableSets`, or `soldOut`.

- [ ] **Step 2: Run pricing & catalog tests to verify failure**

Run: `cd backend && npx jest tests/domain/pricing/tasting-pack-pricing.spec.ts tests/application/tasting-pack/tasting-pack.service.spec.ts`
Expected: FAIL.

- [ ] **Step 3: Implement target-margin formula in `PricingService` & `TastingPackPricingService`, and lock 100g spec in `TastingPackService`**

- In `PricingService.calculateTastingPackPrice`: replace `totalProductCost * tastingMultiplier` with `totalProductCost / (1 - targetMargin)` (validate `0 <= targetMargin < 1`). Keep single-box/ice-pack merging via `mergePackagePlanRows`.
- In `TastingPackPricingService`: read `config.targetMargin` and `config.priceRoundingMode`; compute `rawUnitPrice = totalProductCost / (1 - targetMargin)` → `applyPriceRounding`; compute `unitProfit = round2(unitPrice - unitCost)` and `actualMarginRate`.
- In `TastingPackService`: hard-enforce `bagsPerRecipe = 1`, `packSpecG = 100` (max 10 sets internal guardrail in `assertPurchasable`, no stock check blocking purchase!). Enrich `buildItemSnapshots` & `buildTastingPackOrderSnapshot` with `coverImageUrl` and `mainIngredientsSummary` (top meat/core ingredients names from `recipe.items`).

- [ ] **Step 4: Run pricing, characterization & catalog tests**

Run: `cd backend && npx jest tests/domain/pricing/pricing-characterization.spec.ts tests/domain/pricing/tasting-pack-pricing.spec.ts tests/application/tasting-pack/tasting-pack.service.spec.ts`
Expected: PASS (zero drift on existing fresh-food pricing).

- [ ] **Step 5: Commit Task 2**

```bash
bash scripts/session.sh commit backend/src/domain/pricing/pricing.service.ts backend/src/application/tasting-pack/tasting-pack-pricing.service.ts backend/src/application/tasting-pack/tasting-pack.service.ts backend/src/application/tasting-pack/tasting-pack-snapshot.ts backend/tests/domain/pricing/tasting-pack-pricing.spec.ts backend/tests/application/tasting-pack/tasting-pack.service.spec.ts -m "feat(backend): switch tasting-pack pricing to targetMargin and lock 100g spec"
```

---

### Task 3: Per-Recipe 100g Bag Stock & Smart Shipping Date Engine

**Files:**
- Create: `backend/src/application/tasting-pack/tasting-recipe-bag-stock.service.ts`
- Test: `backend/tests/application/tasting-pack/tasting-recipe-bag-stock.service.spec.ts`

**Interfaces:**
- Consumes: `PrismaService`, `TastingPackConfigService`, `TimezoneUtil`, `computeEstimatedShippingDate`.
- Produces:
  - `SmartShippingEstimate`: `{ estimatedShippingDate: string; isShipsToday: boolean; hasStockShortfall: boolean; targetProductionDate: Date | null }`.
  - `TastingRecipeBagStockService`:
    - `computeSmartShippingEstimate(params: { recipeIds: string[]; sets: number; now?: Date }): Promise<SmartShippingEstimate>`
    - `reserveAndRecordShortfall(params: { orderId: string; recipeIds: string[]; sets: number; operatorId?: string | null }): Promise<{ hasShortfall: boolean; shortfalls: Array<{ recipeId: string; shortfallBags: number }> }>`
    - `releaseForOrder(params: { orderId: string; note?: string; operatorId?: string | null }): Promise<{ releasedBags: number }>`
    - `consumeOnShipment(params: { orderId: string; operatorId?: string | null }): Promise<{ shippedBags: number }>`
    - `stockInFromProduction(params: { recipeId: string; bags: number; productionPlanId?: string | null; productionUnitId?: string | null; operatorId?: string | null }): Promise<{ stockedBags: number; readyOrderIds: string[] }>`
    - `adjustStock(params: { recipeId: string; delta: number; note: string; operatorId?: string | null }): Promise<RecipeBagStockView>`
    - `listStocks(): Promise<RecipeBagStockView[]>` & `listLedger(params): Promise<...>`

- [ ] **Step 1: Write failing unit tests covering smart shipping, partial stock, and stock-in wakeup**

In `backend/tests/application/tasting-pack/tasting-recipe-bag-stock.service.spec.ts`:
- `all recipes available >= sets` & `now = 2026-12-15 17:59 +08:00` → `{ estimatedShippingDate: '2026-12-15', isShipsToday: true, hasStockShortfall: false, targetProductionDate: null }`;
- `all recipes available >= sets` & `now = 2026-12-15 18:00 +08:00` → `{ estimatedShippingDate: '2026-12-16', isShipsToday: false, hasStockShortfall: false, targetProductionDate: null }`;
- **Review Focus #3 (partial stock multi-set)**: recipe A has `10` bags, recipe B has `1` bag, customer buys `sets = 2` at `14:00 +08:00` → `hasStockShortfall: true`, `targetProductionDate = 2026-12-16` (fresh-food rule: after 06:00 → tomorrow), `estimatedShippingDate = '2026-12-17'`, `reserveAndRecordShortfall` locks `2` of A and `1` of B (`reservedFromStockBags = 1`, `pendingProductionBags = 1`);
- `out of stock` at `05:30 +08:00` → `targetProductionDate = 2026-12-15` (before 06:00 → today), `estimatedShippingDate = '2026-12-16'`;
- `releaseForOrder` returns only `reservedFromStockBags` to `availableBags` and is idempotent;
- `stockInFromProduction({ recipeId: 'B', bags: 40 })` fulfills waiting order's `pendingProductionBags = 1`, puts remaining `39` into `availableBags`, and returns `readyOrderIds: [orderId]` once all allocations for that order have `pendingProductionBags === 0`.

- [ ] **Step 2: Run tests to verify failure**

Run: `cd backend && npx jest tests/application/tasting-pack/tasting-recipe-bag-stock.service.spec.ts`
Expected: FAIL (service file not found).

- [ ] **Step 3: Implement `TastingRecipeBagStockService`**

Use Prisma `$transaction` with row-level `SELECT ... FOR UPDATE` (or conditional atomic update + upsert) on `tasting_recipe_bag_stock` so concurrent orders never drive `available_bags < 0`. When computing `computeSmartShippingEstimate`, if any recipe has shortfall and already has an open `TastingPackProductionPlan` whose `plannedDate` is later than `TimezoneUtil.calculateProductionDate(now)`, take the later date and add 1 day via `computeEstimatedShippingDate`.

- [ ] **Step 4: Run tests to verify pass**

Run: `cd backend && npx jest tests/application/tasting-pack/tasting-recipe-bag-stock.service.spec.ts`
Expected: PASS.

- [ ] **Step 5: Commit Task 3**

```bash
bash scripts/session.sh commit backend/src/application/tasting-pack/tasting-recipe-bag-stock.service.ts backend/tests/application/tasting-pack/tasting-recipe-bag-stock.service.spec.ts -m "feat(backend): add per-recipe 100g tasting bag stock and smart shipping engine"
```

---

### Task 4: Auto-40-Bag Production Orchestration & Payment-to-Shipping Wiring

**Files:**
- Create: `backend/src/application/tasting-pack/tasting-pack-auto-production.service.ts`
- Modify: `backend/src/application/order/order.service.ts`
- Modify: `backend/src/application/payment/wechat-payment.service.ts`
- Modify: `backend/src/interfaces/controllers/tasting-pack.controller.ts`
- Modify: `backend/src/interfaces/controllers/orders.controller.ts`
- Modify: `backend/src/app.module.ts`
- Test: `backend/tests/application/tasting-pack/tasting-pack-auto-production.spec.ts`
- Test: `backend/tests/application/tasting-pack/tasting-pack-order.spec.ts`

**Interfaces:**
- Consumes: `TastingRecipeBagStockService`, `TastingPackConfigService`, `TastingPackPricingService`, `TastingPackPurchasingPort`, `ProductionService`.
- Produces:
  - `TastingPackAutoProductionService.onTastingOrderPaid(orderId: string): Promise<{ mode: 'IN_STOCK' | 'AUTO_PRODUCE'; planIds: string[] }>`
  - `TastingPackAutoProductionService.triggerManualProduction(params: { recipeId: string; bags?: number; plannedDate?: string; operatorId: string }): Promise<...>`
  - `TastingPackAutoProductionService.onTastingPurchaseListCompleted(purchaseListId: string, operatorId?: string | null): Promise<{ batchId: string | null }>`
  - Updated `PublicTastingPackController`: shelf/detail/quote return `estimatedShippingDate` & `isShipsToday`, never return `soldOut` / `availableSets` / `unitListPrice`.
  - Updated `AdminTastingPackController`: `/recipe-bag-stocks`, `/recipe-bag-stocks/:recipeId/adjust`, `/recipe-bag-stocks/:recipeId/produce`, `/recipe-bag-ledger`.

- [ ] **Step 1: Write failing tests for burst deduplication & end-to-end tasting order payment/shipping**

In `backend/tests/application/tasting-pack/tasting-pack-auto-production.spec.ts`:
- **Review Focus #1 (burst deduplication)**: Two orders (`O1`, `O2`, each needing 1 bag of recipe R1 where `availableBags = 0`) call `onTastingOrderPaid` back-to-back → only ONE `TastingPackProductionPlan` (`plannedBags = 40`) is created; `O1` and `O2` both link their `TastingOrderBagAllocation.linkedProductionPlanId` to that same plan;
- When `41` bags total are demanded across orders, the 41st bag spawns a second 40-bag plan;
- Same-day shortfalls for recipes R1 and R2 merge into ONE `PENDING` `试吃装采购` list (`sourceTastingPackPlanId` / linked plans);
- Calling `onTastingPurchaseListCompleted(listId)` creates a `ProductionBatch` (`source = 'STOCK'`) with `PackagingUnit` (`stockPortionPlan = { packageSpecG: 100, packageCount: 40 }`);
- In `tasting-pack-order.spec.ts`:
  - Paid full-stock order stays `PAID` with `promisedShippingDate` set (today if `< 18:00`, tomorrow if `>= 18:00`) and is immediately shippable;
  - Paid shortfall order transitions to `PURCHASING` with `targetProductionDate` set, CANNOT be shipped prematurely while `pendingProductionBags > 0`, and transitions to `FREEZING` once `stockInFromProduction` fulfills all allocations;
  - Cancelling a shortfall order before shipment releases `reservedFromStockBags` back to stock and does NOT cancel the 40-bag production plan;
  - `OrdersController` detail response omits `productionPhotos` (`[]`) for `OrderType.TASTING_PACK`, returns `estimatedShippingDate` from `promisedShippingDate ?? computeEstimatedShippingDate(targetProductionDate)`, and enriches each dish in `tastingPackDishes` with `{ recipeId, name, coverImageUrl, isAvailable }` (checking `recipeRepository.findLatestPublicById(recipeId) !== null`) so the miniapp can disable later-unpublished recipes cleanly.

- [ ] **Step 2: Run tests to verify failure**

Run: `cd backend && npx jest tests/application/tasting-pack/tasting-pack-auto-production.spec.ts tests/application/tasting-pack/tasting-pack-order.spec.ts`
Expected: FAIL.

- [ ] **Step 3: Implement `TastingPackAutoProductionService` and wire into `OrderService`, `WechatPaymentService`, and controllers**

- In `OrderService.createTastingPackOrderFromSnapshot`: call `tastingRecipeBagStockService.reserveAndRecordShortfall`, persist `promisedShippingDate` (from smart estimate) and `targetProductionDate` (null if all in stock, else `prodDate`).
- In `OrderService.confirmPaymentAdmin` and `WechatPaymentService` food-order paid path: invoke `tastingPackAutoProductionService.onTastingOrderPaid(order.id)` when `order.type === OrderType.TASTING_PACK` (idempotent guard).
- In `OrderService.markAsShipped`: call `tastingRecipeBagStockService.consumeOnShipment({ orderId })` and reject shipping if any `TastingOrderBagAllocation.pendingProductionBags > 0`.
- Wire `AdminTastingPackController` and `PublicTastingPackController` endpoints.

- [ ] **Step 4: Run tests and TypeScript typecheck**

Run: `cd backend && npx jest tests/application/tasting-pack/ && npx tsc --noEmit`
Expected: PASS, 0 TS errors.

- [ ] **Step 5: Commit Task 4**

```bash
bash scripts/session.sh commit backend/src/application/tasting-pack backend/src/application/order/order.service.ts backend/src/application/payment/wechat-payment.service.ts backend/src/interfaces/controllers/tasting-pack.controller.ts backend/src/interfaces/controllers/orders.controller.ts backend/src/app.module.ts backend/tests/application/tasting-pack -m "feat(backend): wire smart shipping, auto-40-bag production, and payment hooks"
```

---

### Task 5: Purchasing Gate Isolation, Kitchen `STOCK` Support (No Prep Photos), & Order Center Filtering

**Files:**
- Modify: `backend/src/application/production/production-gate.ts`
- Modify: `backend/src/application/purchasing/purchasing.service.ts`
- Modify: `backend/src/application/production/kitchen.service.ts`
- Modify: `backend/src/application/order-center/order-center.service.ts`
- Test: `backend/tests/application/tasting-pack/tasting-pack-ops-integration.spec.ts`

**Interfaces:**
- Consumes: `TastingPackAutoProductionService.onTastingPurchaseListCompleted`, `TastingRecipeBagStockService.stockInFromProduction`.
- Produces:
  - `assertPurchaseListsCompleted(lists, dateLabel)`: excludes lists where `sourceTastingPackPlanId != null` (or `isTastingPackPurchase === true`) from blocking regular fresh-food scheduling.
  - `PurchasingService` list/detail DTOs include `isTastingPack: boolean` and `purchaseTagLabel: '试吃装采购' | '鲜食日采' | '原料补货'`; completing a tasting-pack purchase list invokes `onTastingPurchaseListCompleted`.
  - `KitchenService` task list/detail DTOs include `batchSource: 'ORDER' | 'STOCK'`, `isTastingPackTask: boolean`, `stockPortionPlan: { packageSpecG: number; packageCount: number } | null`, `requiresPrepPhotos: boolean` (`false` for `STOCK`); `completeProductionTask` skips the `>= 2 photos` check for `STOCK` units and calls `stockInFromProduction` using actual produced bags (`actualBags ?? stockPortionPlan.packageCount`).
  - `OrderCenterService`: keeps `TASTING_PACK` under `type: 'FOOD'` with `subtypeLabel: '试吃装'`, supports query filter `foodSubtype?: 'ALL' | 'REGULAR' | 'TASTING_PACK'`, and only puts `TASTING_PACK` in `TO_SHIP` when `status === 'PAID'` (all in stock) OR `status === 'FREEZING'` (auto-produced & stocked).

- [ ] **Step 1: Write failing integration tests for gate isolation, no-photo completion, and order center**

In `backend/tests/application/tasting-pack/tasting-pack-ops-integration.spec.ts`:
- **Review Focus #2 (gate isolation)**: `assertPurchaseListsCompleted` passes when regular `ORDER_DEMAND` list is `COMPLETED` even if a `sourceTastingPackPlanId != null` list on the same date is still `PENDING`;
- Completing a tasting-pack `PurchaseList` triggers `onTastingPurchaseListCompleted`;
- `KitchenService.completeProductionTask` succeeds with `0` photos when `batch.source === 'STOCK'` (while still throwing on `0` photos for regular `ORDER` tasks) and invokes `stockInFromProduction` to promote waiting tasting-pack orders to `FREEZING`;
- `OrderCenterService` returns `TASTING_PACK` under `FOOD` with `subtypeLabel: '试吃装'`, respects `foodSubtype: 'TASTING_PACK'` / `'REGULAR'`, and puts `PURCHASING`/`IN_PRODUCTION` tasting-pack orders in their production stage (NOT `TO_SHIP`).

- [ ] **Step 2: Run tests to verify failure**

Run: `cd backend && npx jest tests/application/tasting-pack/tasting-pack-ops-integration.spec.ts`
Expected: FAIL.

- [ ] **Step 3: Implement gate isolation, purchasing merge/completion hook, kitchen `STOCK` payload & completion hook, and order-center filter**

Implement the exact interface changes above in `production-gate.ts`, `purchasing.service.ts`, `production/kitchen.service.ts`, and `order-center.service.ts`. Ensure `mergeOrCreateTastingPurchaseList` merges ingredient requirements cleanly into an existing `PENDING` tasting purchase list on the same `targetDate` (creating a new one only if none is `PENDING`).

- [ ] **Step 4: Run tests & typecheck**

Run: `cd backend && npx jest tests/application/tasting-pack/ && npx tsc --noEmit`
Expected: PASS.

- [ ] **Step 5: Commit Task 5**

```bash
bash scripts/session.sh commit backend/src/application/production/production-gate.ts backend/src/application/purchasing/purchasing.service.ts backend/src/application/production/kitchen.service.ts backend/src/application/order-center/order-center.service.ts backend/tests/application/tasting-pack/tasting-pack-ops-integration.spec.ts -m "feat(backend): isolate tasting purchase gate, support STOCK kitchen completion, and add order-center filter"
```

---

### Task 6: Backend Multi-Recipe Merged Fresh-Food Quote, Order Creation, & All-Pots Completion Gate

**Files:**
- Modify: `backend/src/domain/pricing/pricing.service.ts`
- Modify: `backend/src/application/order/order.service.ts`
- Modify: `backend/src/interfaces/controllers/orders.controller.ts`
- Modify: `backend/src/application/production/kitchen.service.ts`
- Test: `backend/tests/application/order/multi-recipe-order.spec.ts`

**Interfaces:**
- Consumes: `PricingService.calculateRecipeCost`, `mergePackagePlanRows`, `ShippingService`, `resolveOrderCycleDiscount`.
- Produces:
  - `POST /api/v1/orders/quote-multi` (auth required):
    - Input: `{ dogId: string; addressId?: string; items: Array<{ recipeId: string; cycleDays?: number | null; quantityG: number; packageCount: number; packageSpecG: number; packagePlan?: Array<{ packageSpecG: number; packageCount: number }> }> }`
    - Output: `{ snapshotId: string; minOrderMet: boolean; minOrderWeightG: number; totalNetFoodWeightG: number; amountProduct: number; amountShipping: number; amountTotal: number; totalDiscountAmount: number; items: Array<{ recipeId: string; recipeName: string; coverImageUrl: string | null; quantityG: number; packageCount: number; packageSpecG: number; discountRate: number; discountTag: string; itemSubtotal: number }> }`
  - `POST /api/v1/orders` with `{ pricingSnapshotId }` where `snapshot.requestParams.kind === 'MULTI_FRESH_FOOD'`: creates 1 `Order` (`type = FRESH_FOOD`) with $N$ `OrderItem` rows in one transaction.
  - `KitchenService.uploadTaskPhotos` & `completeProductionTask`: check `areAllOrderItemsCompletedAcrossBatches(order)` before calling `order.markAsFreezing()`.

- [ ] **Step 1: Write failing tests for multi-recipe pricing, per-recipe cycle discount, merged shipping, and all-pots completion gate**

In `backend/tests/application/order/multi-recipe-order.spec.ts`:
- 2 recipes (`A`: standard 15-day `2000g` → `0.98`, `B`: standard 7-day `1000g` → `1.0`):
  - merged packaging calculates 1 shared cold-chain box set for `3000g`;
  - shipping calculates ONCE on total merged weight (`base + continuation` — saving only the duplicate base fee, NOT waiving continuation weight);
  - recipe `A` receives `0.98` cycle discount on its product + weight-proportional box/shipping share; recipe `B` receives `1.0` (no discount);
  - when only 1 recipe is passed, result matches existing single-recipe `calculateOrderPrice` + `resolveOrderCycleDiscount` within `0.01`;
- Order-level minimum weight check: `A = 600g` + `B = 600g` (`total = 1200g >= 1000g`) passes `minOrderMet = true`; `A = 400g` + `B = 400g` (`800g < 1000g`) returns `minOrderMet = false` and blocks order creation;
- `createOrderFromSnapshot` with `MULTI_FRESH_FOOD` snapshot creates 1 `Order` containing 2 `OrderItem` rows;
- **Review Focus #4 (all-pots completion gate)**: for a 2-item `FRESH_FOOD` order scheduled across 2 `PackagingUnit` pots, completing pot 1 (or uploading photos on pot 1) leaves `order.status === IN_PRODUCTION`; completing pot 2 transitions `order.status === FREEZING`.

- [ ] **Step 2: Run tests to verify failure**

Run: `cd backend && npx jest tests/application/order/multi-recipe-order.spec.ts`
Expected: FAIL.

- [ ] **Step 3: Implement `calculateMultiRecipeFreshFoodPrice`, `quoteMultiRecipeOrder`, `createMultiRecipeOrderFromSnapshot`, and harden `KitchenService` multi-item `FREEZING` gate**

- Ensure `resolveOrderCycleDiscount` runs per item using each recipe's own `expectedDailyIntakeG` (derived from dog's target kcal ÷ that recipe's `energyDensityKcalPerKg`) and `dog.mealsPerDay`.
- In `KitchenService.uploadTaskPhotos` (line ~882) and `completeProductionTask` (line ~1028): verify that EVERY `item.id` in `order.items` belongs to completed `PackagingUnit`(s) across the order's production batches before transitioning `order.markAsFreezing()`.

- [ ] **Step 4: Run tests & full backend typecheck**

Run: `cd backend && npx jest tests/application/order/multi-recipe-order.spec.ts tests/domain/pricing/pricing-characterization.spec.ts && npx tsc --noEmit`
Expected: PASS.

- [ ] **Step 5: Commit Task 6**

```bash
bash scripts/session.sh commit backend/src/domain/pricing/pricing.service.ts backend/src/application/order/order.service.ts backend/src/interfaces/controllers/orders.controller.ts backend/src/application/production/kitchen.service.ts backend/tests/application/order/multi-recipe-order.spec.ts -m "feat(backend): support multi-recipe merged fresh-food orders with per-recipe cycle discounts"
```

---

### Task 7: Admin Web — Target-Margin Pricing Settings & Simplified 16:9 Pack Config

**Files:**
- Modify: `admin-web/src/api/tastingPack.ts`
- Modify: `admin-web/src/views/TastingPack/Config.vue`
- Modify: `admin-web/src/views/TastingPack/List.vue`
- Test: `admin-web/src/views/TastingPack/__tests__/tastingPackConfigAndList.spec.ts`

**Interfaces:**
- Consumes: Task 1–2 `/api/v1/admin/tasting-pack/config`, `/quote-preview`, `/packs`.
- Produces: Clean Web-only pricing config page (embedded in `/settings/pricing?tab=tasting`) and de-bloated tasting-pack catalog editor.

- [ ] **Step 1: Write failing regression/unit tests for Admin Web Config & List**

In `admin-web/src/views/TastingPack/__tests__/tastingPackConfigAndList.spec.ts`:
- assert `Config.vue` renders `试吃装目标利润率`, explains `商品售价 = 单套总成本 ÷ (1 − 目标利润率)` in Chinese, has `dailyCutoffTime` (`18:00`) and `autoProduceBags` (`40`), and contains NO `试吃倍率` / `划线价` / `立省` / `成本基数`;
- assert `List.vue` uses `el-upload` + `recipeApi.uploadImage` (not raw URL text input), enforces `16:9` cover preview & recipe thumbnails, contains NO `每道菜袋数` / `每袋克重` / `单次限购` / `划线价` inputs, and shows live cost→price preview inside the dialog.

- [ ] **Step 2: Run Vitest to verify failure**

Run: `cd admin-web && npx vitest run src/views/TastingPack/__tests__/tastingPackConfigAndList.spec.ts`
Expected: FAIL.

- [ ] **Step 3: Update `admin-web/src/api/tastingPack.ts`, `Config.vue`, and `List.vue`**

- `Config.vue`: replace multiplier/costBasis/maxSets/threshold/defaultRestock/bag/gram form items with `enabled`, `targetMargin` (displayed as `%` integer/decimal `0–70%`, stored as `0–0.70`, with the exact 3-step formula & live verification card from v4 prototype), `priceRoundingMode`, `dailyCutoffTime` (`18:00`), `autoProduceBags` (`40`), `shelfLifeMonths` (`6`).
- `List.vue`: replace URL `<el-input>` with `<el-upload>` calling `recipeApi.uploadImage(file)` in a `16:9` frame; show `16:9` recipe thumbnails in selected recipe cards; remove bag/gram/maxSetsOverride/listPrice fields; auto-call `quotePreview` when recipes change; keep optional `manualPrice`.

- [ ] **Step 4: Run Vitest & Admin Web build**

Run: `cd admin-web && npx vitest run src/views/TastingPack/__tests__/tastingPackConfigAndList.spec.ts && npm run build`
Expected: PASS, 0 TS/Vite errors.

- [ ] **Step 5: Commit Task 7**

```bash
bash scripts/session.sh commit admin-web/src/api/tastingPack.ts admin-web/src/views/TastingPack/Config.vue admin-web/src/views/TastingPack/List.vue admin-web/src/views/TastingPack/__tests__/tastingPackConfigAndList.spec.ts -m "feat(admin-web): redesign tasting-pack targetMargin config and 16:9 product editor"
```

---

### Task 8: Admin Web — 100g Recipe-Bag Stock Management & Order List `试吃装` Subtype Filter

**Files:**
- Modify: `admin-web/src/views/TastingPack/index.vue`
- Modify: `admin-web/src/views/TastingPack/Stock.vue`
- Modify: `admin-web/src/views/Orders/orderType.ts` (and Web order list view)
- Test: `admin-web/src/views/TastingPack/__tests__/tastingPackStock.spec.ts`

**Interfaces:**
- Consumes: Task 4 `/api/v1/admin/tasting-pack/recipe-bag-stocks`, `/adjust`, `/produce`, `/recipe-bag-ledger`, and Task 5 order-center `foodSubtype` filter.
- Produces: 2-tab `/tasting-pack` (`商品`, `100g试吃袋库存`) with per-recipe stock table, in-transit 40-bag status, manual adjust, "主动制作 40 袋", and stock ledger table; Web order list shows `试吃装` tag under fresh food with filter.

- [ ] **Step 1: Write failing tests for Stock & tab consolidation**

In `admin-web/src/views/TastingPack/__tests__/tastingPackStock.spec.ts`:
- assert `TastingPack/index.vue` consolidates into 2 clean tabs (`商品` and `100g试吃袋库存`, removing redundant manual 5-step `备货` tab);
- assert `Stock.vue` displays per-recipe available bags, reserved bags, in-transit 40-bag tasks, stock ledger table, manual adjust dialog, and "主动做 40 袋" action, with NO FIFO expiry-batch picking clutter.

- [ ] **Step 2: Run Vitest to verify failure**

Run: `cd admin-web && npx vitest run src/views/TastingPack/__tests__/tastingPackStock.spec.ts`
Expected: FAIL.

- [ ] **Step 3: Implement updated `TastingPack/index.vue`, `Stock.vue`, and Web order list `试吃装` tag/filter**

Update `index.vue`, `Stock.vue`, and Web order list view to consume the new endpoints and filter.

- [ ] **Step 4: Run Vitest & Admin Web build**

Run: `cd admin-web && npx vitest run src/views/TastingPack/__tests__/ && npm run build`
Expected: PASS.

- [ ] **Step 5: Commit Task 8**

```bash
bash scripts/session.sh commit admin-web/src/views/TastingPack admin-web/src/views/Orders -m "feat(admin-web): add 100g recipe-bag stock management, ledger, and tasting-pack order filter"
```

---

### Task 9: MiniApp Customer — Always-On Home Entry, Clean 16:9 Tasting Pack Pages, & Pure ETA Checkout

**Files:**
- Modify: `miniapp/src/api/tastingPack.ts`
- Modify: `miniapp/src/pages/home/index.vue`
- Modify: `miniapp/src/pages/tasting-pack/list.vue`
- Modify: `miniapp/src/pages/tasting-pack/index.vue`
- Modify: `miniapp/src/pages/checkout/index.vue`
- Test: `miniapp/src/pages/tasting-pack.regression.spec.ts`

**Interfaces:**
- Consumes: Task 4 public `/tasting-packs`, `/tasting-packs/:idOrCode`, `/tasting-packs/:idOrCode/quote`.
- Produces: Clean customer purchase flow displaying only `预计 X月X日 发货` (or `预计 X月X日（今日）发货`) and strict `16:9` covers.

- [ ] **Step 1: Write failing regression tests in `miniapp/src/pages/tasting-pack.regression.spec.ts`**

Assert:
- `home/index.vue` does NOT filter out packs by `!item.soldOut`, and routes directly to `/pages/tasting-pack/index?packId=...` when `items.length === 1` and `/pages/tasting-pack/list` when `items.length > 1`;
- `tasting-pack/list.vue` and `tasting-pack/index.vue` contain NO `已售罄`, `立省`, `list-price`, `现货`, `库存不足`, `到货提醒`, and enforce `aspect-ratio: 16 / 9` for hero & recipe cover thumbnails;
- `tasting-pack/index.vue` renders `发货时间` with `预计 ... 发货`, supports tapping a recipe row to open an ingredient-detail drawer (`16:9` cover + ingredients), and passes `estimatedShippingDate` into `direct_buy_order_config` for `checkout/index.vue`.

- [ ] **Step 2: Run MiniApp Vitest to verify failure**

Run: `cd miniapp && npx vitest run src/pages/tasting-pack.regression.spec.ts`
Expected: FAIL.

- [ ] **Step 3: Implement updates in `api/tastingPack.ts`, `home/index.vue`, `tasting-pack/list.vue`, `tasting-pack/index.vue`, and `checkout/index.vue`**

Apply the exact v4 prototype layout and copy rules: pure ETA, `16:9` thumbnails (`aspect-ratio: 16 / 9`), recipe drawer, zero stock/discount copy, stepper `1..10`.

- [ ] **Step 4: Run Vitest & verify pass**

Run: `cd miniapp && npx vitest run src/pages/tasting-pack.regression.spec.ts`
Expected: PASS.

- [ ] **Step 5: Commit Task 9**

```bash
bash scripts/session.sh commit miniapp/src/api/tastingPack.ts miniapp/src/pages/home/index.vue miniapp/src/pages/tasting-pack/list.vue miniapp/src/pages/tasting-pack/index.vue miniapp/src/pages/checkout/index.vue miniapp/src/pages/tasting-pack.regression.spec.ts -m "feat(miniapp): simplify tasting-pack entry, 16:9 detail UI, and pure ETA display"
```

---

### Task 10: MiniApp Customer — Post-Tasting Order Detail Pick, Multi-Recipe Merged Booking (`预定`), & Custom-Recipe Handoff

**Files:**
- Modify: `miniapp/src/pages/order-detail/index.vue`
- Create: `miniapp/src/pages/tasting-pack/multi-order.vue`
- Modify: `miniapp/src/pages.json`
- Modify: `miniapp/src/pages/checkout/index.vue`
- Modify: `miniapp/src/pages/custom-recipe/index.vue`
- Test: `miniapp/src/pages/tasting-pack-conversion.regression.spec.ts` *(new)*

**Interfaces:**
- Consumes: Task 6 `POST /api/v1/orders/quote-multi` & `POST /api/v1/orders` (`MULTI_FRESH_FOOD`), existing `DogContextPanel`, `LifeStageVersionBar`, and `custom-recipe-draft` helpers.
- Produces: Complete post-tasting booking & custom-recipe handoff flow.

- [ ] **Step 1: Write failing regression tests in `miniapp/src/pages/tasting-pack-conversion.regression.spec.ts`**

Assert:
- `order-detail/index.vue`:
  - hides production/prep photos completely when `isStockOrder` is true;
  - renders tasting-pack dishes with `16:9` thumbnails (`aspect-ratio: 16 / 9`), checkboxes, single-row `预定` button (NOT `买正装`), and bottom actions `按这 X 道去定制` + `预定选中的 X 道`;
  - **Review Focus #5 (unpublished recipe guardrail)**: dishes whose `isAvailable === false` render disabled with `已下架` and cannot be checked or booked;
- `tasting-pack/multi-order.vue` (registered in `pages.json` under `pages/tasting-pack` subpackage):
  - shows dog selector with daily kcal + meals/day, computes per-recipe bag weight from each recipe's own energy density, shows per-recipe `7天 / 15天 98折 / 30天 95折` selector, calls `/orders/quote-multi`, checks order-level `>= 1000g` minimum, and navigates to `checkout/index.vue` with `mode=multiFreshBuy`;
- `custom-recipe/index.vue`:
  - reads `tasting_pack_custom_handoff` storage/query on load and prefills/appends `【试吃装偏好参考】...` into the active dog's notes input without wiping existing user text.

- [ ] **Step 2: Run Vitest to verify failure**

Run: `cd miniapp && npx vitest run src/pages/tasting-pack-conversion.regression.spec.ts`
Expected: FAIL.

- [ ] **Step 3: Implement order-detail pick UI, `multi-order.vue`, `checkout` multi-item support, and `custom-recipe/index.vue` handoff**

- When 1 dish is selected and user taps `预定选中的 1 道` (or taps a row's `预定`), route directly to `/pages/recipe-order/index?id=<recipeId>`.
- When `>= 2` dishes are selected, route to `/pages/tasting-pack/multi-order?recipeIds=...` using `16:9` covers and `POST /api/v1/orders/quote-multi`.
- In `checkout/index.vue`, support `mode=multiFreshBuy` displaying all selected recipes, unified production date picker, merged shipping fee, and submitting `{ pricingSnapshotId, addressId, targetProductionDate, customerNote }`.

- [ ] **Step 4: Run Vitest to verify pass**

Run: `cd miniapp && npx vitest run src/pages/tasting-pack-conversion.regression.spec.ts src/pages/tasting-pack.regression.spec.ts`
Expected: PASS.

- [ ] **Step 5: Commit Task 10**

```bash
bash scripts/session.sh commit miniapp/src/pages/order-detail/index.vue miniapp/src/pages/tasting-pack/multi-order.vue miniapp/src/pages.json miniapp/src/pages/checkout/index.vue miniapp/src/pages/custom-recipe/index.vue miniapp/src/pages/tasting-pack-conversion.regression.spec.ts -m "feat(miniapp): add post-tasting multi-recipe merged booking and custom-recipe handoff"
```

---

### Task 11: MiniApp Staff — Purchasing / Production / Labels / Order Center Distinction + Build Verification

**Files:**
- Modify: `miniapp/src/pages/staff-purchasing/index.vue`
- Modify: `miniapp/src/pages/staff-purchasing/detail.vue`
- Modify: `miniapp/src/pages/staff-production/index.vue`
- Modify: `miniapp/src/pages/staff-production/detail.vue`
- Modify: `miniapp/src/pages/staff-production/print-label.vue`
- Modify: `miniapp/src/pages/staff-order-center/index.vue`
- Test: `miniapp/src/pages/staff-tasting-pack.regression.spec.ts` *(new)*

**Interfaces:**
- Consumes: Task 5 purchasing `isTastingPack`/`purchaseTagLabel`, kitchen `isTastingPackTask`/`stockPortionPlan`/`requiresPrepPhotos`, and order-center `foodSubtype` filter.
- Produces: Zero new staff pages; crystal-clear `试吃装采购`, `试吃装制作单（100g × 40袋）`, 40-copy `试吃装 · 100g` label print, and `试吃装` badge + filter inside existing `订单中心`.

- [ ] **Step 1: Write failing regression tests in `miniapp/src/pages/staff-tasting-pack.regression.spec.ts`**

Assert:
- `staff-purchasing/index.vue` & `detail.vue` render `试吃装采购` tag distinctly when `isTastingPack` or `sourceTastingPackPlanId` is present;
- `staff-production/index.vue` & `detail.vue` render `试吃装制作单` badge, display `stockPortionPlan` (`100g × 40 袋`), hide customer/dog rows and prep-photo upload section when `requiresPrepPhotos === false` / `isTastingPackTask`, and allow completing task with actual bag count without photos;
- `staff-production/print-label.vue` builds a 40-copy label item (`试吃装 · 100g`, recipe name, production date, shelf life, no dog name, no QR code) when opened from a `STOCK` tasting task;
- `staff-order-center/index.vue` keeps `TASTING_PACK` under `鲜食`, renders `试吃装` badge prominently, and exposes the fresh-food sub-filter (`全部 / 常规鲜食 / 试吃装`).

- [ ] **Step 2: Run Vitest to verify failure**

Run: `cd miniapp && npx vitest run src/pages/staff-tasting-pack.regression.spec.ts`
Expected: FAIL.

- [ ] **Step 3: Implement staff-side distinctions across purchasing, production, label printing, and order center**

Keep all styling consistent with `miniapp/src/styles/staff-tokens.scss` (gold soft pill `#f6efe0` / `#7a5c28` for `试吃装` tags, forest green `#1e3a2f` for regular fresh food).

- [ ] **Step 4: Run MiniApp regression tests & mandatory WeChat Mini Program build check**

Run:
- `cd miniapp && npx vitest run src/pages/staff-tasting-pack.regression.spec.ts src/pages/staff-orders.regression.spec.ts src/pages/tasting-pack.regression.spec.ts src/pages/tasting-pack-conversion.regression.spec.ts`
- `cd miniapp && npm run build:mp-weixin`
Expected: All tests PASS, `npm run build:mp-weixin` exits 0 with output in `miniapp/dist/build/mp-weixin`.

- [ ] **Step 5: Commit Task 11**

```bash
bash scripts/session.sh commit miniapp/src/pages/staff-purchasing miniapp/src/pages/staff-production miniapp/src/pages/staff-order-center miniapp/src/pages/staff-tasting-pack.regression.spec.ts -m "feat(miniapp): distinguish tasting-pack purchasing, 40-bag production, labels, and orders"
```
