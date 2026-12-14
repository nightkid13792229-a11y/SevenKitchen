# Catalog Recipe AI Flow & Product-Line Panorama Redesign Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Redesign the `CATALOG` (generic recipe) AI workflow and product-line entry so nutritionists start from a dual-view Taxonomy Panorama (A Tile Board + C Cross Matrix), create routine recipes without a forced nutrition-plan gate via an AI 11-category differentiated ingredient starter proposal, merge constraints+ingredients into one approval for `HEALTH_NEED` recipes, and edit existing recipes directly with design-time-only oral targets and seamless `FOOD → SUPPLEMENT` closure.

**Architecture:** Preserve `ORDER` (custom recipe) flows untouched while splitting `CATALOG` session routing, tools, and skills along clean boundaries. Add an isolated nullable `workingTargets` column on `RecipeDesignAgentSession` so oral design-time targets never leak into published C-end reports or cross-stage inheritance. Unify Panorama View A & View C over a single server-side aggregation endpoint (`GET /api/v1/admin/recipe-taxonomy/panorama`) and fix unpublished draft taxonomy writes so newly created or in-place edited drafts take effect immediately.

**Tech Stack:** NestJS 11 + Prisma + PostgreSQL + Jest (`backend/`), Vue 3 + TypeScript + Element Plus + Vitest (`admin-web/`).

**Spec:** `docs/superpowers/specs/2026-12-09-catalog-recipe-ai-flow-redesign-design.md`

## Global Constraints

- Work strictly inside the isolated task worktree `/Users/zhaochen/Documents/SevenKitchen/.worktrees/20261209-catalog-ai-flow-redesign` (branch `task/20261209-catalog-ai-flow-redesign`); never modify or commit in main workspace `/Users/zhaochen/Documents/SevenKitchen`.
- Do not modify `ORDER` custom recipe flows, C-end miniapp report layout, or existing `recipe_taxonomy_kind` / `recipe_taxonomy_node` / `recipe_series_taxonomy` table schemas.
- All schema changes must go through Prisma migration (`prisma/schema.prisma` + SQL migration file) following `docs/DATABASE_NAMING_CONVENTIONS.md` (`camelCase` in Prisma, explicit `@map("snake_case")`).
- `FOOD` ingredients do NOT use `Ingredient.procurementEnabled` (always `false` for `FOOD`); eligibility requires active `FOOD` + `NutritionFood.status = VERIFIED`, prioritized by active `ProcurementSku` with `currentPricePerPurchaseUnit > 0`.
- Series names are hard-capped at 12 characters (`assertRecipeNameLength`).
- Every series counts once (never 5x across 5 life stages) in both Panorama coverage and 11-category ingredient frequency stats; Panorama coverage and `只看空白` count `PUBLIC` series only while displaying `设计中 N` badges for `DRAFT` series.
- Never run `npm run build` in `backend/` while a local dev server is running from the same worktree; run `npx tsc --noEmit` during iterative checks, and run full `npm run build` cleanly in the final verification task.

## Review Focus

1. **Compound adjustment on an existing `PUBLIC` recipe with 0g supplements (`《藜麦南瓜生蚝鸡腿牛肉》` replay):** "1、脂肪降到20%DM以内 2、把补剂调整好" must start in `DESIGN / FOOD`, save `fat <= 20% DM` to `workingTargets` without pausing, balance macros, auto-continue into `SUPPLEMENT` in the same run, and NEVER include `workingTargets` in `buildPublishedNutritionDetailedDataForDraft()` (pinned in Tasks 1, 4, 5).
2. **Niche category with zero priced `FOOD` ingredients:** `getCatalogIngredientStats()` must fall back to Tier-2 (`VERIFIED` nutrition profile without purchase price, `missingPurchasePrice: true`), and `propose_catalog_starter` must accept them with a warning instead of rejecting to empty (pinned in Tasks 3, 4).
3. **In-place taxonomy edit on an already-`PUBLIC` series before releasing:** `replaceSeriesLinks` must keep writing to `releaseDraft.taxonomy` (leaving live `recipe_series_taxonomy` untouched), Panorama must reflect live counts + `hasDraftTaxonomy`, while the Editor AI session reads `effectiveTaxonomy = releaseDraft.taxonomy ?? live` immediately (pinned in Task 2).
4. **Long taxonomy node names during Panorama one-click creation:** auto-generated temporary series name (e.g., combining `慢性肾病` + `火鸡` + `换季敏感期`) must always satisfy `<= 12` characters and never fail `assertRecipeNameLength` (pinned in Task 6).
5. **Cross-family `Adult → Puppy` transition on a Special Health-Need series AFTER manual ingredient copy:** even when the Puppy draft already has `items.length > 0` copied from Adult, if Adult has a confirmed formal `HEALTH_NEED` plan and the Puppy draft has no confirmed plan yet, `start()` must route to `PLAN` cross-family confirmation instead of blindly applying Adult clinical caps (pinned in Task 5).

---

### Task 1: Schema `workingTargets` Column & `DESIGN` vs `PUBLISH_REPORT` Target Override Isolation

**Files:**
- Modify: `backend/prisma/schema.prisma:5848-5893`
- Create: `backend/prisma/migrations/20261209022000_add_agent_session_working_targets/migration.sql`
- Modify: `backend/src/domain/recipe-designer/types.ts:29-78,112-144`
- Modify: `backend/src/domain/recipe-designer/recipe-assessment.ts:870-895`
- Modify: `backend/src/application/recipe-designer/agent/plan-target-overrides.ts:32-143`
- Modify: `backend/src/application/recipe-designer/recipe-designer.service.ts:7920-7925,7990-8000,8090-8225,8270-8305,8620-8630,10807-10820,11540-11555,11854-11870`
- Test: `backend/tests/recipe-designer/working-targets-isolation.spec.ts`

**Interfaces:**
- Consumes: `AgentPlanConstraint` from `backend/src/application/recipe-designer/agent/propose-plan.ts`; `FediafAssessmentTarget` / `AssessmentTargetOverride` from `backend/src/domain/recipe-designer/types.ts`.
- Produces:
  - Prisma field `RecipeDesignAgentSession.workingTargets: Json? @map("working_targets")` storing `AgentWorkingTargetConstraint[]` (same shape as `AgentPlanConstraint` with `source = '营养师本次调整指定'`).
  - `AssessmentOverrideSource = 'PLAN' | 'WORKING_TARGET'` on `FediafAssessmentTarget`, `AssessmentTargetOverride`, `AssessmentEntry`.
  - `buildWorkingTargetOverrides(workingTargets: AgentPlanConstraint[], targets: FediafAssessmentTarget[]): PlanTargetResolution` (tags each override `overrideSource: 'WORKING_TARGET'`).
  - `RecipeDesignerService.resolveEffectiveTargetsForDraft(draftId, baseTargets, options?: { mode?: 'DESIGN' | 'PUBLISH_REPORT' }): Promise<FediafAssessmentTarget[]>`.

- [ ] **Step 1: Write the failing test**

Create `backend/tests/recipe-designer/working-targets-isolation.spec.ts` testing:
1. `resolveEffectiveTargetsForDraft(draftId, baseTargets, { mode: 'DESIGN' })` applies `session.workingTargets` (`fat <= 20% DM`) with `overriddenByPlan: true` and `overrideSource: 'WORKING_TARGET'`.
2. `resolveEffectiveTargetsForDraft(draftId, baseTargets, { mode: 'PUBLISH_REPORT' })` ignores `session.workingTargets` and returns pure FEDIAF targets (even when `session.phase === 'DESIGN'`), while still applying confirmed formal `session.plan.constraints` with `overrideSource: 'PLAN'`.
3. `buildPublishedNutritionDetailedDataForDraft(draft)` evaluates with `{ mode: 'PUBLISH_REPORT' }` so `workingTargets` NEVER appear in `clinicalAdjustments` (even if an assessment with `WORKING_TARGET` overrides is passed in or recomputed).
4. When both a confirmed formal `plan` constraint and a `workingTargets` constraint target the same `nutrientKey`, the formal `plan` constraint wins and is never overwritten by `workingTargets`.

- [ ] **Step 2: Run test to verify it fails**

Run: `cd backend && npx jest tests/recipe-designer/working-targets-isolation.spec.ts`
Expected: FAIL (`resolveEffectiveTargetsForDraft` ignores `options.mode` and does not read `workingTargets`).

- [ ] **Step 3: Add Prisma field + migration and implement target isolation**

1. Add `workingTargets Json? @map("working_targets")` to `RecipeDesignAgentSession` in `backend/prisma/schema.prisma`, create `backend/prisma/migrations/20261209022000_add_agent_session_working_targets/migration.sql` with `ALTER TABLE "recipe_design_agent_session" ADD COLUMN "working_targets" JSONB;`, and run `cd backend && npx prisma validate && npx prisma generate`.
2. Add `export type AssessmentOverrideSource = 'PLAN' | 'WORKING_TARGET';` and optional `overrideSource?: AssessmentOverrideSource` on `FediafAssessmentTarget`, `AssessmentTargetOverride`, and `AssessmentEntry` in `backend/src/domain/recipe-designer/types.ts`; propagate `overrideSource` through `applyAssessmentTargetOverrides` (`recipe-designer.service.ts`) and `assessRecipeDraft` (`recipe-assessment.ts`).
3. Add `buildWorkingTargetOverrides(constraints, targets)` in `plan-target-overrides.ts` reusing the conversion logic of `buildPlanTargetOverrides` and setting `overrideSource: 'WORKING_TARGET'`.
4. Update `resolveEffectiveTargetsForDraft(draftId, baseTargets, options?: { mode?: 'DESIGN' | 'PUBLISH_REPORT' })`:
   - Default `mode = 'DESIGN'` for editor/agent calls; explicitly pass `{ mode: 'PUBLISH_REPORT' }` in `assessLoadedDraft` when invoked for publishing (`buildPublishedNutritionDetailedDataForDraft` must always assess using `{ mode: 'PUBLISH_REPORT' }` whenever `assessment` contains any `overrideSource === 'WORKING_TARGET'` or is omitted).
   - In `'DESIGN'` mode, merge formal `plan` overrides (`overrideSource: 'PLAN'`) first, then non-conflicting `workingTargets` overrides (`overrideSource: 'WORKING_TARGET'`, skipping any `nutrientKey` already covered by formal `plan`).
   - In `buildPublishedNutritionDetailedData` (around line 11544), only emit `overriddenByPlan` / `clinicalAdjustments` entries when `entry.overriddenByPlan && entry.overrideSource !== 'WORKING_TARGET'`.

- [ ] **Step 4: Run tests to verify they pass**

Run: `cd backend && npx jest tests/recipe-designer/working-targets-isolation.spec.ts tests/recipe-designer/catalog-agent-overhaul.spec.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
bash scripts/session.sh commit -m "feat(recipe-designer): isolate design-time workingTargets from published C-end reports"
```

---

### Task 2: Draft Taxonomy Direct-Write, `createSeries` Initial Taxonomy, Effective Taxonomy Read & Panorama API

**Files:**
- Modify: `backend/src/application/recipe-taxonomy/recipe-taxonomy.service.ts:167-315` (plus add `getPanorama()`)
- Modify: `backend/src/interfaces/controllers/admin-recipe-taxonomy.controller.ts:44-90`
- Modify: `backend/src/interfaces/dto/recipe-designer/recipe-designer.dto.ts:151-167`
- Modify: `backend/src/application/recipe-designer/recipe-designer.service.ts:2693-2860`
- Modify: `backend/src/application/recipe-designer/agent/catalog-port.ts:304-425`
- Test: `backend/tests/application/recipe-taxonomy/recipe-taxonomy-panorama.spec.ts`
- Test: `backend/tests/controllers/admin-recipe-taxonomy.controller.spec.ts`

**Interfaces:**
- Consumes: `validateTaxonomyNodeSelection` from `backend/src/application/recipe-taxonomy/taxonomy-node-validation.ts`; exported helper `loadSeriesIngredientSummaries(prisma, seriesIds)` extracted from `RecipeCatalogPort` (keeps `RecipeTaxonomyService` constructor `(prisma: PrismaService)` unchanged so existing unit tests stay intact).
- Produces:
  - `GET /api/v1/admin/recipe-taxonomy/panorama` → `CatalogTaxonomyPanoramaResult`:
    ```ts
    export interface CatalogTaxonomyPanoramaResult {
      kinds: Array<{
        id: string;
        code: string;
        name: string;
        sort: number;
        totalLeafCount: number;
        coveredLeafCount: number; // PUBLIC only
        nodes: Array<{
          id: string;
          parentId: string | null;
          name: string;
          definition: string;
          sort: number;
          isLeaf: boolean;
          publishedCount: number;
          draftCount: number;
        }>;
      }>;
      summary: {
        publishedSeriesTotal: number;
        draftSeriesTotal: number;
        unclassifiedPublishedCount: number;
        unclassifiedDraftCount: number;
      };
      series: Array<{
        seriesId: string;
        name: string;
        businessStatus: 'PUBLIC' | 'DRAFT';
        nodeIdsByKind: Record<string, string>; // kindCode -> nodeId (live recipe_series_taxonomy)
        mainProteins: string[];
        mainCarbs: string[];
        hasDraftTaxonomy: boolean;
      }>;
    }
    ```
  - `CreateRecipeSeriesDto.taxonomyNodeIds?: string[]` (optional array of UUIDs).
  - `RecipeCatalogPort.getSeriesShelfContext(seriesId, options?: { useEffectiveTaxonomy?: boolean })` returning `hasHealthNeed: boolean` and effective `links` (`releaseDraft.taxonomy ?? live`) when `useEffectiveTaxonomy: true`.

- [ ] **Step 1: Write the failing tests**

Create `backend/tests/application/recipe-taxonomy/recipe-taxonomy-panorama.spec.ts` covering:
1. `replaceSeriesLinks` on a `CATALOG` series with `businessStatus: 'DRAFT'` writes directly to `recipe_series_taxonomy` (and clears any stale `releaseDraft.taxonomy`), whereas `businessStatus: 'PUBLIC'` writes only to `releaseDraft.taxonomy` without mutating `recipe_series_taxonomy` (Review Focus #3).
2. `getPanorama()` counts each `CATALOG` series once regardless of how many life-stage drafts it has; `coveredLeafCount` counts ONLY `PUBLIC` series (`DRAFT`-only leaf has `publishedCount: 0`, `draftCount: 1`, does NOT increment `coveredLeafCount`); `series[]` includes `nodeIdsByKind` and `hasDraftTaxonomy`.
3. `createSeries` with `taxonomyNodeIds: [codNodeId, dailyScenarioId]` validates nodes, auto-appends the active `PROCESS` node `蒸煮鲜食` if no `PROCESS` node is supplied, and writes `recipe_series_taxonomy` in the same creation flow.
4. `RecipeCatalogPort.getSeriesShelfContext(seriesId, { useEffectiveTaxonomy: true })` reads `releaseDraft.taxonomy` for a `PUBLIC` series with pending taxonomy edits and sets `hasHealthNeed: true` when a `HEALTH_NEED` node is present (Review Focus #3).

- [ ] **Step 2: Run tests to verify they fail**

Run: `cd backend && npx jest tests/application/recipe-taxonomy/recipe-taxonomy-panorama.spec.ts`
Expected: FAIL (`getPanorama` does not exist; `DRAFT` `replaceSeriesLinks` still writes to `releaseDraft`).

- [ ] **Step 3: Implement draft direct-write, `getPanorama`, `createSeries` taxonomy support, and effective shelf context**

1. In `recipe-taxonomy.service.ts`:
   - Add `businessStatus: true` to `select` in `replaceSeriesLinks` and `batchClassify`. When `series.designMode === 'ORDER'` OR `series.businessStatus !== 'PUBLIC'`, call `this.writeLiveLinks(...)` and strip `taxonomy` from `releaseDraft` if present so `hasDraftTaxonomy` stays `false`. Keep `releaseDraft` staging strictly for `CATALOG` + `businessStatus === 'PUBLIC'`.
   - Implement `getPanorama(): Promise<CatalogTaxonomyPanoramaResult>` aggregating all `ACTIVE` kinds/nodes and all `ACTIVE` non-deleted `CATALOG` series (`businessStatus IN ('PUBLIC', 'DRAFT')`), computing per-node `publishedCount` / `draftCount`, `PUBLIC`-only `coveredLeafCount`, `unclassifiedPublishedCount` / `unclassifiedDraftCount`, and lightweight series rows with `nodeIdsByKind` + representative `mainProteins`/`mainCarbs` (reusing `RecipeCatalogPort.loadSeriesIngredientSummaries`).
2. Add `@Get('panorama')` on `AdminRecipeTaxonomyController`.
3. In `CreateRecipeSeriesDto`, add `@IsOptional() @IsArray() @IsString({ each: true }) taxonomyNodeIds?: string[];`. In `RecipeDesignerService.createSeries`, when `dto.taxonomyNodeIds?.length`: validate via `validateTaxonomyNodeSelection`; if none belongs to kind `PROCESS`, look up active node named `'蒸煮鲜食'` under kind `PROCESS` and append it if found; write `recipeSeriesTaxonomy.createMany` for the new `seriesId`.
4. In `RecipeCatalogPort.getSeriesShelfContext`, add optional `{ useEffectiveTaxonomy?: boolean }` option that resolves `releaseDraft.taxonomy` over live links for `ownLinks` when `true`, and return `hasHealthNeed: links.some((l) => l.kindCode === 'HEALTH_NEED')`.

- [ ] **Step 4: Run tests to verify they pass**

Run: `cd backend && npx jest tests/application/recipe-taxonomy/ tests/controllers/admin-recipe-taxonomy.controller.spec.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
bash scripts/session.sh commit -m "feat(recipe-taxonomy): add panorama API, direct-write draft links, and createSeries taxonomy support"
```

---

### Task 3: Full-Catalog 11-Category Ingredient Usage Stats & Two-Tier Low-Frequency Candidate Pool (`read_catalog_ingredient_stats`)

**Files:**
- Modify: `backend/src/application/recipe-designer/agent/catalog-port.ts`
- Modify: `backend/src/application/recipe-designer/agent/tools.ts:135-185`
- Modify: `backend/src/application/recipe-designer/agent/phase-policy.ts:17-40,95-140`
- Modify: `backend/src/application/recipe-designer/agent/recipe-agent.service.ts` (tool dispatch for `read_catalog_ingredient_stats`)
- Test: `backend/tests/recipe-designer/catalog-ingredient-stats.spec.ts`

**Interfaces:**
- Consumes: `ORDER_DIVERSITY_11_CATEGORIES`, `OrderDiversityCategory`, `classifyFoodCategory`, `classifyOrderDiversityCategory` from `backend/src/domain/recipe-designer/food-category-map.ts`.
- Produces:
  - `CatalogIngredientStatsResult` & `RecipeCatalogPort.getCatalogIngredientStats(input?: { seriesId?: string; includeDraftDays?: number }): Promise<CatalogIngredientStatsResult>`:
    ```ts
    export interface CatalogIngredientStatsResult {
      publishedSeriesCount: number;
      recentDraftSeriesCount: number;
      overusedAlerts: Array<{
        ingredientId: string;
        name: string;
        category11: OrderDiversityCategory | '其他';
        usedCount: number;
        draftUsedCount: number;
        ratioPercent: number;
      }>;
      byCategory: Array<{
        category11: OrderDiversityCategory;
        usedRanking: Array<{ ingredientId: string; name: string; usedCount: number; draftUsedCount: number }>;
        underusedCandidates: Array<{
          ingredientId: string;
          nutritionFoodId: string;
          name: string;
          usedCount: number;
          draftUsedCount: number;
          missingPurchasePrice: boolean;
          defaultPrepState: string | null;
        }>;
      }>;
      peerSeriesInSameNodes: SeriesShelfContext['peersByNode'];
    }
    ```
  - Agent tool `read_catalog_ingredient_stats` in `CATALOG_ONLY_TOOLS` (never exposed to `ORDER`).

- [ ] **Step 1: Write the failing test**

Create `backend/tests/recipe-designer/catalog-ingredient-stats.spec.ts` asserting:
1. A `PUBLIC` catalog series with 5 life-stage recipes all using `胡萝卜` increments `胡萝卜.usedCount` by **1** (not 5); `SUPPLEMENT` items and `水` are excluded.
2. Recent `DRAFT` series (updated within 30 days) increment `draftUsedCount` without inflating `usedCount` (`publishedSeriesCount`).
3. Two-tier candidate ordering: `underusedCandidates` ranks Tier-1 (`VERIFIED` nutrition profile + active `ProcurementSku` with `currentPricePerPurchaseUnit > 0`, `missingPurchasePrice: false`) ahead of Tier-2 (`VERIFIED` profile without price, `missingPurchasePrice: true`), and NEVER filters `FOOD` by `procurementEnabled = true`.
4. When a category (e.g., `菌藻`) has 0 priced candidates, Tier-2 unpriced `VERIFIED` candidates are returned with `missingPurchasePrice: true` (Review Focus #2).
5. `toolsForPhase('DESIGN', 'ORDER', 'FOOD')` and `toolsForPhase('PLAN', 'ORDER')` do NOT include `read_catalog_ingredient_stats`.

- [ ] **Step 2: Run test to verify it fails**

Run: `cd backend && npx jest tests/recipe-designer/catalog-ingredient-stats.spec.ts`
Expected: FAIL (`getCatalogIngredientStats` not defined).

- [ ] **Step 3: Implement `getCatalogIngredientStats` and wire `read_catalog_ingredient_stats` tool**

1. In `catalog-port.ts`, implement `getCatalogIngredientStats({ seriesId, includeDraftDays = 30 })`:
   - Load active non-deleted `CATALOG` series (`PUBLIC` + recent `DRAFT` within `includeDraftDays`), load 1 representative recipe/draft per series using `STAGE_SUMMARY_PRIORITY`, exclude `SUPPLEMENT` and `水`, classify each ingredient via `classifyFoodCategory` + `classifyOrderDiversityCategory`, deduplicate `(seriesId, ingredientId)` so each series contributes at most 1 count per ingredient.
   - Load all active `Ingredient` (`type: 'FOOD'`, `status: 'ACTIVE'`) with linked `VERIFIED` `NutritionFood` profiles and active `ProcurementSku` pricing (`currentPricePerPurchaseUnit > 0` on ingredient or active SKU price > 0).
   - For each of `ORDER_DIVERSITY_11_CATEGORIES`, emit top-8 `usedRanking` and top-12 `underusedCandidates` (`usedCount <= 2`, sorted by `missingPurchasePrice asc`, then `usedCount asc`, then `draftUsedCount asc`).
   - Emit top-15 `overusedAlerts` sorted by `usedCount desc`.
   - If `seriesId` is provided, include `peerSeriesInSameNodes` via `getSeriesShelfContext(seriesId, { useEffectiveTaxonomy: true })`.
2. Add `read_catalog_ingredient_stats` tool definition in `tools.ts`, add it to `CATALOG_ONLY_TOOLS` and `DESIGN_FOOD_STAGE_TOOLS` in `phase-policy.ts`, and dispatch it in `recipe-agent.service.ts` passing `draft.series?.id`.

- [ ] **Step 4: Run tests to verify they pass**

Run: `cd backend && npx jest tests/recipe-designer/catalog-ingredient-stats.spec.ts tests/recipe-designer/phase-policy.spec.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
bash scripts/session.sh commit -m "feat(recipe-agent): add full-catalog 11-category ingredient frequency stats and two-tier candidate pool"
```

---

### Task 4: Life-Stage Family Helper, `propose_catalog_starter`, `record_working_targets`, and `confirmCatalogStarter`

**Files:**
- Modify: `backend/src/domain/recipe-designer/series-stage-template.ts`
- Create: `backend/src/application/recipe-designer/agent/catalog-starter.ts`
- Modify: `backend/src/application/recipe-designer/agent/propose-plan.ts:95-115`
- Modify: `backend/src/application/recipe-designer/agent/tools.ts`
- Modify: `backend/src/application/recipe-designer/agent/recipe-agent.service.ts`
- Modify: `backend/src/interfaces/controllers/recipe-agent.controller.ts`
- Test: `backend/tests/recipe-designer/catalog-starter-tools.spec.ts`

**Interfaces:**
- Consumes: `validatePlanInput` / `AgentNutritionPlan` / `AgentPlanConstraint` from `propose-plan.ts`; `ORDER_DIVERSITY_11_CATEGORIES` from `food-category-map.ts`; `DraftPort.findFood` / `matchFoodName` from `draft-port.ts`.
- Produces:
  - In `series-stage-template.ts`:
    - `export type CatalogLifeStageFamily = 'ADULT_FAMILY' | 'GROWTH_REPRO_FAMILY';`
    - `export function getLifeStageFamily(stage: string | null | undefined): CatalogLifeStageFamily | null` (`HIGH_ACTIVITY_ADULT` / `LOW_ACTIVITY_ADULT_OR_SENIOR` → `'ADULT_FAMILY'`; `PUPPY_14_WEEKS_PLUS` / `PUPPY_UNDER_14_WEEKS` / `REPRODUCTION` → `'GROWTH_REPRO_FAMILY'`).
    - `export function isSameLifeStageFamily(a: string | null | undefined, b: string | null | undefined): boolean`.
  - In `catalog-starter.ts`:
    - `CatalogStarterProposal` (stored in `session.selection` alongside `session.plan` when `SPECIAL`), `PROPOSE_CATALOG_STARTER_TOOL`, `RECORD_WORKING_TARGETS_TOOL`, `normalizeCatalogStarterInput(...)`, `normalizeWorkingTargetsInput(...)`.
  - In `recipe-agent.controller.ts` & `recipe-agent.service.ts`:
    - `POST /api/v1/recipe-designer/drafts/:draftId/agent/catalog-starter/decision` → `confirmCatalogStarter(draftId, actor, decision: 'APPROVE' | 'CONTINUE', itemNames?: string[])`.

- [ ] **Step 1: Write the failing test**

Create `backend/tests/recipe-designer/catalog-starter-tools.spec.ts` testing:
1. `isSameLifeStageFamily`: `HIGH_ACTIVITY_ADULT` ↔ `LOW_ACTIVITY_ADULT_OR_SENIOR` = `true`; `PUPPY_14_WEEKS_PLUS` ↔ `REPRODUCTION` = `true`; `HIGH_ACTIVITY_ADULT` ↔ `PUPPY_14_WEEKS_PLUS` = `false`.
2. `propose_catalog_starter` in `ROUTINE` mode:
   - Rejects if `constraints` is non-empty (prevents faking FEDIAF defaults as special constraints).
   - Validates every ingredient against real `FOOD` rows with `VERIFIED` profiles; rejects unknown/unverified foods; **accepts** `VERIFIED` foods with missing purchase price and sets `missingPurchasePrice: true` (Review Focus #2).
3. `propose_catalog_starter` in `SPECIAL` mode:
   - Requires non-empty `plan` (`summary` + `constraints` or `nonNutrient`, enforcing existing anti-NRC/AAFCO guard) AND verified `FOOD` items; stores both `session.plan` (unconfirmed) and `session.selection` (with `catalogMode: 'SPECIAL'`).
4. `confirmCatalogStarter(draftId, actor, 'APPROVE')`:
   - For `ROUTINE`: sets `selectionConfirmedAt`, leaves `planConfirmedAt: null`, sets `phase: 'DESIGN'`, `designStage: 'FOOD'`, and queues AI to write those exact approved ingredients & balance macros.
   - For `SPECIAL`: atomically sets both `planConfirmedAt` and `selectionConfirmedAt`, sets `phase: 'DESIGN'`, `designStage: 'FOOD'`, and queues AI.
5. `record_working_targets`:
   - Saves `fat <= 20% DM` to `session.workingTargets` without changing `phase`, `plan`, or pausing the run (Review Focus #1).
   - Rejects with a clear error pointing to `revise_plan` if the draft already has a confirmed formal `plan` with a hard constraint on the same `nutrientKey` that conflicts with the requested working target.

- [ ] **Step 2: Run test to verify it fails**

Run: `cd backend && npx jest tests/recipe-designer/catalog-starter-tools.spec.ts`
Expected: FAIL (modules/functions not defined).

- [ ] **Step 3: Implement `series-stage-template` family helper, `catalog-starter.ts`, tool handlers, and `confirmCatalogStarter`**

1. Add `getLifeStageFamily` and `isSameLifeStageFamily` to `backend/src/domain/recipe-designer/series-stage-template.ts`.
2. Create `backend/src/application/recipe-designer/agent/catalog-starter.ts` defining `PROPOSE_CATALOG_STARTER_TOOL`, `RECORD_WORKING_TARGETS_TOOL`, `CatalogStarterProposal`, and strict validators (rejecting empty items, rejecting `constraints` in `ROUTINE` mode, rejecting unknown or unverified `FOOD` items, preserving `missingPurchasePrice` on valid Tier-2 `FOOD` items, and rejecting `record_working_targets` conflicts against confirmed formal `plan` hard constraints).
3. Register both tools in `tools.ts` and implement their execution handlers in `recipe-agent.service.ts`:
   - `propose_catalog_starter`: verifies each item against DB (`Ingredient` active `FOOD` + `VERIFIED` `NutritionFood` + price check), persists `selection` (and `plan` if `SPECIAL`), sets `status: 'WAITING_USER'`, pauses run with concise summary message.
   - `record_working_targets`: merges/updates `session.workingTargets` in DB, invalidates draft report cache if needed (not published report), returns `{ ok: true, workingTargets }` without pausing.
4. Implement `confirmCatalogStarter` in `recipe-agent.service.ts` and expose `POST drafts/:draftId/agent/catalog-starter/decision` in `recipe-agent.controller.ts`.
5. Include `workingTargets` in `getSession()` response payload so the frontend drawer & right-hand panel can display them distinctly.

- [ ] **Step 4: Run tests to verify they pass**

Run: `cd backend && npx jest tests/recipe-designer/catalog-starter-tools.spec.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
bash scripts/session.sh commit -m "feat(recipe-agent): add catalog starter proposal, workingTargets tool, and unified starter confirmation"
```

---

### Task 5: `CATALOG` 5-Scenario Session Routing, Cross-Family Safety Gate, `FOOD → SUPPLEMENT` Loop & Skills Isolation

**Files:**
- Create: `backend/src/application/recipe-designer/agent/catalog-routing.ts`
- Create: `backend/skills/recipe-catalog-starter/SKILL.md`
- Modify: `backend/src/application/recipe-designer/agent/phase-policy.ts`
- Modify: `backend/src/application/recipe-designer/agent/skill-loader.ts`
- Modify: `backend/src/application/recipe-designer/agent/session-state.ts`
- Modify: `backend/src/application/recipe-designer/agent/prompt.ts`
- Modify: `backend/src/application/recipe-designer/agent/recipe-agent.service.ts:210-390,985-1105,1840-1980,2505-2560,2955-3030`
- Modify: `backend/skills/recipe-plan/SKILL.md`
- Modify: `backend/skills/recipe-food-stage/SKILL.md`
- Modify: `backend/skills/recipe-supplement-stage/SKILL.md`
- Test: `backend/tests/recipe-designer/catalog-routing-and-flow.spec.ts`

**Interfaces:**
- Consumes: `getLifeStageFamily`, `isSameLifeStageFamily`, `getTemplateStagePriorityList` from `series-stage-template.ts`; `RecipeCatalogPort.getSeriesShelfContext`; `PROPOSE_CATALOG_STARTER_TOOL`, `RECORD_WORKING_TARGETS_TOOL` from `catalog-starter.ts`.
- Produces:
  - Pure router `resolveCatalogInitialSessionState(input): { phase: AgentPhase; designStage: AgentDesignStage; inheritedPlan?: { plan: AgentNutritionPlan; sourceDraftId: string; sourceStageLabel: string } | null; crossFamilyPlanSource?: { draftId: string; stageLabel: string; plan: AgentNutritionPlan } | null; reason: string }`.
  - Updated `toolsForPhase(phase, flow, designStage)` & `loadSkillsForPhase(phase, flow, designStage)` with `CATALOG`-specific `SELECT` (starter proposal) and `DESIGN / FOOD` whitelists.

- [ ] **Step 1: Write the failing tests**

Create `backend/tests/recipe-designer/catalog-routing-and-flow.spec.ts` covering ALL 5 scenarios + Review Focus #1 & #5:
1. **Scenario 1 (blank series)**: `itemsCount: 0`, no sibling items → `phase = 'SELECT'` (starter proposal); `toolsForPhase('SELECT', 'CATALOG')` includes `read_catalog_ingredient_stats`, `propose_catalog_starter`, `find_food`, `kb_find`/`kb_read` and does NOT include `edit_recipe` or `propose_plan`; `loadSkillsForPhase('SELECT', 'CATALOG')` loads `recipe-catalog-starter`.
2. **Scenario 2 (existing recipe direct adjustment — Review Focus #1)**: `itemsCount: 16` (`《藜麦南瓜生蚝鸡腿牛肉》`), no confirmed special plan → `phase = 'DESIGN'`, `designStage = 'FOOD'`; `toolsForPhase('DESIGN', 'CATALOG', 'FOOD')` exposes `edit_recipe`, `preview_macros`, `finish_food_stage`, `record_working_targets`, `read_catalog_ingredient_stats`.
3. **Scenario 3 (same-family sibling)**: `LOW_ACTIVITY_ADULT_OR_SENIOR` blank draft while `HIGH_ACTIVITY_ADULT` has items + confirmed special plan → `phase = 'DESIGN'`, `designStage = 'FOOD'`, `inheritedPlan` auto-populated (`planConfirmedAt` set silently).
4. **Scenario 4 (cross-family sibling, routine)**: `PUPPY_14_WEEKS_PLUS` blank draft while `HIGH_ACTIVITY_ADULT` has items and NO confirmed special plan → `phase = 'DESIGN'`, `designStage = 'FOOD'`, `inheritedPlan: null`.
5. **Scenario 5 (cross-family sibling, special health-need — Review Focus #5)**: `PUPPY_14_WEEKS_PLUS` draft (BOTH when `itemsCount: 0` AND when `itemsCount: 16` after manual copy!) while `HIGH_ACTIVITY_ADULT` has a confirmed formal special plan and Puppy has no confirmed plan yet → `phase = 'PLAN'`, `inheritedPlan: null`, `crossFamilyPlanSource` populated so AI must re-confirm Puppy-safe constraints before editing!
6. **Single-run `FOOD → SUPPLEMENT` closure**: in `CATALOG` mode, when `finish_food_stage` succeeds inside `run()`, tools switch to `DESIGN / SUPPLEMENT` and the loop continues within the same run until `assess` + `finish`.
7. **`ORDER` regression guard**: `ORDER` blank draft still starts at `phase = 'PLAN'` and never loads `recipe-catalog-starter`, `propose_catalog_starter`, `record_working_targets`, or `read_catalog_ingredient_stats`.

- [ ] **Step 2: Run tests to verify they fail**

Run: `cd backend && npx jest tests/recipe-designer/catalog-routing-and-flow.spec.ts`
Expected: FAIL (`catalog-routing.ts` does not exist; `CATALOG` starts in `PLAN`).

- [ ] **Step 3: Implement routing, phase policy, session state injection, and skills**

1. Create `backend/src/application/recipe-designer/agent/catalog-routing.ts` implementing `resolveCatalogInitialSessionState` with explicit precedence:
   - Check Scenario 5 FIRST (sibling in DIFFERENT life-stage family has a confirmed formal `plan`, current draft has no confirmed `plan`, and no same-family sibling already has a confirmed `plan` → return `phase: 'PLAN'`, `crossFamilyPlanSource`).
   - Next check Scenario 3 (same-family sibling has items/confirmed formal `plan` → return `phase: 'DESIGN'`, `designStage: 'FOOD'`, silently attach same-family confirmed formal `plan` if present).
   - Next check Scenario 2 (`currentDraftItemsCount > 0` → return `phase: 'DESIGN'`, `designStage: 'FOOD'`).
   - Next check Scenario 4 (any sibling stage has items, routine mode → return `phase: 'DESIGN'`, `designStage: 'FOOD'`).
   - Fallback Scenario 1 (blank series → return `phase: 'SELECT'`, `designStage: 'FOOD'`).
2. Wire `resolveCatalogInitialSessionState` into `RecipeAgentService.start()` when `flow === 'CATALOG'` and `!existing` (and also check in `getSession()` to expose `catalogMode: 'ROUTINE' | 'SPECIAL'`, `effectiveTaxonomyLinks`, `workingTargets`, and `crossFamilyPlanNotice` for the frontend).
3. Update `findInheritableSeriesStagePlan()` so it strictly checks `isSameLifeStageFamily` before offering one-click direct auto-inheritance (for cross-family, flag `requiresReconfirmation: true` instead of silent auto-confirm).
4. Update `phase-policy.ts`:
   - Add `CATALOG_STARTER_TOOLS` (for `phase === 'SELECT' && flow === 'CATALOG'`): `read_design_context`, `read_draft`, `read_taxonomy`, `read_series_stages`, `read_catalog_ingredient_stats`, `find_food`, `match_food_name`, `read_nutrition_profile`, `kb_catalog`, `kb_find`, `kb_read`, `propose_catalog_starter`, `ask`.
   - Add `read_catalog_ingredient_stats` and `record_working_targets` to `CATALOG_ONLY_TOOLS` + `DESIGN_FOOD_STAGE_TOOLS` (so `ORDER` never sees them).
   - Update `phaseSystemLine` for `CATALOG` + `SELECT`, `CATALOG` + `PLAN` (cross-family reconfirmation), and `CATALOG` + `DESIGN / FOOD` (explicitly noting: for existing recipes with oral targets, use `record_working_targets` and edit directly; for pure-supplement adjustment when macros already pass, call `finish_food_stage` directly).
5. Update `skill-loader.ts` so `loadSkillsForPhase('SELECT', 'CATALOG')` returns `recipe-catalog-starter`, while `ORDER` keeps existing mapping unchanged.
6. Update `session-state.ts` (`buildSessionStateMessages`) to inject `workingTargets` as `当前设计期内部微调目标（仅用于本次配比，不写入 C 端报告）` when present, plus `catalogMode` context.
7. Write `backend/skills/recipe-catalog-starter/SKILL.md` documenting routine vs special branching, 11-category differentiation via `read_catalog_ingredient_stats`, main-protein anchoring, Tier-1 priced priority / Tier-2 allowed with warning, strict ban on faking FEDIAF defaults as constraints, and single-card proposal via `propose_catalog_starter`.
8. Update `recipe-plan/SKILL.md`, `recipe-food-stage/SKILL.md`, `recipe-supplement-stage/SKILL.md`, and `prompt.ts` (remove obsolete「继续核对选材」wording, document `record_working_targets` and single-run `FOOD → SUPPLEMENT` closure for `CATALOG`).

- [ ] **Step 4: Run backend test suite**

Run: `cd backend && npx jest tests/recipe-designer/`
Expected: PASS across new and existing `recipe-designer` specs (including `catalog-agent-overhaul.spec.ts`, `phase-policy.spec.ts`, `prompt.flow.spec.ts`, `skill-loader.spec.ts`).

- [ ] **Step 5: Commit**

```bash
bash scripts/session.sh commit -m "feat(recipe-agent): implement 5-scenario catalog routing, cross-family gate, and starter skill"
```

---

### Task 6: Frontend Panorama Dual View (`A` Tile Board + `C` Cross Matrix + Node/Cell Drawer + Create-with-Taxonomy)

**Files:**
- Modify: `admin-web/src/types/recipeDesigner.ts`
- Modify: `admin-web/src/api/recipeTaxonomy.ts`
- Modify: `admin-web/src/api/recipeDesigner.ts`
- Create: `admin-web/src/utils/recipeDesigner/panoramaMatrix.ts`
- Create: `admin-web/src/views/RecipeDesigner/components/CatalogPanoramaView.vue`
- Modify: `admin-web/src/views/RecipeDesigner/index.vue`
- Test: `admin-web/src/views/RecipeDesigner/catalogPanorama.spec.ts`

**Interfaces:**
- Consumes: `GET /admin/recipe-taxonomy/panorama`, `POST /recipe-designer/series` (with `taxonomyNodeIds`).
- Produces:
  - Pure utilities in `panoramaMatrix.ts`:
    - `toggleSelectionByKind(selectedByKind, kindCode, nodeId)` (same-kind replace, cross-kind combine, click selected to deselect).
    - `buildCrossMatrix(panorama, options: { rowKindCode: 'SCENARIO' | 'HEALTH_NEED' | 'SEASON'; healthParentId?: string; proteinParentId?: string; includeDailyRow?: boolean })` returning rows, columns, and per-cell `{ publishedCount, draftCount, publishedSeries, draftSeries }`.
    - `buildInitialCatalogTempName(selectedLabels: string[]): string` guaranteed `<= 12` chars (`Array.from(name).length <= 12`).
  - `CatalogPanoramaView.vue` with 3 sub-tabs: `全景砖块 (A)` (default) | `交叉矩阵 (C)` | `树形维护与批量归类` (embeds `TaxonomyView.vue`), emitting `sub-view-change` so `index.vue` hides the top status filter bar on A/C and restores it on View 3.

- [ ] **Step 1: Write the failing Vitest tests**

Create `admin-web/src/views/RecipeDesigner/catalogPanorama.spec.ts` covering:
1. `buildCrossMatrix`: cell counts `publishedCount` strictly from `PUBLIC` series and `draftCount` from `DRAFT` series; `DRAFT`-only cell keeps `publishedCount === 0` (`isBlank === true`) with `draftCount > 0` (口径 3A); same series with 5 stages appears once.
2. `toggleSelectionByKind`: selecting `火鸡` then `鸭` under `MAIN_PROTEIN` replaces `火鸡` with `鸭`; selecting `超重` under `HEALTH_NEED` preserves `MAIN_PROTEIN` selection and sets `triggersSpecialPlan = true`.
3. `buildInitialCatalogTempName`: long inputs like `['慢性肾病', '火鸡', '换季敏感期']` produce a clean readable string with `<= 12` characters (Review Focus #4).
4. Component regression check on `CatalogPanoramaView.vue` & `index.vue`: default view is `BOARD`, status filter hidden on `BOARD` / `MATRIX`, shown on `TREE`; clicking「按这个定位新建通用食谱」calls `createSeries` with `taxonomyNodeIds` and navigates with `?autoOpenAgent=1`.

- [ ] **Step 2: Run Vitest to verify it fails**

Run: `cd admin-web && npx vitest run src/views/RecipeDesigner/catalogPanorama.spec.ts`
Expected: FAIL (`panoramaMatrix.ts` and `CatalogPanoramaView.vue` do not exist).

- [ ] **Step 3: Implement API types, `panoramaMatrix.ts`, `CatalogPanoramaView.vue`, and wire into `index.vue`**

1. Add `CatalogTaxonomyPanoramaResult` / `CatalogStarterProposal` / `AgentWorkingTargetConstraint` types to `admin-web/src/types/recipeDesigner.ts`, `getPanorama()` to `admin-web/src/api/recipeTaxonomy.ts`, and `taxonomyNodeIds?: string[]` on `createSeries` plus `confirmCatalogStarter` in `admin-web/src/api/recipeDesigner.ts`.
2. Implement `admin-web/src/utils/recipeDesigner/panoramaMatrix.ts`.
3. Implement `admin-web/src/views/RecipeDesigner/components/CatalogPanoramaView.vue`:
   - Top sub-view switcher (`全景砖块` / `交叉矩阵` / `树形维护与批量归类`) + global `PUBLIC`-only coverage pills (`主蛋白 x/y`, `健康需求 x/y`, `场景 x/y`, `季节 x/y`, `未归类 N`).
   - Shared「定位组合条」displaying selected dimension chips, amber `将启用特殊营养约束` badge when `HEALTH_NEED` selected, clear button, and primary CTA「✦ 按这个定位新建通用食谱」.
   - View A: grouped tile blocks by kind & level-1 group, `全部节点 / 只看空白（无已上架）` filter + keyword search, dashed orange blank tiles with `+ 新建` hover CTA and `设计中 N` badge when `draftCount > 0`.
   - View C: `场景 / 健康需求（按大类）/ 季节` rows (with `日常主食` pinned on default view) × `主蛋白` columns (`全部 / 畜类 / 禽类 / 鱼类` filter); zero-`PUBLIC` cells show `+` (plus `草 N` corner tag if `draftCount > 0`), click populates selection basket or quick-creates; non-empty/draft cells open right drawer splitting「已上架食谱」and「设计中草稿」with direct jump to Editor and「在此定位下新建差异化食谱」.
   - View 3: mounts existing `TaxonomyView.vue` unchanged.
4. Update `admin-web/src/views/RecipeDesigner/index.vue` to mount `CatalogPanoramaView` when `viewMode === 'TAXONOMY'` and conditionally hide the top status dropdown when on View A or View C.

- [ ] **Step 4: Run Vitest to verify it passes**

Run: `cd admin-web && npx vitest run src/views/RecipeDesigner/catalogPanorama.spec.ts src/views/RecipeDesigner/taxonomyView.regression.spec.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
bash scripts/session.sh commit -m "feat(admin-web): add product-line taxonomy panorama dual view (tile board + cross matrix) with create-with-taxonomy"
```

---

### Task 7: Frontend Editor Integration — In-Place Taxonomy Editing, Working Targets Badge & Catalog Starter Proposal Card

**Files:**
- Modify: `admin-web/src/views/RecipeDesigner/components/CatalogSeriesInsightPanel.vue`
- Modify: `admin-web/src/views/RecipeDesigner/components/AssessmentPanel.vue:45-125,420-585`
- Modify: `admin-web/src/views/RecipeDesigner/components/RecipeAgentDrawer.vue`
- Modify: `admin-web/src/views/RecipeDesigner/Editor.vue`
- Test: `admin-web/src/views/RecipeDesigner/catalogStarterUi.regression.spec.ts`

**Interfaces:**
- Consumes: `recipeTaxonomyApi.getTree`, `recipeTaxonomyApi.getSeriesLinks`, `recipeTaxonomyApi.replaceLinks`; `recipeDesignerApi.confirmCatalogStarter`; session fields `workingTargets`, `catalogMode`, `selection` (`CatalogStarterProposal`), `crossFamilyPlanNotice`.
- Produces:
  - Inline「修改分类」trigger inside `CatalogSeriesInsightPanel.vue` opening `TaxonomyClassifyDialog` and emitting `taxonomy-updated` to refresh peers + AI drawer mode.
  - Distinct `调整目标` tag (`overrideSource === 'WORKING_TARGET'`) vs `临床加严` tag (`overrideSource !== 'WORKING_TARGET'`) in `AssessmentPanel.vue`.
  - Routine & Special `CATALOG` starter proposal cards + one-click starter prompt button in `RecipeAgentDrawer.vue`, plus `?autoOpenAgent=1` auto-open in `Editor.vue`.

- [ ] **Step 1: Write the failing Vitest regression tests**

Create `admin-web/src/views/RecipeDesigner/catalogStarterUi.regression.spec.ts` verifying:
1. `CatalogSeriesInsightPanel.vue` renders an inline「修改分类」button in the 需求分类 row (not forcing users into `SeriesReleaseDrawer`), renders the `常规通用 · FEDIAF` vs `特殊健康需求 · 含加严约束` mode badge, and shows `本次调整目标（仅内部配比）` separately from formal `当前营养方案`.
2. `AssessmentPanel.vue` renders `调整目标` when `overrideSource === 'WORKING_TARGET'` and keeps `临床加严` when `overrideSource === 'PLAN'` (or undefined legacy plan override).
3. `RecipeAgentDrawer.vue` in `CATALOG` mode renders:
   - Routine starter card (`FEDIAF 通用标准 · 跳过营养方案`, overused avoidance block, 11-category ingredient grid with `待补采购价` badge when `missingPurchasePrice: true`, single button `按这组食材开配`).
   - Special starter card (merged constraints table with clickable dual-section basis modal + 11-category ingredient grid, single button `确认约束并按这组开配`).
   - One-click quick-start button on empty catalog draft with taxonomy linked; legacy「继续核对选材」copy removed.
4. `Editor.vue` automatically opens the docked AI drawer when loaded with `?autoOpenAgent=1`.

- [ ] **Step 2: Run Vitest to verify it fails**

Run: `cd admin-web && npx vitest run src/views/RecipeDesigner/catalogStarterUi.regression.spec.ts`
Expected: FAIL.

- [ ] **Step 3: Implement Editor, Insight Panel, Assessment Panel, and Agent Drawer upgrades**

1. Update `CatalogSeriesInsightPanel.vue`: add inline「修改分类」button invoking `TaxonomyClassifyDialog` (lazy-load taxonomy tree + current links on click, save via `recipeTaxonomyApi.replaceLinks`, reload insight and emit `taxonomy-updated`), add routine/special mode tag, and add compact `🎯 本次调整目标（仅内部配比）` block when `workingTargets.length > 0`.
2. Update `AssessmentPanel.vue`: map `overrideSource: entry.overrideSource ?? null` on rows/detail entries; display `调整目标` (`type="primary"`) when `overrideSource === 'WORKING_TARGET'`, keeping `临床加严` (`type="warning"`) for formal `PLAN` overrides.
3. Update `RecipeAgentDrawer.vue`:
   - Render `CATALOG` starter proposal card for `session.selection?.catalogMode` (`ROUTINE` vs `SPECIAL`), wired to `recipeDesignerApi.confirmCatalogStarter`.
   - Reuse existing dual-section constraint basis modal for clickable constraint items inside the `SPECIAL` starter card.
   - Show a clean one-click starter button in empty state when `designMode === 'CATALOG'` and taxonomy links exist (e.g., `✦ 按「${taxonomyLabel}」规划差异化食材`).
   - Expose refresh hook when `CatalogSeriesInsightPanel` emits `taxonomy-updated`.
4. Update `Editor.vue`: honor `route.query.autoOpenAgent === '1'` on mount to open docked AI drawer, and wire `@taxonomy-updated` from `CatalogSeriesInsightPanel` to reload AI session context.

- [ ] **Step 4: Run Vitest tests**

Run: `cd admin-web && npx vitest run src/views/RecipeDesigner/`
Expected: PASS across all RecipeDesigner tests (`catalogStarterUi.regression.spec.ts`, `catalogOverhaul.regression.spec.ts`, `recipeAgentDrawer.regression.spec.ts`, `dogInsightPanel.regression.spec.ts`, etc.).

- [ ] **Step 5: Commit**

```bash
bash scripts/session.sh commit -m "feat(admin-web): add inline taxonomy editing, working target badges, and catalog starter proposal cards"
```

---

### Task 8: Full Verification, Build Checks & Skills Packaging Check

**Files:**
- Verify only (fix any compile/test issues found in earlier tasks).

- [ ] **Step 1: Verify backend typecheck, tests, and skill packaging**

Run inside worktree:
```bash
cd backend
npx prisma validate
npx tsc --noEmit
npx jest tests/recipe-designer/ tests/application/recipe-taxonomy/ tests/controllers/admin-recipe-taxonomy.controller.spec.ts
npm run build
ls -la dist/skills/recipe-catalog-starter/SKILL.md
```
Expected: All pass with 0 errors and `dist/skills/recipe-catalog-starter/SKILL.md` exists (confirming `copy-skills.js` packs the new skill for production!).

- [ ] **Step 2: Verify admin-web tests and production build**

Run inside worktree:
```bash
cd admin-web
npm test
npm run build
```
Expected: All Vitest tests pass and `vue-tsc -b && vite build` succeeds cleanly.

- [ ] **Step 3: Review git diff & clean commit history**

Run inside worktree:
```bash
git status
git log --oneline origin/main..HEAD
```
Expected: Clean working tree, focused commits on `task/20261209-catalog-ai-flow-redesign`, zero touches to `ORDER` regressions or main workspace.
