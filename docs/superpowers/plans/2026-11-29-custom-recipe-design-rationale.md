# 定制食谱「设计思路」与卖点清理 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 让定制食谱在交付页展示一段由 Agent 撰写、老板在上线检查里审核修改的「设计思路」，同时把定制线的「一句话卖点」从交付页、后台表单与 AI 设计流程里清理干净。

**Architecture:** 设计思路作为独立字段 `designRationale` 存在设计草稿上；入仓时复制到私密 `Recipe`，交付时冻结进交付快照。生成由一个一次性模型调用服务完成（读档案、健康记录、已确认的营养方案与选材），Agent 在 `finish` 前自动触发一次。后台在上线检查的「订单展示」里读写；小程序交付页按段落渲染。

**Tech Stack:** NestJS + Prisma/PostgreSQL（backend）；Vue 3 + Element Plus（admin-web）；uni-app / 微信小程序（miniapp）；Jest + Vitest。

**Spec:** `docs/superpowers/specs/2026-11-29-custom-recipe-design-rationale-design.md`

## Global Constraints

- 新字段：`DesignRecipe.designRationale`、`Recipe.designRationale`，`String? @db.Text`，列名 `design_rationale`；只增可空列，不回填、不删旧数据。
- 展示资料上限：`designRationale` 最多 **2000** 字；生成结果要求 **150~2000** 字。
- 快照键：`DeliveryContentSnapshot.recipe.designRationale?: string | null`；老快照没有该键时按 `null` 处理。
- 上线检查：`DESIGN_RATIONALE_MISSING` 是 **warning（提醒）**，不是 blocker；ORDER 专属。
- 生成用途：`RECIPE_DESIGN_RATIONALE`；未配置时允许回退到任意已启用的 DeepSeek。
- 疾病名与过敏史**允许**出现在设计思路里；以下"功效宣称"禁止：治疗 / 治愈 / 疗效 / 药效 / 处方 / 预防 / 改善 / 增强免疫 / 提高免疫力 / 抗炎 / 消炎 / 排毒 / 护肝 / 护肾 / 低敏 / 脱敏 / 药物 / 用药 / 吃药。
- 产品线（CATALOG）的卖点、系列发布、`selling_point` 列与历史数据都不动；定制线只是不再写、不再展示。
- 不新增 npm 依赖；所有面向用户的文案用中文；不直接操作数据库，只走 Prisma migration。
- 代码只在工位 `.worktrees/20261129-design-rationale`（分支 `task/20261129-design-rationale`）里改与提交。

## Review Focus

- AI 输出命中功效词（如"改善""护肾"）→ 重试一次后拒绝，不落库、不静默放行。
- 手工设计、没有 Agent 会话（`plan`/`selection` 为空）→ 仍能生成，不报错。
- 老交付快照有 `sellingPoint`、没有 `designRationale` → 交付页不渲染任何顶部文案块，也不报错。
- Agent 在配方还没定稿（上线检查还有**配方相关**阻断）时调用 `finish` → 不自动写；修好后再次 `finish` 才写。只有封面 / 标题等展示项没填不算阻断。
- 生成读的是服务器上已保存的草稿：编辑器里有未保存修改时，生成结果不包含那些修改（UI 要提示先保存）。
- 空文本 / 只有单换行 / 多余空行 → 小程序分段正常，不出现空段落。
- 非 ORDER 草稿或没有绑定爱犬 → 生成接口 400，不写库。

---

### Task 1: 数据模型与交付链路

**Files:**
- Modify: `backend/prisma/schema.prisma`（`DesignRecipe` 约 4684 行、`Recipe` 约 696 行）
- Create: `backend/prisma/migrations/20261129090000_add_design_rationale/migration.sql`
- Modify: `backend/src/domain/custom-recipe/custom-recipe.delivery.ts`（`SnapshotRecipe` / `BuildSnapshotInput` / `buildDeliverySnapshot`）
- Modify: `backend/src/application/custom-recipe/custom-recipe-delivery.service.ts`（`buildSnapshot` 的入参类型与调用）
- Modify: `backend/src/application/recipe-designer/recipe-designer.service.ts`（`createOrUpdatePrivateRecipeSnapshot` 的 `baseData`、`createRevisionDraft`）
- Test: `backend/tests/domain/custom-recipe/custom-recipe-delivery-snapshot.spec.ts`

**Interfaces:**
- Produces: `SnapshotRecipe.designRationale?: string | null`；`BuildSnapshotInput.recipe.designRationale?: string | null`；`Recipe.designRationale: string | null`；`DesignRecipe.designRationale: string | null`。
- Consumes: 无（本任务最先做）。

- [ ] **Step 1: 写失败测试**

在 `custom-recipe-delivery-snapshot.spec.ts` 的 `input()` 里给 `recipe` 加
`designRationale: '档案里记录豆豆体重偏高，所以配方以低脂为主。'`；把
`Object.keys(snapshot.recipe)` 的期望列表加上 `'designRationale'`；再新增：

```ts
it('★ 设计思路随快照冻结；老输入没有该字段时为 null', () => {
  const snapshot = buildDeliverySnapshot(input());
  expect(snapshot.recipe.designRationale).toBe(
    '档案里记录豆豆体重偏高，所以配方以低脂为主。',
  );

  const legacy = buildDeliverySnapshot(
    input({ recipe: { ...input().recipe, designRationale: undefined } }),
  );
  expect(legacy.recipe.designRationale).toBeNull();
});
```

- [ ] **Step 2: 跑测试确认失败**

Run（在 `backend/`）：`npx jest tests/domain/custom-recipe/custom-recipe-delivery-snapshot.spec.ts`
Expected: FAIL —— `designRationale` 不在 `SnapshotRecipe` 类型 / 快照键列表里。

- [ ] **Step 3: 加字段与迁移**

`schema.prisma`：

```prisma
model DesignRecipe {
  /// 面向顾客的「设计思路」（订单绑定设计专用；产品线不使用）
  designRationale String? @map("design_rationale") @db.Text
}

model Recipe {
  /// 交付页「设计思路」；由订单设计草稿在入仓时复制
  designRationale String? @map("design_rationale") @db.Text
}
```

新建迁移目录，`migration.sql`：

```sql
ALTER TABLE "design_recipe" ADD COLUMN "design_rationale" TEXT;
ALTER TABLE "recipe" ADD COLUMN "design_rationale" TEXT;
```

Run：`npx prisma validate` → `The schema at prisma/schema.prisma is valid`；
`npx prisma generate` → `Generated Prisma Client`。

- [ ] **Step 4: 贯通快照与入仓**

- `custom-recipe.delivery.ts`：`SnapshotRecipe` 加可选字段；`BuildSnapshotInput.recipe` 加可选字段；`buildDeliverySnapshot` 的 `recipe` 对象里写
  `designRationale: input.recipe.designRationale ?? null`。
- `custom-recipe-delivery.service.ts`：`buildSnapshot` 的 `input.recipe` 类型加
  `designRationale: string | null`；调用 `buildDeliverySnapshot` 时传
  `designRationale: input.recipe.designRationale ?? null`。
- `recipe-designer.service.ts` 的 `createOrUpdatePrivateRecipeSnapshot`：
  `baseData` 加 `designRationale: draft.designRationale ?? null`。
- 同文件 `createRevisionDraft` 的 `designRecipe.create({ data: ... })` 加
  `designRationale: source.designRationale`。

- [ ] **Step 5: 跑测试确认通过**

Run：`npx jest tests/domain/custom-recipe/custom-recipe-delivery-snapshot.spec.ts`
Expected: PASS；再跑 `npx tsc --noEmit`，无新增报错。

- [ ] **Step 6: 提交**

在工位根目录（`/Users/zhaochen/Documents/SevenKitchen/.worktrees/20261129-design-rationale`）执行：

```bash
bash scripts/session.sh commit -m "feat(custom-recipe): 交付快照与私密食谱携带设计思路（含设计稿与计划）" \
  docs/superpowers/specs/2026-11-29-custom-recipe-design-rationale-design.md \
  docs/superpowers/plans/2026-11-29-custom-recipe-design-rationale.md \
  backend/prisma/schema.prisma \
  backend/prisma/migrations/20261129090000_add_design_rationale \
  backend/src/domain/custom-recipe/custom-recipe.delivery.ts \
  backend/src/application/custom-recipe/custom-recipe-delivery.service.ts \
  backend/src/application/recipe-designer/recipe-designer.service.ts \
  backend/tests/domain/custom-recipe/custom-recipe-delivery-snapshot.spec.ts
```

---

### Task 2: 上线检查提醒与展示资料读写

**Files:**
- Modify: `backend/src/domain/recipe-designer/launch-readiness.ts`
- Modify: `backend/src/application/recipe-designer/recipe-designer.service.ts`
- Modify: `backend/src/interfaces/dto/recipe-designer/recipe-designer.dto.ts`
- Modify: `admin-web/src/types/recipeDesigner.ts`
- Modify: `admin-web/src/utils/recipeDesigner/presentation.ts`
- Modify: `admin-web/src/utils/recipeDesigner/launchReadiness.ts`
- Test: `backend/tests/domain/recipe-designer/launch-readiness-branch.spec.ts`
- Test: `backend/tests/application/recipe-designer/presentation.spec.ts`
- Test: `admin-web/src/utils/recipeDesigner/presentation.spec.ts`

**Interfaces:**
- Produces: `LaunchReadinessPresentationInput.designRationale?`；
  `LaunchReadinessWarningCode` 增加 `'DESIGN_RATIONALE_MISSING'`；
  `RECIPE_PRESENTATION_LIMITS.designRationale = 2000`；
  `UpdateRecipeDesignPresentationDto.designRationale?: string | null`；
  `DraftPresentationSnapshot.designRationale: string | null`；
  `RecipePresentationForm.designRationale: string`。
- Consumes: Task 1 的 `designRationale` 列。

- [ ] **Step 1: 写失败测试（后端门槛）**

在 `launch-readiness-branch.spec.ts` 加：

```ts
it('ORDER 没写设计思路 → 提醒，不阻断', () => {
  const readiness = buildDraftLaunchReadiness(
    baseInput({
      designMode: 'ORDER',
      requirePresentation: true,
      presentation: { ...VALID_PRESENTATION, designRationale: null },
      order: VALID_ORDER,
    }),
  );
  expect(readiness.ready).toBe(true);
  expect(readiness.warnings).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ code: 'DESIGN_RATIONALE_MISSING', field: 'designRationale' }),
    ]),
  );
});

it('ORDER 写了设计思路 → 不再提醒；CATALOG 不出现该提醒', () => {
  const order = buildDraftLaunchReadiness(
    baseInput({
      designMode: 'ORDER',
      requirePresentation: true,
      presentation: { ...VALID_PRESENTATION, designRationale: '档案里记录……' },
      order: VALID_ORDER,
    }),
  );
  expect(order.warnings.map((i) => i.code)).not.toContain('DESIGN_RATIONALE_MISSING');

  const catalog = buildDraftLaunchReadiness(
    baseInput({ presentation: { ...VALID_PRESENTATION, designRationale: null } }),
  );
  expect(catalog.warnings.map((i) => i.code)).not.toContain('DESIGN_RATIONALE_MISSING');
});
```

Run：`npx jest tests/domain/recipe-designer/launch-readiness-branch.spec.ts`
Expected: FAIL（未知 warning code / 字段）。

- [ ] **Step 2: 实现后端门槛**

- `launch-readiness.ts`：`LaunchReadinessWarningCode` 加
  `| 'DESIGN_RATIONALE_MISSING'`；`LaunchReadinessPresentationInput` 加
  `designRationale?: string | null`。
- `buildDraftLaunchReadiness` 在 ORDER 分支（`isOrderDesign` 为 true 时）追加：

```ts
if (!normalizeText(presentation.designRationale)) {
  warnings.push({
    code: 'DESIGN_RATIONALE_MISSING',
    scope: 'PRESENTATION',
    message: '还没写设计思路：顾客在交付页会看不到这段说明',
    field: 'designRationale',
  });
}
```

- `recipe-designer.service.ts` 的 `evaluateDraftLaunchReadiness`，`presentation` 入参补
  `designRationale: draft.designRationale ?? null`。

Run：`npx jest tests/domain/recipe-designer/launch-readiness-branch.spec.ts` → PASS。

- [ ] **Step 3: 写失败测试（展示资料 PATCH）**

在 `backend/tests/application/recipe-designer/presentation.spec.ts` 加两个用例
（`presentationSnapshot()` 辅助函数要接受 `designRationale`）：

```ts
it('保存设计思路并写回快照', async () => {
  prisma.designRecipe.update.mockResolvedValue(
    presentationSnapshot({ designRationale: '档案里记录……' }),
  );

  await (service as any).updateDraftPresentation(
    'draft-1',
    { designRationale: '档案里记录……' },
    STAFF_ACCESS,
  );

  expect(prisma.designRecipe.update).toHaveBeenCalledWith(
    expect.objectContaining({
      data: expect.objectContaining({ designRationale: '档案里记录……' }),
    }),
  );
});

it('设计思路超过 2000 字拒绝', async () => {
  await expect(
    (service as any).updateDraftPresentation(
      'draft-1',
      { designRationale: '写'.repeat(2001) },
      STAFF_ACCESS,
    ),
  ).rejects.toThrow('设计思路不能超过2000个字符');
});
```

Run：`npx jest tests/application/recipe-designer/presentation.spec.ts`
Expected: FAIL。

- [ ] **Step 4: 实现展示资料读写**

- `RECIPE_PRESENTATION_LIMITS` 加 `designRationale: 2000`。
- `UpdateRecipeDesignPresentationDto` 加
  `@IsOptional() @IsString() @MaxLength(RECIPE_PRESENTATION_LIMITS.designRationale) designRationale?: string | null;`
- `validateDraftPresentation` 加超长判断，提示 `设计思路不能超过2000个字符`。
- `updateDraftPresentation` 处理 `dto.designRationale !== undefined` → `data.designRationale`。
- `DRAFT_PRESENTATION_SELECT` 加 `designRationale: true`；
  `toDraftPresentationSnapshot` 的入参/返回加 `designRationale`（`?? null`）。

Run：`npx jest tests/application/recipe-designer/presentation.spec.ts` → PASS。

- [ ] **Step 5: 写失败测试（admin 纯函数）**

在 `admin-web/src/utils/recipeDesigner/presentation.spec.ts` 加：表单空值含
`designRationale: ''`；`buildPresentationForm({ designRationale: '  x  ' })` 得到
`'x'`；`buildPresentationPatch` 只在变化时带该键、清空时给 `null`；
`RECIPE_PRESENTATION_LIMITS.designRationale === 2000`。

Run（在 `admin-web/`）：`npx vitest run src/utils/recipeDesigner/presentation.spec.ts`
Expected: FAIL。

- [ ] **Step 6: 实现 admin 类型与纯函数**

- `admin-web/src/types/recipeDesigner.ts`：`LaunchReadinessWarningCode` 加
  `'DESIGN_RATIONALE_MISSING'`；`DesignRecipeDraftDetail`、`UpdateDraftPresentationPayload`、
  `DraftPresentationSnapshot` 各加 `designRationale`（详情/入参可空，快照为 `string | null`）。
- `presentation.ts`：`RECIPE_PRESENTATION_LIMITS.designRationale = 2000`；
  `RecipePresentationForm` 加 `designRationale: string`；`emptyPresentationForm`、
  `buildPresentationForm`、`clonePresentationForm`、`buildPresentationPatch` 全部带上；
  `assignTextPatch` 的 key 联合类型加 `'designRationale'`。
- `launchReadiness.ts` 的 `LAUNCH_READINESS_FIELD_LABELS` 加
  `designRationale: '设计思路'`。
- `admin-web/src/views/RecipeDesigner/presentation.regression.spec.ts`：在
  `DesignRecipeDraftDetail` / `UpdateDraftPresentationPayload` 的字段断言列表里加
  `'designRationale?: string | null'`。

Run：`npx vitest run src/utils/recipeDesigner/presentation.spec.ts` → PASS。

- [ ] **Step 7: 提交**

在工位根目录执行：

```bash
bash scripts/session.sh commit -m "feat(designer): 上线检查提醒与设计思路展示字段" \
  backend/src/domain/recipe-designer/launch-readiness.ts \
  backend/src/application/recipe-designer/recipe-designer.service.ts \
  backend/src/interfaces/dto/recipe-designer/recipe-designer.dto.ts \
  backend/tests/domain/recipe-designer/launch-readiness-branch.spec.ts \
  backend/tests/application/recipe-designer/presentation.spec.ts \
  admin-web/src/types/recipeDesigner.ts \
  admin-web/src/utils/recipeDesigner/presentation.ts \
  admin-web/src/utils/recipeDesigner/presentation.spec.ts \
  admin-web/src/utils/recipeDesigner/launchReadiness.ts \
  admin-web/src/views/RecipeDesigner/presentation.regression.spec.ts
```

---

### Task 3: 设计思路生成服务

**Files:**
- Create: `backend/src/application/recipe-designer/recipe-design-rationale.service.ts`
- Modify: `backend/src/application/recipe-designer/recipe-designer.service.ts`（只把 `RecipeDesignerAccessInput` 改成 `export type`）
- Test: `backend/tests/application/recipe-designer/recipe-design-rationale.service.spec.ts`

**Interfaces:**
- Produces:
  - `RECIPE_DESIGN_RATIONALE_PURPOSE = 'RECIPE_DESIGN_RATIONALE'`
  - `DESIGN_RATIONALE_MIN_LENGTH = 150` / `DESIGN_RATIONALE_MAX_LENGTH = 2000`
  - `DESIGN_RATIONALE_FORBIDDEN_CLAIMS: string[]`
  - `scanDesignRationaleClaims(text: string): string[]`
  - `shouldAutoWriteDesignRationale(input: { designMode?: string | null; existing?: string | null; blockerCount: number }): boolean`
  - `buildDesignRationaleSystemPrompt(): string`
  - `generateForDraft(draftId: string, access: RecipeDesignerAccessInput): Promise<{ designRationale: string; provider: string }>`
- Consumes: Task 1 的字段；`RecipeDesignerService.getDraft/getDogDesignInsight/evaluateDraftLaunchReadiness`；`PrismaService`；`AgentProviderConfigService`；`callDeepSeekJson`。

- [ ] **Step 1: 写失败测试**

新建 spec，`jest.mock` 掉 `src/application/recipe-designer/deepseek-chat` 的
`callDeepSeekJson`（照 `recipe-naming.service.spec.ts` 的写法）。覆盖：

```ts
it('返回模型写的设计思路并 trim', async () => { /* callDeepSeekJson → { rationale: '  …  ' } */ });
it('太短时重试一次，第二次合格就用第二版', async () => { /* 两次 mock */ });
it('两次都命中功效词 → 拒绝，报出命中词', async () => { /* '改善' */ });
it('没有已确认的 plan/selection 也能生成（plan/selection 传 null）', async () => { /* prisma 返回 [] */ });
it('CATALOG 草稿直接拒绝，不调用模型', async () => { /* series.designMode: 'CATALOG' */ });
it('没有绑定爱犬 → 拒绝', async () => { /* customerDogId: null */ });
it('shouldAutoWriteDesignRationale：ORDER + 空 + 0 阻断才 true', () => { /* 四个断言 */ });
```

Run：`npx jest tests/application/recipe-designer/recipe-design-rationale.service.spec.ts`
Expected: FAIL（模块不存在）。

- [ ] **Step 2: 实现服务**

先把 `recipe-designer.service.ts` 的
`type RecipeDesignerAccessInput = ...` 改成 `export type ...`（新服务要复用这个访问类型）。

构造：`constructor(prisma: PrismaService, designer: RecipeDesignerService, providerConfig: AgentProviderConfigService)`。

`generateForDraft` 流程：

1. `const draft = await this.designer.getDraft(draftId, access) as any;`
   `designMode = String(draft.series?.designMode ?? '').toUpperCase()`；
   非 `'ORDER'` → `throw new BadRequestException('只有订单定制的食谱才有设计思路')`。
2. `dogId = String(draft.customerDogId ?? '').trim()`；为空 →
   `throw new BadRequestException('这张订单没有绑定爱犬，无法生成设计思路')`。
3. `const insight = await this.designer.getDogDesignInsight(dogId, access, undefined, draftId);`
4. 取最近 5 条会话：
   `this.prisma.recipeDesignAgentSession.findMany({ where: { designRecipeId: draftId }, orderBy: { startedAt: 'desc' }, take: 5, select: { plan: true, selection: true } })`；
   选第一条 `plan` 与 `selection` 都非空的对象（`plan as AgentNutritionPlan`、
   `selection as AgentSelection`），否则为 `null`。
   再按草稿 `series.orderId` 查**本单**问卷（`customRecipeOrder.findFirst`，
   不带 `status: CANCELLED`）；`series.order_id` 存的是
   `custom_recipe_order.id`（内部 uuid，不是对外 `CR...` 订单号），
   所以 where 用 `id` 而不是 `orderId`；查不到时回退 `insight.customRecipeOrder`。
5. `const { assessment } = await this.designer.evaluateDraftLaunchReadiness(draft);`
6. 组 payload（只挑字段，不整包透传 insight）：

```ts
{
  task: 'write_design_rationale',
  dog: { name, breedName, ageMonths, weightKg, bcsScore, lifeStageLabel, isNeutered, activityLevel },
  // currentOrder = 按 series.orderId（内部 uuid）查到的本单问卷；查不到时回退 insight.customRecipeOrder
  ownerInput: currentOrder ? { targetGoal, needsHealthManagement, allergies,
    allergyText, medicalConditions, stomachConditions, preferredIngredients,
    dislikedIngredients, additionalNotes, currentFoodMain, changeReasons } : null,
  health: { structuredAllergies, allergyDetail, medicalHistory,
    latestMedicalRecord: { visitDate, diagnosis, status, chiefComplaint } | null,
    latestCheckupRecord: { checkupDate, checkupType, findings } | null },
  plan: plan ? { summary, rationale, constraints: constraints.map(({label,min,max,unit,basis,source}) => ({...})), nonNutrient } : null,
  selection: selection ? { summary, items: items.map(({name,reason,foodCategory}) => ({...})), skippedCategories } : null,
  recipe: { nutritionStandard, energyDensityKcalPerKg,
    foodItems: draft.items.filter((item) => item.ingredient?.type !== 'SUPPLEMENT')
      .map((item) => ({ name: item.ingredient?.name || item.nutritionFood?.displayNameZh || item.nutritionFood?.name,
        ratioPercent: item.ratioPercent, weightG: item.weightG })),
    supplementTargets: draft.items.filter((item) => item.nutrientTargetKey)
      .map((item) => ({ nutrient: item.nutrientTargetKey, value: item.nutrientTargetValue })),
    assessment: assessment ? { overallStatus, deficientCount, excessCount, missingDataCount } : null },
}
```

7. 配置：`getEnabledDeepSeekRuntimeConfig({ purpose: RECIPE_DESIGN_RATIONALE_PURPOSE, fallbackToAnyPurpose: true })`。
8. 调用 `callDeepSeekJson({ ..., systemPrompt: buildDesignRationaleSystemPrompt(), temperature: 0.5, userPayload })`。
9. 规范化：`String(parsed.rationale ?? '').replace(/\r\n?/g, '\n').trim()`。
10. 校验：长度 150~2000；`scanDesignRationaleClaims` 为空。
11. 不合格且是第一次 → 再调用一次，`userPayload` 追加
    `revision: { reasons }`；第二次仍不合格 →
    `throw new BadRequestException('设计思路生成失败：' + reasons.join('；'))`。
12. 返回 `{ designRationale, provider: config.provider }`。

系统提示词（逐字使用）：

```
你是宠物鲜食工作室的营养师，正在给一位定制食谱的顾客写「设计思路」。

写作对象：狗狗的主人。他付了定制费，想知道我们是怎么根据他家狗的档案与健康记录，把这份食谱配出来的。

只使用下面提供的资料，不要编造任何数字、病史或食材：
- 狗狗档案与健康记录（dog / ownerInput / health）
- 设计过程中确认的营养方案（plan）与选材清单（selection）
- 最终配方与评估结果（recipe）

写作要求：
1. 300~600 个汉字，3~5 段，段落之间空一行；不要用 Markdown 标题、列表或表情。
2. 第一段：从档案出发——它的年龄/体重/体况/生活阶段，以及档案里记录的健康情况与过敏。疾病与过敏可以按档案原话写（那是主人自己提供的记录），但必须写成"档案里记录……，所以我们在配方上……"，不要写成我们的诊断或功效承诺。
3. 第二段：营养方案怎么定——依据哪个标准（如 FEDIAF 2025）、能量密度与关键比例（蛋白/脂肪等）为什么这样定。
4. 第三段：食材为什么选这些——每类食材承担什么角色；因为过敏/忌口/肠胃避开了什么。
5. 第四段（可并入第三段）：做了哪些取舍、这份食谱能提供什么、每天大概怎么喂。
6. 禁止出现：治疗、治愈、疗效、药效、处方、预防、改善、增强免疫、提高免疫力、抗炎、消炎、排毒、护肝、护肾、低敏、脱敏、药物、用药、吃药。
7. 不要出现内部工作语言：约束、评估目标、Table III-3a、dataStatus、"待确认"、库内缺档案。
8. 讲"这份里有什么"时以最终配方为准，不要把没进配方的食材写进去；方案与配方不一致时按配方写。
9. 如果资料里没有 plan/selection，不要写"我们确认过方案"，只按档案和最终配方解释。

输出 JSON：{ "rationale": "第一段\n\n第二段\n\n第三段" }
```

`shouldAutoWriteDesignRationale`：

```ts
export function shouldAutoWriteDesignRationale(input: {
  designMode?: string | null;
  existing?: string | null;
  blockerCount: number;
}): boolean {
  return (
    String(input.designMode ?? '').toUpperCase() === 'ORDER' &&
    !String(input.existing ?? '').trim() &&
    input.blockerCount === 0
  );
}
```

- [ ] **Step 3: 跑测试**

Run：`npx jest tests/application/recipe-designer/recipe-design-rationale.service.spec.ts`
Expected: PASS。

- [ ] **Step 4: 提交**

在工位根目录执行：

```bash
bash scripts/session.sh commit -m "feat(designer): 生成定制食谱设计思路的服务" \
  backend/src/application/recipe-designer/recipe-design-rationale.service.ts \
  backend/src/application/recipe-designer/recipe-designer.service.ts \
  backend/tests/application/recipe-designer/recipe-design-rationale.service.spec.ts
```

---

### Task 4: 生成接口与 Agent 收尾自动写

**Files:**
- Modify: `backend/src/interfaces/controllers/recipe-designer.controller.ts`
- Modify: `backend/src/app.module.ts`
- Modify: `backend/src/application/recipe-designer/agent/recipe-agent.service.ts`
- Modify: `backend/src/application/recipe-designer/recipe-design-rationale.service.ts`（新增 `countRecipeBlockers` 门槛）
- Modify: `backend/tests/interfaces/controllers/recipe-designer.controller.spec.ts`
- Modify: `backend/tests/application/recipe-designer/recipe-design-rationale.service.spec.ts`
- Modify: `admin-web/src/api/recipeDesigner.ts`
- Modify: `admin-web/src/constants/agentPurposes.ts`

**Interfaces:**
- Consumes: `RecipeDesignRationaleService.generateForDraft` / `shouldAutoWriteDesignRationale`（Task 3）。
- Produces: `POST /api/v1/recipe-designer/drafts/:id/design-rationale` →
  `{ designRationale: string; provider: string }`；admin API
  `generateDesignRationale(draftId: string)`；
  `countRecipeBlockers(blockers): number`（只数配方相关阻断）。

- [ ] **Step 1: 注册服务与接口**

- `app.module.ts`：`import { RecipeDesignRationaleService } from './application/recipe-designer/recipe-design-rationale.service';`，加进 `providers`（与 `RecipeDesignerService` 同组）。
- `recipe-designer.controller.ts` 构造函数加
  `private readonly designRationaleService: RecipeDesignRationaleService`；
  在 `@Patch('drafts/:id/presentation')` 之后加：

```ts
@Post('drafts/:id/design-rationale')
@ApiOperation({ summary: '生成定制食谱设计思路（只生成，不落库）' })
async generateDesignRationale(
  @Param('id') id: string,
  @CurrentUser() user: RequestUser,
): Promise<ApiResponseDto<any>> {
  const result = await this.designRationaleService.generateForDraft(
    id,
    toRecipeDesignerAccessContext(user),
  );
  return ApiResponseDto.success(result);
}
```

> 访问对象的转换必须用同文件的 `toRecipeDesignerAccessContext(user)`，
> 响应必须包 `ApiResponseDto.success`——与 `updateDraftPresentation` 完全一致。

- [ ] **Step 2: Agent 收尾自动写**

`recipe-agent.service.ts`：

- 构造函数加 `private readonly designRationale: RecipeDesignRationaleService`。
- `run()` 里、`for (const call of calls)` 内，在 `let outcome: ToolOutcome;` 之前加：

```ts
if (call.function.name === 'finish') {
  await this.ensureDesignRationale(draftId, actor, flow);
}
```

- `recipe-design-rationale.service.ts` 新增导出（门槛只数配方相关阻断）：

```ts
export function countRecipeBlockers(
  blockers: ReadonlyArray<{ scope?: string | null }> | null | undefined,
): number {
  return (Array.isArray(blockers) ? blockers : []).filter(
    (blocker) => String(blocker?.scope ?? '').toUpperCase() !== 'PRESENTATION',
  ).length;
}
```

> 为什么必须排除 `PRESENTATION`：ORDER 的上线检查**永远**要求封面图（常常还要求
> 封面标题），而 Agent 传不了封面图。拿整份 `blockers` 当门槛，正常订单流程里
> 设计思路永远不会被自动写，与 spec §7.1 / §5.3 冲突。缺 `scope` 的老数据按真阻断算。

- 新增私有方法（放在 `run` 附近）：

```ts
private async ensureDesignRationale(
  draftId: string,
  actor: RecipeAgentActor,
  flow: RecipeDesignFlow,
): Promise<void> {
  if (flow !== 'ORDER') return;
  try {
    const access = this.accessFor(actor);
    const draft = (await this.designer.getDraft(draftId, access)) as any;
    if (!shouldAutoWriteDesignRationale({
      designMode: draft.series?.designMode,
      existing: draft.designRationale,
      blockerCount: 0,
    })) {
      return;
    }
    const readiness = await this.designer.getDraftLaunchReadiness(draftId, access);
    if (!shouldAutoWriteDesignRationale({
      designMode: draft.series?.designMode,
      existing: draft.designRationale,
      blockerCount: countRecipeBlockers(readiness.blockers),
    })) {
      return;
    }
    const result = await this.designRationale.generateForDraft(draftId, access);
    await this.designer.updateDraftPresentation(
      draftId,
      { designRationale: result.designRationale },
      access,
    );
  } catch (error) {
    this.logger.warn(
      `[agent] 设计思路自动生成失败：${(error as Error)?.message ?? String(error)}`,
    );
  }
}
```

> 第一次 `shouldAutoWrite...` 只是省一次 readiness 计算；真正决定是否写的是
> 第二次（带 `countRecipeBlockers(readiness.blockers)`，即只看配方相关阻断，
> 封面 / 标题等展示项不算——Agent 传不了封面图）。失败只记日志，绝不让 `finish` 失败。

- [ ] **Step 3: 注册 admin API 与用途**

- `admin-web/src/api/recipeDesigner.ts` 加：

```ts
generateDesignRationale: (
  draftId: string,
): Promise<{ designRationale: string; provider: string }> =>
  api.post(`/recipe-designer/drafts/${draftId}/design-rationale`, {}),
```

（用该文件现有的 `api` 封装，它会自动解包 `ApiResponseDto`。）

- `admin-web/src/constants/agentPurposes.ts` 在 `RECIPE_COPYWRITING` 后加：

```ts
{
  purpose: 'RECIPE_DESIGN_RATIONALE',
  label: '定制食谱设计思路',
  description: '为订单定制食谱写面向顾客的设计依据说明（参考档案、健康记录、营养方案与选材）',
  defaultModel: 'deepseek-flash',
},
```

- [ ] **Step 4: 控制器测试**

`recipe-designer.controller.spec.ts` 的 `Test.createTestingModule` 里补
`{ provide: RecipeDesignRationaleService, useValue: { generateForDraft: jest.fn() } }`，
并加一条用例：调用 `controller.generateDesignRationale('draft-1', user)`，
断言转发了 `toRecipeDesignerAccessContext(user)` 的形状、返回
`ApiResponseDto` 包装（`{ code: 0, data: ... }`）。

Run（`backend/`）：`npx jest tests/interfaces/controllers/recipe-designer.controller.spec.ts`

- [ ] **Step 5: 验证**

Run（`backend/`）：`npx tsc --noEmit` → 无报错；
Run（`admin-web/`）：`npx vue-tsc -b --force` → 无报错。
（生成逻辑的服务测试已在 Task 3 覆盖；本任务是接线。）

- [ ] **Step 6: 提交**

在工位根目录执行：

```bash
bash scripts/session.sh commit -m "feat(designer): 设计思路生成接口与 Agent 收尾自动写" \
  backend/src/interfaces/controllers/recipe-designer.controller.ts \
  backend/src/app.module.ts \
  backend/src/application/recipe-designer/agent/recipe-agent.service.ts \
  backend/src/application/recipe-designer/recipe-design-rationale.service.ts \
  backend/tests/interfaces/controllers/recipe-designer.controller.spec.ts \
  backend/tests/application/recipe-designer/recipe-design-rationale.service.spec.ts \
  admin-web/src/api/recipeDesigner.ts \
  admin-web/src/constants/agentPurposes.ts \
  docs/superpowers/specs/2026-11-29-custom-recipe-design-rationale-design.md \
  docs/superpowers/plans/2026-11-29-custom-recipe-design-rationale.md
```

---

### Task 5: 上线检查面板（设计思路与预览）

**Files:**
- Modify: `admin-web/src/views/RecipeDesigner/components/PresentationPanel.vue`
- Modify: `admin-web/src/utils/recipeDesigner/presentation.ts`（`splitRationaleParagraphs`）
- Modify: `admin-web/src/utils/recipeDesigner/presentation.spec.ts`
- Test: `admin-web/src/views/RecipeDesigner/presentation.regression.spec.ts`

**Interfaces:**
- Consumes: `generateDesignRationale`（Task 4）；`RecipePresentationForm.designRationale`（Task 2）。
- Produces: `splitRationaleParagraphs(text: string | null | undefined): string[]`。

- [ ] **Step 1: 写失败测试**

`presentation.spec.ts` 加：

```ts
it('设计思路按空行分段；只有单换行时按行分；空文本返回空数组', () => {
  expect(splitRationaleParagraphs('第一段\n\n第二段')).toEqual(['第一段', '第二段']);
  expect(splitRationaleParagraphs('第一段\n第二段')).toEqual(['第一段', '第二段']);
  expect(splitRationaleParagraphs('  \n\n ')).toEqual([]);
});
```

`presentation.regression.spec.ts` 加：

```ts
it('订单展示含设计思路、AI 重写按钮与顾客视角预览', () => {
  const panel = clean(panelSource);
  expect(panel).toContain('设计思路');
  expect(panel).toContain('designRationale');
  expect(panel).toContain('generateDesignRationale');
  expect(panel).toContain('rationalePreview');
  expect(panel).toContain('顾客会在交付页看到这段说明');
});
```

Run：`npx vitest run src/utils/recipeDesigner/presentation.spec.ts src/views/RecipeDesigner/presentation.regression.spec.ts`
Expected: FAIL。

- [ ] **Step 2: 实现**

`presentation.ts`：

```ts
export function splitRationaleParagraphs(value: string | null | undefined): string[] {
  const normalized = String(value ?? '').replace(/\r\n?/g, '\n').trim()
  if (!normalized) return []
  const blocks = normalized.split(/\n{2,}/).map((part) => part.trim()).filter(Boolean)
  if (blocks.length > 1) return blocks
  return normalized.split(/\n/).map((part) => part.trim()).filter(Boolean)
}
```

`PresentationPanel.vue`（ORDER 分支，封面标题之后）：

- 标签 `设计思路`，`el-input type="textarea" :rows="10" :maxlength="RECIPE_PRESENTATION_LIMITS.designRationale" show-word-limit`；
- 提示 `顾客会在交付页看到这段说明。`；
- 按钮 `让 Agent 撰写`（空）/ `让 Agent 重写`（有内容），`loading="generating"`；
- 有内容时点击先 `ElMessageBox.confirm('重写会覆盖当前内容，继续？', ...)`；
- 文本域下方 `rationalePreview` 段落预览，标题 `顾客会看到`。

脚本：

```ts
const generating = ref(false)
const rationalePreview = computed(() => splitRationaleParagraphs(form.designRationale))

async function generateRationale(): Promise<void> {
  if (!props.draftId || generating.value) return
  if (form.designRationale.trim()) {
    await ElMessageBox.confirm('重写会覆盖当前内容，继续？', '让 Agent 重写', {
      type: 'warning',
      confirmButtonText: '重写',
      cancelButtonText: '取消'
    })
  }
  generating.value = true
  try {
    const result = await recipeDesignerApi.generateDesignRationale(props.draftId)
    form.designRationale = result.designRationale
    ElMessage.success('已生成，确认后点「保存展示资料」')
  } finally {
    generating.value = false
  }
}
```

保存成功后 `draft.value` 的更新补 `designRationale: submitted.designRationale || null`。

- [ ] **Step 3: 跑测试与构建**

Run：`npx vitest run src/utils/recipeDesigner/presentation.spec.ts src/views/RecipeDesigner/presentation.regression.spec.ts` → PASS。
Run：`npx vue-tsc -b --force` → 无报错。

- [ ] **Step 4: 提交**

在工位根目录执行：

```bash
bash scripts/session.sh commit -m "feat(admin): 上线检查里撰写与预览设计思路" \
  admin-web/src/views/RecipeDesigner/components/PresentationPanel.vue \
  admin-web/src/utils/recipeDesigner/presentation.ts \
  admin-web/src/utils/recipeDesigner/presentation.spec.ts \
  admin-web/src/views/RecipeDesigner/presentation.regression.spec.ts
```

---

### Task 6: 清除定制线的卖点写入与展示

**Files:**
- Modify: `backend/src/application/recipe-designer/agent/tools.ts`
- Modify: `backend/src/application/recipe-designer/agent/prompt.ts`
- Modify: `backend/src/application/recipe-designer/agent/phase-policy.ts`
- Modify: `backend/src/application/recipe-designer/agent/recipe-agent.service.ts`
- Modify: `backend/src/application/recipe-designer/agent/draft-port.ts`
- Modify: `backend/skills/recipe-design/SKILL.md`
- Modify: `backend/src/application/recipe-designer/recipe-designer.service.ts`
- Modify: `admin-web/src/views/Recipes/RecipeForm.vue`
- Test: `backend/tests/application/recipe-designer/phase-policy.spec.ts`
- Test: `backend/tests/application/recipe-designer/draft-port-write-copy.spec.ts`
- Test: `admin-web/src/views/Recipes/recipeFormReadonly.regression.spec.ts`

**Interfaces:**
- Produces: `flowSystemLine(flow: 'ORDER' | 'CATALOG'): string | null`；
  `RecipeDraftPort` 构造第 4 参 `designMode: 'ORDER' | 'CATALOG' = 'CATALOG'`；
  `toolsForPhase('DESIGN','ORDER')` 的 `write_copy` 不含 `sellingPoint`。
- Consumes: 无（独立清理）。

- [ ] **Step 1: 写失败测试**

`phase-policy.spec.ts`：

```ts
it('ORDER 的 write_copy 不提供卖点，CATALOG 仍提供', () => {
  const order = toolsForPhase('DESIGN', 'ORDER').find((t) => t.function.name === 'write_copy')!;
  const catalog = toolsForPhase('DESIGN', 'CATALOG').find((t) => t.function.name === 'write_copy')!;
  expect(Object.keys(order.function.parameters.properties)).not.toContain('sellingPoint');
  expect(Object.keys(catalog.function.parameters.properties)).toContain('sellingPoint');
  expect(order.function.description).toContain('不写');
});
```

`draft-port-write-copy.spec.ts`：

```ts
it('ORDER 草稿忽略 sellingPoint，不写库', async () => {
  const { port, designer } = createPort(); // 加参数：new RecipeDraftPort(..., 'draft-1', 'ORDER')
  const changed = await port.writeCopy({ sellingPoint: '含鸡肉，日常维持' });
  expect(changed).toEqual([]);
  expect(designer.updateDraftPresentation).not.toHaveBeenCalled();
});
```

`recipeFormReadonly.regression.spec.ts`：

```ts
it('定制食谱表单不显示卖点与 AI 文案入口', () => {
  const form = clean(source);
  expect(form).toContain('isPrivateCustomRecipe');
  expect(form).toContain('v-if="!isPrivateCustomRecipe"');
});
```

Run：对应 `npx jest ...` / `npx vitest run ...`，Expected: FAIL。

- [ ] **Step 2: 实现 Agent 侧**

- `tools.ts`：把现有 `write_copy` 定义抽成 `const WRITE_COPY_TOOL`；新增
  `const WRITE_COPY_ORDER_TOOL`（同结构，但 `description` 写"写名称、封面标题和描述。配方定了再写；订单设计不写一句话卖点。"，`parameters.properties` 去掉 `sellingPoint`）。`AGENT_TOOLS` 里放 `WRITE_COPY_TOOL`。
- `phase-policy.ts` 的 `toolsForPhase`：filter 之后，若 `flow === 'ORDER'`，把
  `write_copy` 替换成 `WRITE_COPY_ORDER_TOOL`。
- `prompt.ts` 加：

```ts
export function flowSystemLine(flow: 'ORDER' | 'CATALOG'): string | null {
  if (flow !== 'ORDER') return null;
  return '这是订单定制食谱：顾客端只展示「设计思路」，不写一句话卖点；设计思路由系统在完成时生成，不要用 write_copy 写卖点。';
}
```

- `recipe-agent.service.ts`：构造 `RecipeDraftPort` 时把 `flow` 作为第 4 参传入；
  `buildMessages(sessionId, currentMessage, phase, flow)` 增加第 4 参，唯一的调用点
  （`run` 里 `let messages = await this.buildMessages(...)`）传 `flow`；在
  `loadSkillsForPhase(phase)` 之后 push `flowSystemLine(flow)`（非空时）。
- `draft-port.ts`：构造函数第 4 参 `designMode: 'ORDER' | 'CATALOG' = 'CATALOG'`；
  `writeCopy` 开头把 `sellingPoint` 按模式过滤：

```ts
const sellingPoint = this.designMode === 'ORDER' ? undefined : patch.sellingPoint;
const hits = scanForbiddenClaims(patch.name, patch.coverTitle, sellingPoint, patch.description);
...
if (sellingPoint) { ...写并 push '卖点'... }
```

- `SKILL.md` 第 6 步改成：
  `6. 配方稳定后再用 \`write_copy\` 写展示文案：产品线写名称/封面标题/卖点/描述；订单设计不写卖点，只写名称/封面标题/描述。`

- [ ] **Step 3: 实现入仓与后台表单**

- `recipe-designer.service.ts` 的 `createOrUpdatePrivateRecipeSnapshot`：
  `const isOrderDesign = draft.series?.designMode === RecipeDesignMode.ORDER;`
  `sellingPoint: isOrderDesign ? null : draft.sellingPoint ?? null,`
- `RecipeForm.vue`：加
  `const isPrivateCustomRecipe = computed(() => form.status === RecipeStatus.PRIVATE_CUSTOM)`；
  把「一句话卖点」`el-form-item` 整块（含 AI 按钮）包上
  `v-if="!isPrivateCustomRecipe"`。

- [ ] **Step 4: 跑测试**

Run：
`npx jest tests/application/recipe-designer/phase-policy.spec.ts tests/application/recipe-designer/draft-port-write-copy.spec.ts`
`npx vitest run src/views/Recipes/recipeFormReadonly.regression.spec.ts`（admin-web）
Expected: PASS。

- [ ] **Step 5: 提交**

在工位根目录执行：

```bash
bash scripts/session.sh commit -m "refactor(designer): 定制线不再撰写与复制一句话卖点" \
  backend/src/application/recipe-designer/agent/tools.ts \
  backend/src/application/recipe-designer/agent/prompt.ts \
  backend/src/application/recipe-designer/agent/phase-policy.ts \
  backend/src/application/recipe-designer/agent/recipe-agent.service.ts \
  backend/src/application/recipe-designer/agent/draft-port.ts \
  backend/src/application/recipe-designer/recipe-designer.service.ts \
  backend/skills/recipe-design/SKILL.md \
  backend/tests/application/recipe-designer/phase-policy.spec.ts \
  backend/tests/application/recipe-designer/draft-port-write-copy.spec.ts \
  admin-web/src/views/Recipes/RecipeForm.vue \
  admin-web/src/views/Recipes/recipeFormReadonly.regression.spec.ts
```

---

### Task 7: 小程序交付页

**Files:**
- Modify: `miniapp/src/api/custom-recipe.ts`
- Create: `miniapp/src/utils/design-rationale.ts`
- Test: `miniapp/src/utils/design-rationale.spec.ts`
- Modify: `miniapp/src/pages/custom-recipe/delivery.vue`
- Test: `miniapp/src/pages/custom-recipe/delivery.regression.spec.ts`

**Interfaces:**
- Consumes: 快照 `content.recipe.designRationale`（Task 1）。
- Produces: `splitDesignRationale(value: string | null | undefined): string[]`。

- [ ] **Step 1: 写失败测试（分段工具）**

```ts
import { describe, expect, it } from 'vitest'
import { splitDesignRationale } from './design-rationale'

describe('splitDesignRationale', () => {
  it('按空行分段，去掉首尾空白', () => {
    expect(splitDesignRationale(' 第一段 \n\n 第二段 ')).toEqual(['第一段', '第二段'])
  })
  it('没有空行时按单换行分', () => {
    expect(splitDesignRationale('第一段\n第二段')).toEqual(['第一段', '第二段'])
  })
  it('空值 / 纯空白返回空数组', () => {
    expect(splitDesignRationale('')).toEqual([])
    expect(splitDesignRationale(null)).toEqual([])
    expect(splitDesignRationale(' \n\n ')).toEqual([])
  })
})
```

Run（`miniapp/`）：`npx vitest run src/utils/design-rationale.spec.ts`
Expected: FAIL。

- [ ] **Step 2: 实现分段工具**

```ts
export function splitDesignRationale(value: string | null | undefined): string[] {
  const normalized = String(value ?? '').replace(/\r\n?/g, '\n').trim()
  if (!normalized) return []
  const blocks = normalized.split(/\n{2,}/).map((part) => part.trim()).filter(Boolean)
  if (blocks.length > 1) return blocks
  return normalized.split(/\n/).map((part) => part.trim()).filter(Boolean)
}
```

Run：`npx vitest run src/utils/design-rationale.spec.ts` → PASS。

- [ ] **Step 3: 写失败测试（页面）**

`delivery.regression.spec.ts` 加：

```ts
it('★ 交付页展示设计思路，且不再出现一句话卖点', () => {
  expect(template).toContain('设计思路')
  expect(template).toContain('rationaleParagraphs')
  expect(source).toContain('splitDesignRationale')
  expect(source).toContain('designRationale')
  expect(template).not.toContain('sellingPoint')
  expect(template).not.toContain('oneline')
})
```

Run：`npx vitest run src/pages/custom-recipe/delivery.regression.spec.ts`
Expected: FAIL。

- [ ] **Step 4: 实现页面**

- `miniapp/src/api/custom-recipe.ts` 的 `DeliveryContent.recipe` 加
  `designRationale?: string | null`。
- `delivery.vue`：
  - 删除 `oneline` 模板块、`sellingPointOpen`、`sellingPointText` 与 `.oneline*` 样式；
  - `import { splitDesignRationale } from '@/utils/design-rationale'`；
  - `const rationaleParagraphs = computed(() => splitDesignRationale(content.value.recipe.designRationale))`；
  - 在原 `oneline` 的位置（封面 / batch-note 之后、`NutritionStandardBanner` 之前）加：

```html
<view v-if="rationaleParagraphs.length" class="section design-rationale">
  <view class="section-title">设计思路</view>
  <view class="design-rationale__body">
    <text
      v-for="(paragraph, index) in rationaleParagraphs"
      :key="index"
      class="design-rationale__para"
    >{{ paragraph }}</text>
  </view>
</view>
```

  - 在样式文件末尾（第二套暖色主题之后）加：

```css
.design-rationale__body {
  display: flex;
  flex-direction: column;
  gap: 18rpx;
}

.design-rationale__para {
  font-size: 27rpx;
  line-height: 1.75;
  color: #3f3222;
  white-space: pre-wrap;
}
```

- [ ] **Step 5: 跑测试与构建**

Run：`npx vitest run src/utils/design-rationale.spec.ts src/pages/custom-recipe/delivery.regression.spec.ts` → PASS。
Run：`npm run build:mp-weixin` → 构建成功，产物在 `miniapp/dist/build/mp-weixin`。

- [ ] **Step 6: 提交**

在工位根目录执行：

```bash
bash scripts/session.sh commit -m "feat(miniapp): 交付页展示设计思路并移除定制卖点" \
  miniapp/src/api/custom-recipe.ts \
  miniapp/src/utils/design-rationale.ts \
  miniapp/src/utils/design-rationale.spec.ts \
  miniapp/src/pages/custom-recipe/delivery.vue \
  miniapp/src/pages/custom-recipe/delivery.regression.spec.ts
```

---

### Task 8: 全量验证、迁移与发布

**Files:** 无新增；验证与发布。

- [ ] **Step 1: 后端自检**

```bash
cd backend
npx prisma validate
npx prisma generate
npx tsc --noEmit
npx jest tests/domain/custom-recipe/custom-recipe-delivery-snapshot.spec.ts \
  tests/domain/recipe-designer/launch-readiness-branch.spec.ts \
  tests/application/recipe-designer/presentation.spec.ts \
  tests/application/recipe-designer/recipe-design-rationale.service.spec.ts \
  tests/application/recipe-designer/phase-policy.spec.ts \
  tests/application/recipe-designer/draft-port-write-copy.spec.ts
```

Expected: 全绿。再跑一次 `npm test`；若基线本来有红，先记录与本次无关的红项。

- [ ] **Step 2: admin-web 自检**

```bash
cd admin-web
npm run test
npm run build
```

Expected: 测试通过、`vue-tsc` + `vite build` 成功。

- [ ] **Step 3: miniapp 自检**

```bash
cd miniapp
npx vitest run src/utils/design-rationale.spec.ts \
  src/pages/custom-recipe/delivery.regression.spec.ts
npm run build:mp-weixin
```

Expected: 测试通过、构建成功。

- [ ] **Step 4: 本地迁移（拿门禁）**

在工位根目录执行（迁移用**工位里的** schema 与迁移文件，数据库是共用的）：

```bash
cd /Users/zhaochen/Documents/SevenKitchen/.worktrees/20261129-design-rationale
bash scripts/gate.sh status
cd backend
npx prisma migrate deploy
```

Expected: `Applying migration 20261129090000_add_design_rationale` 或
`No pending migrations`；不出现 schema drift 报错。

- [ ] **Step 5: 提交、合并、部署**

```bash
cd /Users/zhaochen/Documents/SevenKitchen/.worktrees/20261129-design-rationale
bash scripts/session.sh finish
bash scripts/session.sh merge
```

合并后：

```bash
cd /Users/zhaochen/Documents/SevenKitchen
bash backend/scripts/remote_deploy_v2.sh   # 脚本会自己比对上次部署提交，没改动会跳过
bash deploy-admin-web.sh
bash scripts/upload-trial.sh "定制食谱交付页新增设计思路，移除定制线卖点"
```

- [ ] **Step 6: 回归检查**

- 生产后台打开一张订单设计 → 上线检查 → 订单展示，能看到「设计思路」输入框与「让 Agent 撰写」；
- 已交付的老订单交付页不再显示旧卖点、不报错；
- 新交付的订单交付页显示「设计思路」并分段；
- 产品线食谱的卖点与系列发布不受影响。

- [ ] **Step 7: 汇报**

向老板报告：部署了哪个提交、体验版版本号；小程序用「微信开发者工具」打开
`miniapp/dist/build/mp-weixin`（正式构建）；不要同步到统一预览目录，除非老板明确要求。

## Self-Review

- **Spec coverage:** 数据模型/快照（Task 1）、上线提醒与展示读写（Task 2）、生成（Task 3）、接口与 Agent 收尾（Task 4）、后台审核 UI（Task 5）、卖点清理（Task 6）、小程序（Task 7）、验证发布（Task 8）。设计稿 1~13 节均有落点。
- **Review Focus 对应测试：** 功效词（Task 3）、无 plan/selection（Task 3）、老快照（Task 1/7）、finish 有配方相关阻断（Task 3 `shouldAutoWrite...` + Task 4 `countRecipeBlockers` 接线）、未保存草稿（Task 5 提示文案 + 生成读服务器版本，服务层自然如此）、分段（Task 5/7）、非 ORDER/无爱犬（Task 3）。
- **类型一致性：** `designRationale` 在 `SnapshotRecipe`、`LaunchReadinessPresentationInput`、`DraftPresentationSnapshot`、`RecipePresentationForm` 均为 `string | null`（表单为空串），命名一致。
- **比例：** 计划只写接口、断言与关键实现；组件模板只给插入位置与结构，不逐行转录。
