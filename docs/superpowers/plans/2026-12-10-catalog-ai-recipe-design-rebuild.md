# 产品线（通用食谱）AI 食谱设计流程与核心能力重构实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 以已跑稳的定制食谱（`ORDER`）两段式柔性协作为基准，重构产品线（`CATALOG`）AI 食谱设计全流程——支持空白系列分析货架空白并代选分类、开场主蛋白与定位冲突体检、本地知识库导航 + 可点击验证的学术联网兜底、废除对话内选材卡片并一口气跑完「主食材写表调宏量 → 补剂求解达标」，同时补齐微量元素单位换算、FEDIAF 分级安全红线与基础数据净化底座。

**Architecture:** 后端把新建 `CATALOG` 会话统一收敛回 `PLAN → DESIGN (FOOD → SUPPLEMENT)` 骨架，在 `PLAN` 阶段按场景开放货架空白分析、自动挂分类、常规直推开配及受学术白名单与 URL 防编造核验约束的联网检索；评估层在 `FediafAssessmentTarget` 透传 `maxType` 并在写/读双层守住 `PER_KG_DM` 与欧盟 `LEGAL_MAX` 红线；Skills 层面撤销 `recipe-catalog-starter`，由 `CATALOG` 共享 `recipe-plan` 与两段式配比规范并叠加 `recipe-catalog-planning`。前端 `RecipeAgentDrawer.vue` 统一升级标准方案卡支持点击查看依据弹窗与可点击学术原链接、补齐空白系列一键分析入口及分类修改后的实时面板刷新。

**Tech Stack:** TypeScript, NestJS, Prisma (no new schema migration required), Vitest / Jest (`backend`), Vue 3 + Element Plus + Vitest (`admin-web`), `DeepSeekWebSearchClient` + NCBI PubMed E-utilities (optional academic source).

**Spec:** `docs/superpowers/specs/2026-12-10-catalog-ai-recipe-design-rebuild.md`

**Worktree & Branch:** `/Users/zhaochen/Documents/SevenKitchen/.worktrees/20261210-catalog-ai-flow-rebuild` (`task/20261210-catalog-ai-flow-rebuild`, local port `3024`). 所有代码改动与提交严格在此工位内执行（主工作区 `/Users/zhaochen/Documents/SevenKitchen` 只读），提交统一使用 `bash scripts/session.sh commit -m "..."`。

---

## Global Constraints

- **不新增或修改 Prisma 数据库表结构**（`sourceType` / `sourceUrl` 存于现有 `RecipeDesignAgentSession.plan` JSON 字段内；`recipe_taxonomy_*` 仅操作现有 4 个维度：`MAIN_PROTEIN`、`HEALTH_NEED`、`SCENARIO`、`SEASON`，不恢复已下线的工艺维度）。
- **定制食谱（`ORDER`）主流程零回归**：不改变 `ORDER` 的 4 步柔性流程、老客复购、同单沿用与「收尾与交付」；底层安全升级不得误杀 `ORDER` 慢性肾病（如蛋白 `14–20% DM`、磷 `0.20–0.50% DM`）、小型幼犬官方口径（钙磷比 `1.8:1`、钙下限 `2.00 g/1000kcal`）及历史已持久化的 `{ unit: 'PERCENT_DM', nutrientUnit: 'mg' }` 存量方案。
- **不涉及 `miniapp/` 代码改动**；不改动 C 端营养报告展示样式；`workingTargets` 永远不进入 C 端发布报告。
- **欧盟法定上限（`LEGAL_MAX`）全局绝对不可放宽**（铜 28 mg/kg DM、锌 227 mg/kg DM、铁、锰、碘、硒、维 D 等），写时硬拦截且评估层硬兜底。
- **学术联网来源严守白名单与 URL 防编造核验**：严禁采信商业品牌、电商及自媒体/社区（小红书、知乎、抖音、微博、公众号、百家号、头条、贴吧等）；每条 `sourceUrl` 必须命中本次会话工具实际返回过的真实 URL。
- **严禁在联调后端运行时执行 `backend` 的 `npm run build`**（会删 `dist/`）；类型自检用 `npx tsc --noEmit`，单测跑 `npm test`。

---

## Review Focus

1. **历史存量 `PERCENT_DM + mg` 方案静默丢失风险**：当既有定制单（如肝病控铜）在数据库存有 `{ unit: 'PERCENT_DM', nutrientUnit: 'mg' }` 时，读取解析绝不能抛异常触发 `resolveEffectiveTargetsForDraft()` 的 `catch` 从而丢弃整单全部临床约束——必须在 Task 1 单元测试中钉死读时向后兼容。
2. **仅干物质设有欧盟 `LEGAL_MAX` 的 6 种微量矿物质被覆盖后上限丢失**：在 `recipe-designer.service.ts` + `recipe-assessment.ts` 中，当方案对铜/锌设了约束（无论是干物质还是能量口径），动态能量换算后既不能把欧盟法定上限（如铜 28 mg/kg DM）丢掉，也不能把更严的临床上限（如肝病铜 ≤ 6 mg/kg DM）反向放宽回 28 mg/kg DM——必须在 Task 2 单元测试中钉死。
3. **跨生命阶段家族安全门禁（场景 5）被新工具绕过**：场景 5 同样停在 `CATALOG + PLAN` 阶段，模型可能尝试调用 `set_series_taxonomy` 摘掉 `HEALTH_NEED` 或直接调用 `start_routine_catalog_design` 跳过跨组确认——必须在 Task 6 单元测试中钉死场景 5 工具白名单硬排除这两个工具。
4. **学术联网 `sourceUrl` 幻觉或伪造非白名单链接**：模型可能把摘要里顺口提到的域名或自己拼接的 PubMed ID 塞进 `sourceUrl`——必须在 Task 5 单元测试中钉死未出现在本次 `academic_web_search` / `academic_web_read` 真实返回集合内的 URL 一律在提交时被驳回。
5. **无硬性定量标准需求（如泪痕/红胡子）允许 0 数值约束提交且前端方案卡可点依据弹窗**：当 `propose_plan` 提交 `constraints: []` + `nonNutrient: [...]`（带 `sourceType: 'ACADEMIC_WEB'` 与 `sourceUrl`）时，后端不得再报错要求至少 1 条数值约束，且前端标准 `plan` 方案卡必须支持点击每条数值/非数值约束打开详情弹窗并点击外链——必须在 Task 6 和 Task 8 测试中钉死。

---

## File Structure Overview

- **Task 1（单位换算与底层准确性）**
  - Modify: `backend/src/application/recipe-designer/agent/propose-plan.ts`, `backend/src/application/recipe-designer/agent/catalog-starter.ts`, `backend/src/application/recipe-designer/agent/plan-target-overrides.ts`, `backend/src/application/recipe-designer/agent/catalog-port.ts`, `backend/src/application/recipe-designer/agent/draft-port.ts`
- **Task 2（FEDIAF 分级红线与评估兜底）**
  - Create: `backend/src/application/recipe-designer/agent/plan-safety-validator.ts`
  - Modify: `backend/src/domain/recipe-designer/types.ts`, `backend/src/application/recipe-designer/fediaf-target-provider.ts`, `backend/src/domain/recipe-designer/recipe-assessment.ts`, `backend/src/application/recipe-designer/recipe-designer.service.ts`, `backend/src/application/recipe-designer/agent/tools.ts`, `backend/src/application/recipe-designer/agent/recipe-agent.service.ts`
- **Task 3（分类业务定义透传与盐/香辛料统计净化）**
  - Modify: `backend/src/domain/recipe-designer/food-category-map.ts`, `backend/src/application/recipe-designer/agent/catalog-port.ts`, `backend/src/application/recipe-designer/agent/design-context.types.ts`, `backend/src/application/recipe-designer/recipe-designer.service.ts`
- **Task 4（知识库专题章节导航地图）**
  - Create: `backend/src/application/knowledge-v3/knowledge-topic-map.ts`
  - Modify: `backend/src/application/knowledge-v3/knowledge-v3.types.ts`, `backend/src/application/knowledge-v3/knowledge-v3.tools.ts`, `backend/src/application/knowledge-v3/knowledge-gateway.service.ts`, `backend/src/application/recipe-designer/agent/knowledge-tool-bridge.ts`
- **Task 5（学术视角联网检索与 URL 防编造核验）**
  - Create: `backend/src/application/recipe-designer/agent/academic-web-search.service.ts`
  - Modify: `backend/src/application/recipe-designer/agent/propose-plan.ts`, `backend/src/application/recipe-designer/agent/citation-audit.ts`, `backend/src/application/recipe-designer/agent/tools.ts`, `backend/src/application/recipe-designer/agent/recipe-agent.service.ts`, `backend/src/app.module.ts`
- **Task 6（产品线新协作流、空白分析、代挂分类与常规直推）**
  - Modify: `backend/src/application/recipe-designer/agent/catalog-routing.ts`, `backend/src/application/recipe-designer/agent/phase-policy.ts`, `backend/src/application/recipe-designer/agent/session-state.ts`, `backend/src/application/recipe-designer/agent/catalog-port.ts`, `backend/src/application/recipe-designer/agent/tools.ts`, `backend/src/application/recipe-designer/agent/recipe-agent.service.ts`
- **Task 7（统一 Skills 架构与提示词）**
  - Create: `backend/skills/recipe-catalog-planning/SKILL.md`
  - Delete: `backend/skills/recipe-catalog-starter/SKILL.md`
  - Modify: `backend/src/application/recipe-designer/agent/skill-loader.ts`, `backend/src/application/recipe-designer/agent/prompt.ts`, `backend/skills/recipe-plan/SKILL.md`, `backend/skills/recipe-food-stage/SKILL.md`, `backend/skills/recipe-supplement-stage/SKILL.md`
- **Task 8（前端交互升级与全量验证）**
  - Modify: `admin-web/src/utils/recipeDesigner/planConstraints.ts`, `admin-web/src/api/recipeDesigner.ts`, `admin-web/src/views/RecipeDesigner/components/RecipeAgentDrawer.vue`, `admin-web/src/views/RecipeDesigner/Editor.vue`

---

## Tasks

### Task 1: 微量元素单位 `PER_KG_DM`、写时防错用拦截、键名归一化与多原料共享档案修复

**Files:**
- Modify: `backend/src/application/recipe-designer/agent/propose-plan.ts`
- Modify: `backend/src/application/recipe-designer/agent/catalog-starter.ts`
- Modify: `backend/src/application/recipe-designer/agent/plan-target-overrides.ts`
- Modify: `backend/src/application/recipe-designer/agent/catalog-port.ts`
- Modify: `backend/src/application/recipe-designer/agent/draft-port.ts`
- Test: `backend/tests/application/recipe-designer/target-overrides.spec.ts`
- Test: `backend/tests/application/recipe-designer/propose-plan.spec.ts`

**Interfaces:**
- Produces:
  - `PROPOSE_PLAN_TOOL` / `RECORD_WORKING_TARGETS_TOOL` `unit` enum adds `'PER_KG_DM'`.
  - `normalizePlan(raw)` & `normalizeWorkingTargetsInput(raw, options)` reject `unit === 'PERCENT_DM'` when `nutrientUnit` is `mg`/`ug`/`μg`/`mcg`/`IU` OR normalized nutrient key is a trace mineral/vitamin (`zinc`, `copper`, `iron`, `manganese`, `selenium`, `iodine`, `vitaminA`, `vitaminD`, `vitaminE`, `vitaminB*`, `choline`, `taurine`).
  - `buildConstraintTargetOverrides()` converts `PER_KG_DM` to `PER_100G_DRY_MATTER` with `factor = 0.1` (and formats `rawDryMatterLabel` as e.g. `100–200 mg/kg DM`), keeps read-time backwards compatibility for legacy persisted `PERCENT_DM + mg/ug/IU` (no throw!), and normalizes underscore/case keys (`linoleic_acid` → `linoleicAcid`, `crude_protein` → `protein`, `epa_dha` → `epaDha`, `ca_p_ratio` → `caPRatio`).
  - Shared-profile lookup fixes `verifyCatalogStarterProposal` / draft item verification so two `FOOD` ingredients sharing one `VERIFIED` `NutritionFood` (e.g., 上海青 & 小白菜) resolve by `ingredientId`'s own `nutritionFoodMappings` rather than failing on a single-entry `byNfId` map.

- [ ] **Step 1: Write failing tests for `PER_KG_DM`, write-time guard, read-time legacy compat, key normalization, and shared nutrition profile**

Add tests in `backend/tests/application/recipe-designer/propose-plan.spec.ts` and `backend/tests/application/recipe-designer/target-overrides.spec.ts`:
```ts
// propose-plan.spec.ts
it('rejects PERCENT_DM with mg/ug/IU or trace mineral keys and tells model to use PER_KG_DM', () => {
  expect(() =>
    normalizePlan({
      summary: '皮肤护理',
      constraints: [
        { key: 'zinc', label: '锌', min: 100, max: 200, unit: 'PERCENT_DM', nutrientUnit: 'mg', source: 'SACN5', hard: true },
      ],
    }),
  ).toThrow(/PER_KG_DM/);
});

it('accepts PER_KG_DM for trace minerals', () => {
  const plan = normalizePlan({
    summary: '皮肤护理',
    constraints: [
      { key: 'zinc', label: '锌', min: 100, max: 200, unit: 'PER_KG_DM', nutrientUnit: 'mg', source: 'SACN5', hard: true },
    ],
  });
  expect(plan.constraints[0].unit).toBe('PER_KG_DM');
});

// target-overrides.spec.ts
it('converts PER_KG_DM to PER_100G_DRY_MATTER with 0.1 factor (100-200 mg/kg DM -> 10-20 mg/100g DM)', () => {
  const res = buildPlanTargetOverrides(
    { summary: 'x', constraints: [{ key: 'zinc', label: '锌', min: 100, max: 200, unit: 'PER_KG_DM', nutrientUnit: 'mg', basis: '', source: 'SACN5', hard: true }], nonNutrient: [] },
    [{ nutrientKey: 'zinc', label: '锌', category: 'MINERAL', expressionBasis: 'PER_100G_DRY_MATTER', unit: 'mg', minValue: 7.2, maxValue: 22.7, fieldPaths: ['minerals.zinc'] }],
  );
  expect(res.overrides[0]).toMatchObject({ nutrientKey: 'zinc', minValue: 10, maxValue: 20, unit: 'mg' });
});

it('keeps read-time backwards compatibility for legacy persisted PERCENT_DM + mg rows without throwing', () => {
  const res = buildPlanTargetOverrides(
    { summary: 'legacy', constraints: [{ key: 'copper', label: '铜', min: null, max: 0.6, unit: 'PERCENT_DM', nutrientUnit: 'mg', basis: '', source: 'SACN5', hard: true }], nonNutrient: [] },
    [{ nutrientKey: 'copper', label: '铜', category: 'MINERAL', expressionBasis: 'PER_100G_DRY_MATTER', unit: 'mg', minValue: 0.72, maxValue: 2.8, fieldPaths: ['minerals.copper'] }],
  );
  expect(res.overrides[0]).toMatchObject({ nutrientKey: 'copper', maxValue: 0.6, unit: 'mg' });
});

it('matches underscore and camelCase nutrient keys like linoleic_acid', () => {
  const res = buildPlanTargetOverrides(
    { summary: 'x', constraints: [{ key: 'linoleic_acid', label: '亚油酸', min: 1.5, max: null, unit: 'PERCENT_DM', nutrientUnit: 'g', basis: '', source: 'FEDIAF', hard: true }], nonNutrient: [] },
    [{ nutrientKey: 'linoleicAcid', label: '亚油酸', category: 'FATTY_ACID', expressionBasis: 'PER_100G_DRY_MATTER', unit: 'g', minValue: 1.32, maxValue: null, fieldPaths: ['fattyAcids.linoleicAcid'] }],
  );
  expect(res.overrides[0]).toMatchObject({ nutrientKey: 'linoleicAcid', minValue: 1.5 });
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `cd backend && npx jest tests/application/recipe-designer/propose-plan.spec.ts tests/application/recipe-designer/target-overrides.spec.ts`
Expected: FAIL on the new `PER_KG_DM`, write-time guard, and `linoleic_acid` assertions.

- [ ] **Step 3: Implement `PER_KG_DM`, write-time guard, key normalization, and shared-profile matching**

- In `propose-plan.ts`: add `'PER_KG_DM'` to `PROPOSE_PLAN_TOOL` unit enum; add `assertNoMisusedPercentDm(constraint)` invoked in `normalizePlan` (rejecting `PERCENT_DM` when `nutrientUnit` normalizes to `mg`/`ug`/`iu` or canonical key is a trace mineral/vitamin) and reject duplicate canonical nutrient keys within `constraints`.
- In `catalog-starter.ts`: add `'PER_KG_DM'` to `RECORD_WORKING_TARGETS_TOOL` and `normalizeWorkingTargetsInput`, reuse `assertNoMisusedPercentDm` and duplicate-key deduplication/validation.
- In `plan-target-overrides.ts`: support `unit === 'PER_KG_DM'` (`basis = 'DM'`, `factor = 0.1`, `rawDryMatterLabel` uses `${range} ${planUnit}/kg DM`); normalize `constraint.key` via lowercase + stripping `_`/`-` before alias lookup so `linoleic_acid` / `crude_protein` / `epa_dha` / `ca_p_ratio` always resolve; keep legacy `PERCENT_DM` read-time `factor = 1` without throwing.
- In `catalog-port.ts` (`verifyCatalogStarterProposal`) & `draft-port.ts` (wherever `ingredientId` + `nutritionFoodId` are cross-checked): when `ingredientId` matches an `Ingredient`, verify `nutritionFoodId` directly against `matchedByIngId.nutritionFoodMappings` instead of rejecting because a single-value `byNfId` map pointed to another ingredient sharing the same `NutritionFood`.

- [ ] **Step 4: Run tests to verify they pass**

Run: `cd backend && npx jest tests/application/recipe-designer/propose-plan.spec.ts tests/application/recipe-designer/target-overrides.spec.ts tests/application/recipe-designer/catalog-starter-tools.spec.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
cd /Users/zhaochen/Documents/SevenKitchen/.worktrees/20261210-catalog-ai-flow-rebuild
bash scripts/session.sh commit -m "fix(recipe-agent): 支持 PER_KG_DM 微量元素单位、拦截错用百分比并修复键名与共享档案校验"
```

---

### Task 2: FEDIAF 安全上限分级红线防放宽 & 无故倒退下限精准拦截

**Files:**
- Create: `backend/src/application/recipe-designer/agent/plan-safety-validator.ts`
- Modify: `backend/src/domain/recipe-designer/types.ts`
- Modify: `backend/src/application/recipe-designer/fediaf-target-provider.ts`
- Modify: `backend/src/domain/recipe-designer/recipe-assessment.ts`
- Modify: `backend/src/application/recipe-designer/recipe-designer.service.ts`
- Modify: `backend/src/application/recipe-designer/agent/tools.ts`
- Modify: `backend/src/application/recipe-designer/agent/recipe-agent.service.ts`
- Test: `backend/tests/application/recipe-designer/plan-safety-validator.spec.ts` (new)
- Test: `backend/tests/application/recipe-designer/fediaf-target-provider.spec.ts`
- Test: `backend/tests/domain/recipe-designer/recipe-assessment.spec.ts`

**Interfaces:**
- Consumes: `AgentPlanConstraint` (`PER_KG_DM` & key normalization from Task 1), `FediafTargetProvider.getTargets(scenario)`.
- Produces:
  - `FediafAssessmentTarget.maxType?: 'LEGAL_MAX' | 'NUTRITIONAL_MAX' | 'REFERENCE_MAX' | 'UNSPECIFIED'`.
  - `validatePlanConstraintsAgainstFediaf(input: { constraints: AgentPlanConstraint[]; baseTargets: FediafAssessmentTarget[]; flow: 'ORDER' | 'CATALOG'; scenario?: FediafDogScenarioCode }): { warnings: Array<{ key: string; message: string }> }` (throws `AgentToolError('INVALID_ARGUMENT', ...)` on violation).
  - `applyAssessmentTargetOverrides()` + `applyDryMatterLegalMaxConversion()` + `resolvePlanDryMatterTarget()` enforce `Math.min` clamping for `LEGAL_MAX` (both `ORDER` & `CATALOG`) and `NUTRITIONAL_MAX` (`CATALOG`), preserving DM-only EU `LEGAL_MAX` even when a trace mineral override is present.

- [ ] **Step 1: Write failing tests for tiered `maxType`, write-time safety validation, CKD/small-breed exemptions, and assessment-time legal-max clamping**

Create `backend/tests/application/recipe-designer/plan-safety-validator.spec.ts` testing:
1. Blocks copper `max: 200 mg/kg DM` (`LEGAL_MAX = 28`) in both `CATALOG` and `ORDER`; blocks zinc `max: 1000 mg/kg DM` (`LEGAL_MAX = 227`).
2. Blocks unbounded lower-bound regression: linoleicAcid `min: 1.0, max: null` when FEDIAF min is `1.32% DM`.
3. Allows bounded clinical restriction ranges (CKD protein `14–20% DM` vs FEDIAF min `18% DM`; CKD phosphorus `0.20–0.50% DM` vs FEDIAF min `0.40% DM`) and returns a warning noting lower bound is below routine maintenance min.
4. Allows `REFERENCE_MAX` (sodium Footnote c `3.75 g/1000kcal`) without hard block.
5. For `ORDER` in `LATE_GROWTH`: allows Ca:P `max: 1.8` (small-breed official FEDIAF) and calcium `min: 2.00 g/1000kcal` (small-breed official FEDIAF), and allows `sourceType: 'USER_SPECIFIED'` override on `NUTRITIONAL_MAX` (never on `LEGAL_MAX`).
6. Blocks energy-basis (`PER_1000_KCAL`) copper/zinc upper bound that exceeds DM-only `LEGAL_MAX` at default `400 kcal/100g DM`.
7. In `recipe-assessment.spec.ts`: verifies that when a legacy plan has copper `max: 200 mg/kg DM`, assessment clamps effective max to EU `LEGAL_MAX` (`28 mg/kg DM` converted by actual recipe energy density), while a stricter hepatic copper `max: 6 mg/kg DM` stays `6 mg/kg DM` (not loosened back to 28!).

- [ ] **Step 2: Run tests to verify they fail**

Run: `cd backend && npx jest tests/application/recipe-designer/plan-safety-validator.spec.ts tests/domain/recipe-designer/recipe-assessment.spec.ts`
Expected: FAIL (`plan-safety-validator` module not found; assessment does not clamp `LEGAL_MAX`).

- [ ] **Step 3: Implement `maxType` exposure, `plan-safety-validator.ts`, tool hooks, and assessment-layer clamping**

- In `types.ts`: add `AssessmentMaxType = 'LEGAL_MAX' | 'NUTRITIONAL_MAX' | 'REFERENCE_MAX' | 'UNSPECIFIED'` and optional `maxType?: AssessmentMaxType` on `FediafAssessmentTarget` and `AssessmentEntry`.
- In `fediaf-target-provider.ts`: populate `maxType` from `entry.maxType`, mapping Footnote c sodium/chloride reference maxes to `'REFERENCE_MAX'`, and `isVitaminDPerEnergyLegalMax` to `'LEGAL_MAX'`.
- Create `plan-safety-validator.ts` implementing `validatePlanConstraintsAgainstFediaf(...)` following §5.2 exact rules (using `400 kcal/100g DM` sanity check for DM-only legal-max trace minerals submitted in `PER_1000_KCAL`/`PER_MJ`).
- Wire `validatePlanConstraintsAgainstFediaf` inside `tools.ts` for `propose_plan`, `revise_plan`, and `record_working_targets` (fetching current draft's `baseTargets` via `context.port.getBaseTargets()`).
- In `recipe-designer.service.ts` (`applyAssessmentTargetOverrides`) & `recipe-assessment.ts` (`resolvePlanDryMatterTarget` + `applyDryMatterLegalMaxConversion`):
  - Never drop DM-only `LEGAL_MAX` metadata when an override targets a trace mineral (carry `legalMaxPer100gDm` or retain DM `LEGAL_MAX` lookup);
  - Clamp `nextMax` against `LEGAL_MAX` with `Math.min` (and against `NUTRITIONAL_MAX` for `CATALOG` drafts); in `applyDryMatterLegalMaxConversion`, take `entry.maxValue !== null ? Math.min(entry.maxValue, convertedMax) : convertedMax` so stricter clinical caps are never loosened!

- [ ] **Step 4: Run tests to verify they pass**

Run: `cd backend && npx jest tests/application/recipe-designer/plan-safety-validator.spec.ts tests/application/recipe-designer/fediaf-target-provider.spec.ts tests/domain/recipe-designer/recipe-assessment.spec.ts tests/application/recipe-designer/m2-profile-memory-and-overrides.spec.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
cd /Users/zhaochen/Documents/SevenKitchen/.worktrees/20261210-catalog-ai-flow-rebuild
bash scripts/session.sh commit -m "feat(recipe-designer): 透传 FEDIAF 上限分级并实现安全红线双层防放宽与下限精准校验"
```

---

### Task 3: 透传分类节点业务定义 `definition`、食用盐移出高频避坑榜与香辛料拆类

**Files:**
- Modify: `backend/src/domain/recipe-designer/food-category-map.ts`
- Modify: `backend/src/application/recipe-designer/agent/catalog-port.ts`
- Modify: `backend/src/application/recipe-designer/agent/design-context.types.ts`
- Modify: `backend/src/application/recipe-designer/recipe-designer.service.ts`
- Test: `backend/tests/domain/recipe-designer/food-category-map.spec.ts`
- Test: `backend/tests/application/recipe-designer/catalog-ingredient-stats.spec.ts`

**Interfaces:**
- Produces:
  - `classifyOrderDiversityCategory({ name, category })`: returns `'食用盐'` **only** when `isEdibleSaltName(name)` is true (non-salt `SEASONING` such as 姜黄粉 / 肉桂粉 / 咖喱粉 returns `null`, no longer mixed into `'食用盐'`).
  - `RecipeCatalogPort.getCatalogIngredientStats()`: excludes `isEdibleSaltName(entry.name)` from `overusedAlerts`, and adds a note `excludedFoundationItems: ['食用盐（基础钠氯来源，不作为差异化避坑项）']`.
  - `SeriesShelfContext.links[]`, `TaxonomyKindView.nodes[]`, `TaxonomyMatchView.matches[]`, `TaxonomyNodeView.node` all include `definition: string`.
  - `AgentDesignContext` includes optional `catalogTaxonomy?: Array<{ kindCode: string; kindName: string; nodeId: string; nodePath: string; definition: string }>` populated in `RecipeDesignerService.getAgentDesignContext()` when `mode === 'CATALOG'`.

- [ ] **Step 1: Write failing tests for salt/spice separation and taxonomy `definition` exposure**

Add tests in `food-category-map.spec.ts` and `catalog-ingredient-stats.spec.ts`:
```ts
// food-category-map.spec.ts
it('classifies edible salt into 食用盐 but does not put spices like 姜黄粉 into 食用盐', () => {
  expect(classifyOrderDiversityCategory({ name: '食用盐', category: 'SEASONING' })).toBe('食用盐');
  expect(classifyOrderDiversityCategory({ name: '姜黄粉', category: 'SEASONING' })).toBeNull();
  expect(classifyOrderDiversityCategory({ name: '肉桂粉', category: 'SEASONING' })).toBeNull();
});

// catalog-ingredient-stats.spec.ts
it('excludes 食用盐 from overusedAlerts and excludes 姜黄粉 from 食用盐 underusedCandidates', async () => {
  // mock 25 published series using 食用盐 + 姜黄粉 in SEASONING
  const stats = await port.getCatalogIngredientStats();
  expect(stats.overusedAlerts.some((item) => item.name === '食用盐')).toBe(false);
  const saltGroup = stats.byCategory.find((g) => g.category11 === '食用盐');
  expect(saltGroup?.underusedCandidates.some((c) => c.name === '姜黄粉')).toBe(false);
});

it('includes RecipeTaxonomyNode.definition in getSeriesShelfContext and readNode', async () => {
  // mock node with definition: '毛发氧化友好，卟啉分泌友好。'
  const ctx = await port.getSeriesShelfContext('series-1');
  expect(ctx.links[0].definition).toBe('毛发氧化友好，卟啉分泌友好。');
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `cd backend && npx jest tests/domain/recipe-designer/food-category-map.spec.ts tests/application/recipe-designer/catalog-ingredient-stats.spec.ts`
Expected: FAIL.

- [ ] **Step 3: Implement salt/spice separation and taxonomy `definition` passthrough**

- In `food-category-map.ts`: change `if (isEdibleSaltName(input.name) || input.category === 'SEASONING') return '食用盐';` to `if (isEdibleSaltName(input.name)) return '食用盐';` (non-salt `SEASONING` returns `null`).
- In `catalog-port.ts`:
  - Filter `!isEdibleSaltName(entry.name)` when building `overusedAlerts`;
  - Add `definition: true` to all `recipeTaxonomyNode` Prisma `select` clauses in `readByName`, `readKind`, `readNode`, and `getSeriesShelfContext` (both live and `releaseDraft.taxonomy` branches) and return `definition: node.definition ?? ''`.
- In `design-context.types.ts` & `recipe-designer.service.ts` (`getAgentDesignContext`): for `mode === 'CATALOG'`, populate `catalogTaxonomy` (using effective taxonomy including `definition`) so the AI sees every tag's business definition on step 1.

- [ ] **Step 4: Run tests to verify they pass**

Run: `cd backend && npx jest tests/domain/recipe-designer/food-category-map.spec.ts tests/application/recipe-designer/catalog-ingredient-stats.spec.ts tests/application/recipe-designer/agent-design-context.service.spec.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
cd /Users/zhaochen/Documents/SevenKitchen/.worktrees/20261210-catalog-ai-flow-rebuild
bash scripts/session.sh commit -m "fix(recipe-agent): 透传需求分类业务定义并将食用盐与香辛料拆出高频避坑榜"
```

---

### Task 4: 本地知识库专题章节导航地图接入（`kb_catalog`）

**Files:**
- Create: `backend/src/application/knowledge-v3/knowledge-topic-map.ts`
- Modify: `backend/src/application/knowledge-v3/knowledge-v3.types.ts`
- Modify: `backend/src/application/knowledge-v3/knowledge-v3.tools.ts`
- Modify: `backend/src/application/knowledge-v3/knowledge-gateway.service.ts`
- Modify: `backend/src/application/recipe-designer/agent/knowledge-tool-bridge.ts`
- Test: `backend/tests/application/knowledge-v3/catalog.service.spec.ts`
- Test: `backend/tests/application/recipe-designer/knowledge-tool-bridge.spec.ts`

**Interfaces:**
- Produces:
  - `KbCatalogArgs` adds optional `topic?: string` and `listAll?: boolean`.
  - `KbCatalogResult` adds optional `topicRoutes?: Array<{ tag: string; sourceId: string; documentId: string | null; location: string; purpose: string; priority: string }>` and `collections?: Array<{ collection: string; documentCount: number }>`.
  - Default `kb_catalog({})` (when neither `documentId`, `collection`, nor `listAll: true` is passed) returns compact `collections` summary + `topicRoutes` (filtered by `topic` if provided, or grouped high-priority routes), avoiding dumping 159 full `KbSourceSummary` rows into context unless `collection` or `listAll: true` is explicitly passed.
  - `loadKnowledgeTopicMap()` reads `docs/knowledge-base/tag-chapter-map.csv` (resolving relative to repo root / `process.cwd()` with graceful fallback to empty array if absent in isolated unit tests) and maps each `relativePath` to its matching `KbSource.id` from the database.

- [ ] **Step 1: Write failing tests for topic-map routing and compact default `kb_catalog`**

Add tests in `backend/tests/application/knowledge-v3/catalog.service.spec.ts` (or a new `gateway-topic-map.spec.ts`):
```ts
it('returns topicRoutes and collection summaries without dumping all 159 sources on bare kb_catalog({})', async () => {
  const result = await gateway.catalog({});
  expect(result.sources).toEqual([]);
  expect(result.collections?.length).toBeGreaterThan(0);
  expect(result.topicRoutes?.length).toBeGreaterThan(0);
});

it('filters topicRoutes by Chinese or English topic keyword (e.g. 皮肤 / skin)', async () => {
  const result = await gateway.catalog({ topic: '皮肤' });
  expect(result.topicRoutes?.some((r) => r.location.includes('第32章'))).toBe(true);
});

it('still returns full sources when collection or listAll=true is specified', async () => {
  const result = await gateway.catalog({ listAll: true });
  expect(result.sources.length).toBeGreaterThan(0);
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `cd backend && npx jest tests/application/knowledge-v3/catalog.service.spec.ts`
Expected: FAIL.

- [ ] **Step 3: Implement `knowledge-topic-map.ts` and wire into `KnowledgeGatewayService.catalog()`**

- Create `knowledge-topic-map.ts` parsing `docs/knowledge-base/tag-chapter-map.csv` (cached in memory), matching `topic` against `tag`, `sourceId`, `location`, and `purpose` (case-insensitive substring / token match), and resolving `documentId` against `KbSource` archivePath/id.
- Update `knowledge-v3.types.ts`, `knowledge-v3.tools.ts`, `knowledge-gateway.service.ts`, and `knowledge-tool-bridge.ts` (`summarizeKnowledgeOutcome` summarizes topic routes cleanly).
- Ensure `backend/copy-skills.js` or deployment scripts keep `docs/knowledge-base/tag-chapter-map.csv` accessible at runtime (note: production deploy already syncs `docs/knowledge-base/`).

- [ ] **Step 4: Run tests to verify they pass**

Run: `cd backend && npx jest tests/application/knowledge-v3/ tests/application/recipe-designer/knowledge-tool-bridge.spec.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
cd /Users/zhaochen/Documents/SevenKitchen/.worktrees/20261210-catalog-ai-flow-rebuild
bash scripts/session.sh commit -m "feat(kb-v3): kb_catalog 接入专题章节导航地图并默认返回精简汇总避免拉全库目录"
```

---

### Task 5: 学术视角联网检索兜底与可点击 URL 防编造核验

**Files:**
- Create: `backend/src/application/recipe-designer/agent/academic-web-search.service.ts`
- Modify: `backend/src/application/recipe-designer/agent/propose-plan.ts`
- Modify: `backend/src/application/recipe-designer/agent/citation-audit.ts`
- Modify: `backend/src/application/recipe-designer/agent/tools.ts`
- Modify: `backend/src/application/recipe-designer/agent/recipe-agent.service.ts`
- Modify: `backend/src/app.module.ts`
- Test: `backend/tests/application/recipe-designer/academic-web-search.service.spec.ts` (new)
- Test: `backend/tests/application/recipe-designer/citation-audit.spec.ts`

**Interfaces:**
- Consumes: `DeepSeekWebSearchClient` / `AgentProviderConfigService` (existing web search config).
- Produces:
  - `AcademicWebSearchService`:
    - `search(input: { query: string; limit?: number }): Promise<{ query: string; results: AcademicSearchHit[]; filteredOutCount: number }>` where `AcademicSearchHit = { title: string; url: string; host: string; sourceLabel: string; snippet: string; publishedYear?: number }`.
    - `read(input: { url: string; maxChars?: number }): Promise<{ url: string; host: string; title: string; content: string; truncated: boolean }>`.
    - Strict host governance: `isAllowedAcademicHost(host)` allows only configured academic/veterinary authoritative domains (`pubmed.ncbi.nlm.nih.gov`, `pmc.ncbi.nlm.nih.gov`, `europepmc.org`, `merckvetmanual.com`, `msdvetmanual.com`, `wsava.org`, `acvim.org`, `aaha.org`, `fediaf.org`, `europeanpetfood.org`, `vetnutrition.tufts.edu`, `avmajournals.avma.org`, `onlinelibrary.wiley.com`, `sciencedirect.com`, `frontiersin.org`, `mdpi.com`, `journals.plos.org`, `link.springer.com`, `nature.com`, `academic.oup.com`, `cambridge.org`, `tandfonline.com`, `cabidigitallibrary.org`, `semanticscholar.org`, `doi.org`, `*.edu`, `*.ac.uk`) AND explicitly rejects marketing/e-commerce/self-media hosts (`xiaohongshu.com`, `zhihu.com`, `weibo.com`, `douyin.com`, `mp.weixin.qq.com`, `baijiahao.baidu.com`, `zhidao.baidu.com`, `toutiao.com`, `tieba.baidu.com`, `taobao.com`, `jd.com`, `tmall.com`, etc.).
    - `read()` rejects any URL not passing `isAllowedAcademicHost(host)` (and blocks private/loopback IP SSRF).
  - `AgentPlanConstraint` & `AgentPlanNonNutrientConstraint` add optional `sourceType?: 'KB' | 'ACADEMIC_WEB' | 'USER_SPECIFIED'` and `sourceUrl?: string`.
  - `collectVerifiedAcademicUrls(toolName, data): string[]` and `assertVerifiedAcademicUrls(plan, verifiedUrls: Set<string>)` in `citation-audit.ts`: throws `AgentToolError('UNVERIFIED_ACADEMIC_URL', ...)` if any constraint/nonNutrient supplies a `sourceUrl` not present in `verifiedUrls` or not in the academic host allowlist, or sets `sourceType: 'ACADEMIC_WEB'` without a valid `sourceUrl`.
  - Tool definitions `academic_web_search` and `academic_web_read` registered in `tools.ts` and wired in `recipe-agent.service.ts` (tracking `verifiedAcademicUrls` across the session run, including previously returned URLs from session tool logs so follow-up turns after `ask` still verify URLs from turn 1!).

- [ ] **Step 1: Write failing tests for domain allowlist/blocklist, search filtering, safe read, and URL anti-hallucination verification**

Create `backend/tests/application/recipe-designer/academic-web-search.service.spec.ts` and extend `citation-audit.spec.ts`:
```ts
// academic-web-search.service.spec.ts
it('keeps authoritative veterinary/academic domains and filters out marketing/self-media domains', async () => {
  const result = await service.search({ query: 'canine epiphora porphyrin nutrition' });
  expect(result.results.map((r) => r.host)).toEqual(['pubmed.ncbi.nlm.nih.gov', 'merckvetmanual.com']);
  expect(result.filteredOutCount).toBe(3); // zhihu, xiaohongshu, commercial brand blog
});

it('rejects reading non-academic or private-network URLs', async () => {
  await expect(service.read({ url: 'https://www.zhihu.com/question/123' })).rejects.toThrow(/非可信学术来源/);
  await expect(service.read({ url: 'http://127.0.0.1:3011/secret' })).rejects.toThrow(/不允许访问/);
});

// citation-audit.spec.ts
it('rejects plan constraint with fabricated academic sourceUrl not returned in session tools', () => {
  expect(() =>
    assertVerifiedAcademicUrls(
      {
        summary: '泪痕护理',
        constraints: [],
        nonNutrient: [{ key: 'stain', label: '减少外源染色', value: '避开强染色香料', sourceType: 'ACADEMIC_WEB', sourceUrl: 'https://pubmed.ncbi.nlm.nih.gov/99999999/', hard: true }],
      },
      new Set(['https://pubmed.ncbi.nlm.nih.gov/12345678/']),
    ),
  ).toThrow(/未经本次检索核验/);
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `cd backend && npx jest tests/application/recipe-designer/academic-web-search.service.spec.ts tests/application/recipe-designer/citation-audit.spec.ts`
Expected: FAIL.

- [ ] **Step 3: Implement `AcademicWebSearchService`, schema extensions, URL audit, and DI registration**

- Implement `academic-web-search.service.ts`:
  - Uses injected `DeepSeekWebSearchClient` (from `AgentProviderConfigService`) with domain filtering; optionally queries NCBI PubMed E-utilities (`esearch.fcgi` + `esummary.fcgi` / `efetch.fcgi` abstract) when reachable and merges/deduplicates results by canonical URL;
  - `read()` fetches via `r.jina.ai` or direct HTTP with strict `isAllowedAcademicHost` + SSRF protection, strips HTML to clean text, caps to `maxChars` (default `8000`).
- Extend `propose-plan.ts` (`AgentPlanConstraint`, `AgentPlanNonNutrientConstraint`, `PROPOSE_PLAN_TOOL` schema, `normalizeConstraint`, `normalizeNonNutrient`) with `sourceType` and `sourceUrl`.
- Extend `citation-audit.ts` with `collectVerifiedAcademicUrls` and `assertVerifiedAcademicUrls`.
- Register `AcademicWebSearchService` in `app.module.ts`, inject into `RecipeAgentService`, wire `academic_web_search` and `academic_web_read` in `tools.ts`, and restore `verifiedAcademicUrls` from historical `TOOL` messages of the current session before calling `assertVerifiedAcademicUrls` on `propose_plan` / `revise_plan`.

- [ ] **Step 4: Run tests to verify they pass**

Run: `cd backend && npx jest tests/application/recipe-designer/academic-web-search.service.spec.ts tests/application/recipe-designer/citation-audit.spec.ts tests/application/recipe-designer/propose-plan.spec.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
cd /Users/zhaochen/Documents/SevenKitchen/.worktrees/20261210-catalog-ai-flow-rebuild
bash scripts/session.sh commit -m "feat(recipe-agent): 新增学术视角联网检索工具与可点击来源链接防编造核验"
```

---

### Task 6: 产品线新协作流与核心工具（空白分析、代挂分类、常规直推一口气闭环、废除起手卡）

**Files:**
- Modify: `backend/src/application/recipe-designer/agent/catalog-routing.ts`
- Modify: `backend/src/application/recipe-designer/agent/phase-policy.ts`
- Modify: `backend/src/application/recipe-designer/agent/session-state.ts`
- Modify: `backend/src/application/recipe-designer/agent/catalog-port.ts`
- Modify: `backend/src/application/recipe-designer/agent/tools.ts`
- Modify: `backend/src/application/recipe-designer/agent/recipe-agent.service.ts`
- Test: `backend/tests/application/recipe-designer/catalog-routing-and-flow.spec.ts`
- Test: `backend/tests/application/recipe-designer/catalog-agent-overhaul.spec.ts`

**Interfaces:**
- Consumes: `RecipeTaxonomyService.getCatalogTaxonomyPanorama()` & `replaceSeriesLinks()`, Task 3 (`definition` in `SeriesShelfContext`), Task 5 (`academic_web_search` / `academic_web_read`).
- Produces:
  - `resolveCatalogInitialSessionState()` routes **Scenario 1A** (blank series, no taxonomy) and **Scenario 1B** (blank series, has taxonomy) to `phase: 'PLAN', designStage: 'FOOD'` (never `'SELECT'`), returning `subScenario?: '1A_EMPTY_TAXONOMY' | '1B_HAS_TAXONOMY'`.
  - `toolsForPhase(phase, flow, designStage, options?: { catalogScenario?: 1 | 2 | 3 | 4 | 5 })`:
    - `CATALOG` + `PLAN` (Scenario 1A/1B): includes `read_catalog_gap_analysis`, `set_series_taxonomy`, `start_routine_catalog_design`, `academic_web_search`, `academic_web_read`, `kb_*`, `read_taxonomy`, `read_series_stages`, `read_catalog_ingredient_stats`, `read_design_context`, `read_draft`, `ask`, `propose_plan`.
    - `CATALOG` + `PLAN` (**Scenario 5 cross-family safety gate**): **hard-excludes** `set_series_taxonomy` and `start_routine_catalog_design`!
    - `ORDER` + `PLAN`: includes `academic_web_search`, `academic_web_read` alongside existing `PLAN_TOOLS`.
    - Removes `propose_catalog_starter` from active tool whitelists for all new sessions.
  - `RecipeCatalogPort.readCatalogGapAnalysis()`: delegates to `RecipeTaxonomyService.getCatalogTaxonomyPanorama()` and returns compact gap summary across the **4 active dimensions** (`MAIN_PROTEIN`, `HEALTH_NEED`, `SCENARIO`, `SEASON`), zero-published leaf candidates (with `id`, `path`, `definition`, `draftCount`), and top empty `MAIN_PROTEIN × SCENARIO/HEALTH_NEED` pairs.
  - `RecipeCatalogPort.setSeriesTaxonomy(seriesId, nodeIds, actorId)`: delegates to `RecipeTaxonomyService.replaceSeriesLinks()`, then returns refreshed `getSeriesShelfContext(seriesId, { useEffectiveTaxonomy: true })`.
  - `start_routine_catalog_design` tool execution in `recipe-agent.service.ts`: deterministically verifies `!shelfContext.hasHealthNeed` (rejects with clear guidance if `HEALTH_NEED` is still linked), updates session `phase = 'DESIGN', designStage = 'FOOD', plan = DbNull, planConfirmedAt = null`, refreshes `tools` & injects `DESIGN / FOOD` system prompt + skills **inside the same `run()` loop** so AI seamlessly runs `FOOD → SUPPLEMENT → finish` in one pass!
  - `propose_plan` allows `constraints: []` when `nonNutrient.length > 0` or summary explains FEDIAF routine with functional guidance (no forced numeric constraint!).

- [ ] **Step 1: Write failing tests for Scenario 1A/1B routing, Scenario 5 tool isolation, `read_catalog_gap_analysis`, `set_series_taxonomy`, and same-turn `start_routine_catalog_design`**

Update `catalog-routing-and-flow.spec.ts` and `catalog-agent-overhaul.spec.ts`:
```ts
it('routes blank catalog series (both with and without taxonomy) to PLAN instead of SELECT', () => {
  const noTax = resolveCatalogInitialSessionState({ currentDraftId: 'd1', currentLifeStage: 'HIGH_ACTIVITY_ADULT', currentDraftItemsCount: 0, siblingStages: [], hasHealthNeedTaxonomy: false, hasAnyTaxonomy: false });
  expect(noTax.phase).toBe('PLAN');
  expect(noTax.scenario).toBe(1);
  expect(noTax.subScenario).toBe('1A_EMPTY_TAXONOMY');

  const withTax = resolveCatalogInitialSessionState({ currentDraftId: 'd1', currentLifeStage: 'HIGH_ACTIVITY_ADULT', currentDraftItemsCount: 0, siblingStages: [], hasHealthNeedTaxonomy: true, hasAnyTaxonomy: true });
  expect(withTax.phase).toBe('PLAN');
  expect(withTax.subScenario).toBe('1B_HAS_TAXONOMY');
});

it('hard-excludes set_series_taxonomy and start_routine_catalog_design during Scenario 5 cross-family gate', () => {
  const names = toolsForPhase('PLAN', 'CATALOG', 'FOOD', { catalogScenario: 5 }).map((t) => t.function.name);
  expect(names).not.toContain('set_series_taxonomy');
  expect(names).not.toContain('start_routine_catalog_design');
  expect(names).toContain('propose_plan');
});

it('rejects start_routine_catalog_design when HEALTH_NEED taxonomy is still linked', async () => {
  // mock shelfContext.hasHealthNeed = true
  const outcome = await executeTool('start_routine_catalog_design', { reason: 'ok' }, ctx);
  expect(outcome.ok).toBe(false);
  expect(outcome.error?.code).toBe('HEALTH_NEED_REQUIRES_PLAN');
});

it('transitions PLAN -> DESIGN/FOOD in the same run loop on start_routine_catalog_design when no HEALTH_NEED is linked', async () => {
  // verify session updates to DESIGN/FOOD and tool list refreshes to include edit_recipe & preview_macros within the same run
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `cd backend && npx jest tests/application/recipe-designer/catalog-routing-and-flow.spec.ts tests/application/recipe-designer/catalog-agent-overhaul.spec.ts`
Expected: FAIL.

- [ ] **Step 3: Implement routing, phase-policy, gap analysis, taxonomy write tool, and same-turn routine transition**

- Inject `RecipeTaxonomyService` into `RecipeCatalogPort` (or pass via constructor in `app.module.ts`) to implement `readCatalogGapAnalysis()` and `setSeriesTaxonomy()`.
- Update `catalog-routing.ts`, `phase-policy.ts`, `session-state.ts`, `tools.ts`, and `recipe-agent.service.ts` (note: keep `confirmCatalogStarter` endpoint only for legacy persisted `SELECT` sessions or return clean error if not `SELECT`; update `getSession` to expose `catalogTaxonomy` with `definition` and `subScenario`).
- Ensure `confirmPlan` for `CATALOG` sends an explicit continuation prompt to run `FOOD` (read `read_catalog_ingredient_stats`, check key nutrition profiles with `read_nutrition_profile`, write to draft and balance macros) → `finish_food_stage` → `SUPPLEMENT` → `finish` (explaining ingredient rationale + differentiation + supplements) in **one continuous pass**.
- Ensure `revertRun` (`restoreAgentSnapshot`) explicitly remains scoped to draft recipe items (does NOT revert series-level taxonomy).

- [ ] **Step 4: Run tests to verify they pass**

Run: `cd backend && npx jest tests/application/recipe-designer/catalog-routing-and-flow.spec.ts tests/application/recipe-designer/catalog-agent-overhaul.spec.ts tests/application/recipe-designer/agent-phase-confirm.spec.ts tests/application/recipe-designer/working-targets-isolation.spec.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
cd /Users/zhaochen/Documents/SevenKitchen/.worktrees/20261210-catalog-ai-flow-rebuild
bash scripts/session.sh commit -m "feat(recipe-agent): 重构产品线协作流（空白分析、代挂分类、常规直推闭环、废除起手卡）"
```

---

### Task 7: 统一 Skills 架构与提示词重构

**Files:**
- Create: `backend/skills/recipe-catalog-planning/SKILL.md`
- Delete: `backend/skills/recipe-catalog-starter/SKILL.md`
- Modify: `backend/src/application/recipe-designer/agent/skill-loader.ts`
- Modify: `backend/src/application/recipe-designer/agent/prompt.ts`
- Modify: `backend/skills/recipe-plan/SKILL.md`
- Modify: `backend/skills/recipe-food-stage/SKILL.md`
- Modify: `backend/skills/recipe-supplement-stage/SKILL.md`
- Test: `backend/tests/application/recipe-designer/skill-loader.spec.ts`

**Interfaces:**
- Produces:
  - `loadSkillsForPhase('PLAN', 'CATALOG')` loads `['recipe-plan', 'recipe-catalog-planning']` (no longer drops `recipe-plan`!).
  - `loadSkillsForPhase('DESIGN', 'CATALOG', 'FOOD')` loads `['recipe-ingredients', 'recipe-food-stage', 'recipe-production']` (shared with `ORDER`).
  - `loadSkillsForPhase('DESIGN', 'CATALOG', 'SUPPLEMENT')` loads `['recipe-supplement-stage', 'recipe-assessment', 'recipe-production']` (shared with `ORDER`).
  - `recipe-catalog-planning/SKILL.md` guides:
    1. 空白未定分类（场景 1A）：先调 `read_catalog_gap_analysis` 分析 4 个维度空白，避开主蛋白×定位冲突，用 `ask` 给出 2–3 个立项建议；老板确认后调 `set_series_taxonomy` 自动挂分类（若老板首句直接指定方向可直接挂类）。
    2. 已定分类（场景 1B）：先读生效分类（含 `definition` 业务定义）与同分类竞品，执行「主蛋白 × 功能定位 × 货架现状」冲突体检（如牛肉 + 低敏）；有冲突先用 `ask` 提醒沟通并支持代改分类。
    3. 常规日常主食无冲突 → 调 `start_routine_catalog_design` 按 FEDIAF 通用标准直接进入配比一口气跑完。
    4. 含健康/功能需求 → 按共享 `recipe-plan` 规范执行：先用 `kb_catalog(topic)` 导航并读全章结构；本地查不到再走 `academic_web_search` + `academic_web_read` 学术联网并附可点击真实 `sourceUrl`；若学术界无硬性定量标准，允许提交 0 条数值约束 + 清晰非数值选材与管理原则，绝不硬套干粮缺乏症数值。
  - `recipe-plan/SKILL.md` adds:
    - 区分商业干粮参考区间（如蛋白 25–30% DM）与高肉鲜食正常宏量结构（常 35–55% DM）；
    - 读教材某一章先看全章目录/结构再读，避免漏掉后半章（如皮肤病章的抗炎脂肪酸）；
    - 区分「营养方案非数值约束」与「选材阶段差异化偏好」；
    - 微量元素干物质约束一律使用 `PER_KG_DM`（禁止对 `mg/ug/IU` 用 `PERCENT_DM`）；
    - 本地查不到时调用 `academic_web_search` + `academic_web_read` 并如实标注 `sourceType: 'ACADEMIC_WEB'` 与真实 `sourceUrl`。
  - `recipe-food-stage/SKILL.md` & `recipe-supplement-stage/SKILL.md` add:
    - 产品线新建配比前先调 `read_catalog_ingredient_stats` 作柔性差异化参考，并对关键主蛋白/内脏/碳水/油脂调用 `read_nutrition_profile` 核查真实营养档案与缺项情况，同时兼顾产品体验（如浅色毛发红胡子慎用强染色香料）；
    - 产品线全新配比结束调用 `finish` 时，必须在对话中单列清晰的「选材思路与差异化说明」板块（主蛋白部位定位、避开的高频与取舍理由、各食材角色）+「补剂配齐与全项评估结果」。

- [ ] **Step 1: Write failing tests in `skill-loader.spec.ts`**

```ts
it('loads both recipe-plan and recipe-catalog-planning for CATALOG PLAN phase', () => {
  const text = loadSkillsForPhase('PLAN', 'CATALOG');
  expect(text).toContain('# recipe-plan');
  expect(text).toContain('# recipe-catalog-planning');
});

it('does not rely on removed recipe-catalog-starter skill', () => {
  const text = loadSkillsForPhase('PLAN', 'CATALOG');
  expect(text).not.toContain('propose_catalog_starter');
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd backend && npx jest tests/application/recipe-designer/skill-loader.spec.ts`
Expected: FAIL.

- [ ] **Step 3: Update `skill-loader.ts`, `prompt.ts`, and all Skill Markdown files; remove `recipe-catalog-starter/SKILL.md`**

- Update `skill-loader.ts` (note: clear/export reset helper if needed for tests) so `PLAN + CATALOG` loads `['recipe-plan', 'recipe-catalog-planning']`.
- Create `backend/skills/recipe-catalog-planning/SKILL.md`, delete `backend/skills/recipe-catalog-starter/SKILL.md`, and update `recipe-plan`, `recipe-food-stage`, `recipe-supplement-stage`, `prompt.ts` (`flowSystemLine('CATALOG')` & `phaseSystemLine`).

- [ ] **Step 4: Run test to verify it passes**

Run: `cd backend && npx jest tests/application/recipe-designer/skill-loader.spec.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
cd /Users/zhaochen/Documents/SevenKitchen/.worktrees/20261210-catalog-ai-flow-rebuild
bash scripts/session.sh commit -m "feat(recipe-agent): 统一产品线与定制线 Skills 架构并补齐知识检索与选材思路引导"
```

---

### Task 8: 前端交互升级与端到端全量验证

**Files:**
- Modify: `admin-web/src/utils/recipeDesigner/planConstraints.ts`
- Modify: `admin-web/src/api/recipeDesigner.ts`
- Modify: `admin-web/src/views/RecipeDesigner/components/RecipeAgentDrawer.vue`
- Modify: `admin-web/src/views/RecipeDesigner/Editor.vue`
- Test: `admin-web/src/utils/recipeDesigner/planConstraints.spec.ts`
- Test: `admin-web/src/views/RecipeDesigner/catalogStarterUi.regression.spec.ts`
- Test: `admin-web/src/views/RecipeDesigner/recipeAgentDrawer.regression.spec.ts`

**Interfaces:**
- Consumes: Task 1 (`PER_KG_DM`), Task 5 (`sourceType`, `sourceUrl` on `AgentPlanConstraint` & `AgentPlanNonNutrient`), Task 6 (`set_series_taxonomy`, `read_catalog_gap_analysis`, `start_routine_catalog_design`).
- Produces:
  - `planConstraints.ts`: `PLAN_UNIT_LABELS['PER_KG_DM'] = '每千克干物质'`, `formatPlanRange` outputs `100–200 mg`, `formatPlanConstraintBadge` outputs `100–200 mg/kg 干物质`.
  - `RecipeAgentDrawer.vue`:
    1. 未设需求分类的空白系列空态卡提供主按钮 **「✦ 让 AI 分析产品线空白并推荐定位」**（发送指令让 AI 扫描货架空白给立项建议并代挂分类）+ 次按钮「手动设置分类」。
    2. 已带需求分类的空白系列空态卡文案更新：常规主食为 **「✦ 体检定位并按 FEDIAF 标准开配」**，含健康需求为 **「✦ 体检定位并制定营养方案」**（不再提“起手差异化食材卡片”）。
    3. 标准 `plan` 方案卡（含未确认与展开后的已确认态）的每一条数值约束与非数值约束「依据」列全部升级为可点击按钮打开双板块依据详情弹窗，并在行内与弹窗内区分显示 **`本地知识库`** / **`学术联网`** / **`人工指定`** 标签；当 `sourceUrl` 存在时，在依据详情弹窗内展示可直接点击的新窗口外部验证链接（`target="_blank" rel="noopener noreferrer"`）。
    4. 当检测到 `set_series_taxonomy` 工具执行成功或 `effectiveTaxonomyLinks` 发生变化时，向 `Editor.vue` emit `'taxonomy-changed'` 触发右侧 `CatalogSeriesInsightPanel.vue` 自动刷新。
    5. 当约束带有下限低于 FEDIAF 常规维持基准提示时，在方案卡行内展示轻提示标签（如「下限低于常规维持基准，请确认临床适应症」）；执行记录折叠区为新增工具 `academic_web_search` / `academic_web_read` / `read_catalog_gap_analysis` / `set_series_taxonomy` / `start_routine_catalog_design` 展示清晰的中文步骤摘要。
    6. 保留对历史遗留 `SELECT` 会话起手卡的只读兼容渲染。

- [ ] **Step 1: Write failing frontend unit & regression tests**

Update `admin-web/src/utils/recipeDesigner/planConstraints.spec.ts` and `admin-web/src/views/RecipeDesigner/catalogStarterUi.regression.spec.ts`:
- Assert `formatPlanRange(100, 200, 'PER_KG_DM', 'mg') === '100–200 mg'`, `planUnitLabel('PER_KG_DM') === '每千克干物质'`, `formatPlanConstraintBadge(...) === '100–200 mg/kg 干物质'`.
- Assert blank catalog series without taxonomy shows「✦ 让 AI 分析产品线空白并推荐定位」button.
- Assert standard `plan` card renders clickable basis buttons for both numeric and non-numeric constraints, renders「学术联网」tag, and renders clickable `<a href="..." target="_blank" rel="noopener noreferrer">` inside the basis detail dialog when `sourceUrl` is present.
- Assert `RecipeAgentDrawer` emits `taxonomy-changed` when `effectiveTaxonomyLinks` updates after AI calls `set_series_taxonomy`.

- [ ] **Step 2: Run frontend tests to verify they fail**

Run: `cd admin-web && npx vitest run src/utils/recipeDesigner/planConstraints.spec.ts src/views/RecipeDesigner/catalogStarterUi.regression.spec.ts src/views/RecipeDesigner/recipeAgentDrawer.regression.spec.ts`
Expected: FAIL.

- [ ] **Step 3: Implement frontend changes in `planConstraints.ts`, `recipeDesigner.ts`, `RecipeAgentDrawer.vue`, and `Editor.vue`**

- Update TypeScript interfaces in `admin-web/src/api/recipeDesigner.ts` (`sourceType?: 'KB' | 'ACADEMIC_WEB' | 'USER_SPECIFIED'`, `sourceUrl?: string` on constraints & non-nutrient constraints; add `PER_KG_DM`).
- Update `planConstraints.ts`, `RecipeAgentDrawer.vue`, and `Editor.vue` (listen `@taxonomy-changed` to call `catalogInsightRef.value?.reload()` or refresh series shelf context).

- [ ] **Step 4: Run full verification across backend & admin-web**

1. Frontend tests & production build:
   - `cd admin-web && npx vitest run src/utils/recipeDesigner/planConstraints.spec.ts src/views/RecipeDesigner/`
   - `cd admin-web && npm run build`
2. Backend typecheck & test suite (do NOT run `npm run build` in backend while local dev server may be running; use `npx tsc --noEmit`!):
   - `cd backend && npx tsc --noEmit`
   - `cd backend && npm test`
   - (If any baseline test fails, cross-check against clean `origin/main` per multi-session rule #5 before concluding.)

- [ ] **Step 5: Commit**

```bash
cd /Users/zhaochen/Documents/SevenKitchen/.worktrees/20261210-catalog-ai-flow-rebuild
bash scripts/session.sh commit -m "feat(admin-web): 升级产品线空白分析开场、标准方案卡可点击学术链接与 PER_KG_DM 展示"
```

---

## Rollout & Production Verification Checklist (Executed at the End of Implementation)

- [ ] 在工位内完成全部单测、后端 `npx tsc --noEmit` 与 `admin-web` `npm run build` 验证。
- [ ] 执行一次只读巡检脚本核查生产库是否存在历史 `PERCENT_DM + mg/ug/IU` 的异常 10 倍旧会话记录并记录结果。
- [ ] 通过 `bash scripts/session.sh finish` 与 `bash scripts/session.sh merge` 走门禁合并到 `origin/main`。
- [ ] 按项目部署规范分别部署后端（`bash backend/scripts/remote_deploy_v2.sh`）与后台前端（`bash /Users/zhaochen/Documents/SevenKitchen/deploy-admin-web.sh`），并向老板汇报上线提交号与实测验收结果（不涉及小程序，无需上传体验版）。
