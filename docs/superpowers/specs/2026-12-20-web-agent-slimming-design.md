# 设计方案：Web 端双内置 Agent 三步精简与外部 Agent 能力解耦

- **日期**：2026-12-20
- **状态**：Step 1、Step 2、Step 3 已全部实施完成（历史表只读保留，两套内嵌对话 Agent 壳已下线，外部 Agent 经官方 API 与结构化后台页面运作）
- **拟落盘路径**（经审批后在独立工位提交）：`docs/superpowers/specs/2026-12-20-web-agent-slimming-design.md`
- **涉及模块**：`backend`、`admin-web`、`docs`、`.agents/skills`（不涉及 `miniapp`）
- **协作与部署约束**：遵循主工作区只读原则；三步按独立工位 / 独立 PR 顺序合并，每一步均可独立上线、独立回滚，互不捆绑。

---

## 0. 给老板的业务总览（非技术视角）

### 我们要解决什么问题
当食谱设计和原料建档的工作流交回给外部 Agent（Antigravity / Codex）后，Web 后台里现有的两套内置对话 Agent 存在四个实际痛点：
1. **抢页面与误触冲突**：食谱编辑页打开就自动弹出右侧 AI 对话抽屉，挡住狗狗档案；外部 Agent 误点按钮会触发内置 AI 在后台覆盖草稿。
2. **指令说明书撞车**：后台里存着 10 多份给内置 AI 看的同名指令文档和过时改造文档，容易误导外部 Agent 照旧规矩办事。
3. **好能力绑在内置流程里**：病犬专属的“定制营养目标覆盖”目前只能挂在内置 AI 对话记录里；食材建档的 12 项校验与“一次写齐食材 + 采购规格 + 营养档案”能力绑在繁琐的多轮对话草稿里；补剂草稿被严格锁死为“创建人私有”，人和外部 Agent 账号不同时互相看不到草稿。
4. **维护负担大且存在隐蔽借用**：两套内置对话编排合计近 4 万行冗余代码；同时，若干保留功能（食谱起名、补剂识图与链接抓取、封面生成）暗中依赖了内置 Agent 的密钥配置或底层文件，不能粗暴一刀切删除。

### 三步推进路线图

```mermaid
flowchart LR
  S1["第一步：立刻止血（1-2天）<br/>默认收起抽屉 + 停静默会话拉取<br/>防误触按钮 + 归档干扰文档"]
  S2["第二步：能力解耦（3-5天）<br/>病犬目标上移草稿 + 食材直通建档<br/>补剂草稿共享 + 密钥迁移 + 补剂求解"]
  S3["第三步：彻底减负（稳定运行后）<br/>抽离共享资产 + 下线对话壳（~3.7万行）<br/>历史表只读留档、合规凭证无损保留"]
  S1 -->|"外部 Agent 实战验证 1-2 周"| S2 -->|"确认无回退需求"| S3
```

---

## 1. 目标 / 非目标 / 反目标

### 1.1 目标（Goals）
- **G1 零干扰操作环境**：外部 Agent 通过浏览器或后台接口操作食谱设计与原料建档时，不再被自动弹出的内置 AI 面板遮挡、不再产生无意义的会话查询与误触覆盖、不再被过时内部指令误导。
- **G2 保留并开放全部确定性核心资产**：营养计算、AAFCO/FEDIAF 评估、病犬定制营养目标覆盖、补剂自动求解、上架合规门禁、7 大营养库检索与多源合并、12 项食材校验 + 原子入库、补剂 8 分区校验 + 7 项入库后体检，全部无损保留并对外部 Agent 友好开放。
- **G3 零破坏、零停机迁移**：不破坏单点 AI 小工具（起名、封面图、卖点文案、设计思路、制作步骤）、不破坏采购/报销/快递底单/体检报告识别、不破坏已发布的历史食谱和历史定制单报告。
- **G4 分步可验证、每步可回滚**：Step 1、Step 2、Step 3 各自形成闭环交付与可验证验收标准。

### 1.2 非目标（Non-Goals）
- **不删除或重构**所有独立单点 AI 辅助工具（`recipe-naming`、`recipe-copywriting`、`recipe-design-rationale`、`recipe-production-steps`、`recipe-cover-*`、`recipe-order-wrapup`、`recipe-catalog-wrapup`、`WrapupAgentConfigDrawer`）。
- **不删除**公共 AI 配置中心（`AgentConfig`、`AgentProviderConfig`、`AgentPromptConfig`、`RecipeCoverConfig`）及采购/报销/快递/体检等无关 AI 功能。
- **不纳入**「营养治理工作台」的候选审核流程改造（仅在 Step 2C 清理 `AgentConfig` 中不起作用的空壳展示项 `NUTRITION_REVIEW`）。
- **不在本次三步内物理 DROP 历史 Agent 数据库表**，保持只读留档以备查账与历史草稿兼容。
- **不修改 `miniapp/` 任何代码**。
- **不在 Step 2 暴露 `knowledge-v3` 的公开 Web 界面**（后端模块保留作为底座，供未来 `HEALTH_ANALYSIS_V3` 或需要真页码查库时按需复用）。

### 1.3 反目标（Anti-Goals — 发生即视为失败）
- **AG0（安全红线，老板明确要求）**：允许外部 Agent（Antigravity / Codex）绕过后台官方 API 直接读写生产/业务数据库。**所有食谱设计、病犬目标设置、补剂求解、食材与补剂建档写入，一律必须经由后台受权 API 执行**（经由权限守卫、业务校验门禁、事务锁与审计日志统一落库）。
- **AG1**：清理「食谱设计」或「原料录入」AI 密钥配置导致**补剂标签识图、电商链接抓取、食谱起名、封面图生成**报错中断。
- **AG2**：拆除 `recipe-designer/agent/` 或 `ingredient-creation/` 对话层导致**封面视觉提示词生成（`deepseek-tools-chat.ts`）**、**食谱分类统计（`catalog-port.ts`）**、**结构化食材表单（`draftReview.ts` / `staleBundle.ts`）**或**合规禁药检查（`medication.ts`）**编译或运行失败。
- **AG3**：Step 1 过早删除 `backend/skills/recipe-*/SKILL.md` 导致后端 6 个既有单元测试红灯。
- **AG4**：外部 Agent 绕开内置食材 Agent 走直通建档时，丢失防重名（含 `brand/productModel = NULL`）、忌口标签、合规配料表名、初始采购规格/成本价、营养档案自动 `VERIFIED` 等任一项数据完整性底线。
- **AG5**：历史处方食谱草稿（方案仍保存在旧 `RecipeDesignAgentSession.plan` 中）在升级或发起修订版本（Revision）后丢失临床加严目标，导致评估或 C 端营养报告退回普通健康犬标准。

---

## 2. 第一步设计：立刻止血（零风险消除外部 Agent 干扰）

**定位**：仅改前端默认行为与文档归档，**零数据库变更、零后端逻辑删改、单次 revert 即可 1 分钟回滚**。

### 2.1 食谱编辑页取消自动弹出、停静默拉取、防误触
1. **`admin-web/src/views/RecipeDesigner/Editor.vue`**：
   - 删除 `loadDraft()` 中 `ORDER` 模式无条件自动打开逻辑（L2195–L2197）。
   - 删除 `CATALOG` 模式首次加载无条件自动打开逻辑（L2831–L2841），仅保留 `rightInsightCollapsed.value = false`，让右侧默认展开展示「狗狗档案 / 系列洞察」。
   - **保留手动点击工具栏「AI 食谱设计」按钮打开的能力**（`toggleAgentDrawer()`）及显式 `?autoOpenAgent=1` 参数兼容，确保 Step 1 过渡期内人工仍可手动唤起。
2. **`admin-web/src/views/RecipeDesigner/components/CatalogPanoramaView.vue`**：
   - 移除 `handleCreateWithTaxonomy`（L404–L406）创建新系列/草稿跳转时默认拼接的 `?autoOpenAgent=1`，直接进入编辑页默认展示「系列洞察」。
3. **`admin-web/src/views/RecipeDesigner/components/CatalogSeriesInsightPanel.vue`**：
   - **停止抽屉关闭时的静默会话请求**（L1101–L1110）：将 `shouldFetchSession` 收紧为仅在传入 `agentDrawerOpen === true` 时才拉取 `getAgentSession`，彻底消除打开任意产品线草稿就默默调 Agent 接口的现象（修复红队 P1-1）。
   - **调整复制按钮视觉主次并加二次确认**（L324–L347）：页面上已同时存在 `copy-only-btn` 与 `copy-and-ai-adjust-btn`。将「仅复制到本阶段」（`copy-only-btn`）升为主按钮（`type="primary"`）；将「复制并让 AI 按本阶段微调」（`copy-and-ai-adjust-btn`）降为次要按钮并加 `ElMessageBox.confirm` 二次确认，防止浏览器外部 Agent 误触直接唤醒 DeepSeek 写草稿（修复红队 P2-3）。
4. **同步更新前端回归测试（4 份）**：
   - `admin-web/src/views/RecipeDesigner/seriesPositioningUx.regression.spec.ts`（含 L281–L306 按钮交互断言与 L403–L413 自动打开断言）
   - `admin-web/src/views/RecipeDesigner/catalogStarterUi.regression.spec.ts`
   - `admin-web/src/views/RecipeDesigner/catalogPanorama.spec.ts`
   - `admin-web/src/views/RecipeDesigner/catalogOverhaul.regression.spec.ts`
   - 新增断言：打开 `ORDER` / `CATALOG` 草稿默认 `agentDrawerVisible === false`、`rightActiveTab === 'insight'` 且不触发 `getAgentSession`。

### 2.2 原料建档入口轻量止血
- **`admin-web/src/views/Ingredients/index.vue`**：保留现有 `AI 添加原料` 入口路由，支持 `/ingredients/ai-agent?line=SUPPLEMENT` 直达补剂草稿页（跳过路线选择门），不破坏现有补剂建档工作流。

### 2.3 消除文档与指令撞车（防外部 Agent 读串规矩）
1. **保留 `backend/skills/` 至 Step 3（不破坏 6 个后端单测和 `copy-skills.js`）**，但在新建 `backend/skills/README.md` 及 `.agents/skills/README.md` 醒目标注：`backend/skills/` 仅是即将退场的内置 DeepSeek Agent 运行时提示词，**外部 Agent（Antigravity / Codex / OpenCode / DSH）严禁将其作为操作技能读取或执行**。
2. **精确标注 4 份 Dec 14 规格状态**（修复红队 P2-2）：
   - 标为 **`已停用 / 随内置食谱 Agent 退场规划归档（2026-12-20），不再施工`**：
     - `docs/superpowers/specs/2026-12-14-recipe-agent-academic-web-fulltext-design.md`
     - `docs/superpowers/specs/2026-12-14-recipe-agent-plan-grounding-audit-design.md`
   - 标为 **`已落地（C 端合规出口与 medication.ts 禁药红线保留生效；内置 Agent 提示词部分将随 Step 3 退场移除）`**：
     - `docs/superpowers/specs/2026-12-14-recipe-agent-medication-c-end-isolation-design.md`
   - 标为 **`暂缓（视外部 Agent 是否需要后端真页码查库再决定是否重启）`**：
     - `docs/superpowers/specs/2026-12-14-kb-v3-toc-enrichment-design.md`
3. **修正过时的活文档描述**：
   - `docs/README.md`：更新 `2026-11-20-supplement-ai-three-steps-design.md`（标注形态建议与比价已迁至 `.agents/skills/supplement-product-selection`）与 `docs/ai-ingredient-food-line.md`（标注正在向非对话直通建档演进），清理失效的 `docs/_archive/...` 断链。
   - `docs/05_API_Specs.md`（L88）：将 `/admin/ingredient-supplement-agent` 描述更正为“补剂标签双图识别”。
   - `docs/07_Core_Architecture.md`（L122）：注明 `recipe-agent` 与 `ingredient-creation` 对话层进入退场周期，保留其确定性引擎与校验层。

---

## 3. 第二步设计：核心能力解耦（把高价值资产独立交付给外部 Agent）

Step 2 包含 **4 个独立子模块（2A / 2B / 2C / 2D）**，可拆成 2–4 个独立工位顺序或并行施工。

---

### 3.1 子模块 2A：病犬“定制营养目标覆盖”从内置 Agent 解耦到食谱草稿

#### 数据模型变更（Prisma Migration）
在 `backend/prisma/schema.prisma` 的 `model DesignRecipe` 新增 **3 个独立字段**（不用 JSON 内部塞 `{ cleared: true }` 哨兵，保持字段类型纯粹，修复红队 P1-2 与 Builder #1）：
- `clinicalPlanJson Json? @map("clinical_plan_json")`
- `clinicalPlanUpdatedAt DateTime? @map("clinical_plan_updated_at")`
- `clinicalPlanClearedAt DateTime? @map("clinical_plan_cleared_at")`

#### `clinicalPlanJson` 权威结构（严格对齐现有领域与前端契约，修复红队 P0-1）
直接沿用现有 `AgentNutritionPlan` 权威字段名，确保 `plan-target-overrides.ts`、`plan-safety-validator.ts`、`planConstraints.ts`、`DogInsightPanel.vue`、`CatalogSeriesInsightPanel.vue`、`recipe-design-rationale.service.ts` **零适配、100% 兼容**：
- `summary: string`
- `rationale: string`
- `constraints: ClinicalNutrientConstraint[]` —— **与现有 `AgentPlanConstraint` 完全同构**：
  - 必填：`key: string`、`label: string`、`min: number | null`、`max: number | null`、`unit: string`、`hard: boolean`
  - 可选：`nutrientUnit?: string`、`sourceType?: 'USER_SPECIFIED' | 'LITERATURE' | 'CLINICAL_SYNTHESIS'`（保留 `'USER_SPECIFIED'` 以维持 `plan-safety-validator.ts:221` 定制单上限豁免语义）、`establishmentBasis?: string`、`conclusionBasis?: string`、`sourceReference?: string`、`sourceQuote?: string`、`sourceQuoteZh?: string`、`sourceUrl?: string`、`valueSourceGrade?: string`
- `nonNutrient: ClinicalNonNutrientConstraint[]` —— **与现有 `AgentPlanNonNutrientConstraint` 完全同构**：
  - 结构化对象 `{ key: string, label: string, value: string, unit?: string, note?: string, hard: boolean, ... }`（不再用 `string[]`）
- 附带来源元数据：`planSource: 'EXTERNAL_AGENT' | 'HUMAN' | 'INHERITED' | 'LEGACY_AGENT'`、`updatedBy: string`、`confirmedAt: string`

#### 共享规则抽离（从 `agent/` 搬至稳定目录，修复红队 P0-4）
在 Step 2A 将以下 4 个纯领域/校验文件移出 `backend/src/application/recipe-designer/agent/` 到 `backend/src/application/recipe-designer/clinical-plan/`（原路径保留 re-export 直至 Step 3 删除）：
1. `clinical-plan.types.ts`（同时导出 `AgentNutritionPlan`、`AgentPlanConstraint`、`AgentPlanNonNutrientConstraint` 以及 `recipe-design-rationale.service.ts` 所需的 `AgentSelection`）
2. `plan-target-overrides.ts`（`findMatchingFediafTargets`、`buildPlanTargetOverrides`、`mergePlanAndWorkingTargetOverrides`）
3. `plan-safety-validator.ts`（`validatePlanConstraintsAgainstFediaf` —— **关键改造**：将原抛出的 `AgentToolError` 替换为标准领域异常 / 返回 `{ errors, warnings }`，由控制器转为 HTTP 400）
4. `medication.ts`（`isMedicationItem` 等合规禁药红线校验，确保写入 `clinicalPlanJson.nonNutrient` 时持续阻断兽医处方药指令）

#### 三态读取解析与全生命周期继承规则（修复红队 P1-2 与 Builder #4）
统一封装共享纯函数 `resolveDraftClinicalPlanState(draft)`：
- **状态 1（`ACTIVE`）**：`draft.clinicalPlanJson != null` → 直接使用 `draft.clinicalPlanJson`（不再读旧会话）。
- **状态 2（`CLEARED`）**：`draft.clinicalPlanJson == null && draft.clinicalPlanClearedAt != null` → 视为已主动清空，恢复标准 FEDIAF 基准，**绝不回退读旧 `RecipeDesignAgentSession.plan`**。
- **状态 3（`UNSET`）**：`draft.clinicalPlanJson == null && draft.clinicalPlanClearedAt == null` → 回退读取最新 `RecipeDesignAgentSession.plan`（保持现有 `planConfirmedAt || phase === 'DESIGN'` 逻辑），确保历史草稿 100% 兼容（满足 AG5）。

全部 5 处消费方统一接入该三态解析：
1. `resolveEffectiveTargetsForDraft`（`recipe-designer.service.ts:10211`）
2. `getDogDesignInsight`（L15519，填充 `activeNutritionPlan`）
3. `getCatalogSeriesInsight`（L16921，填充 `activeNutritionPlan`）
4. `recipe-design-rationale.service.ts` 的 `loadConfirmedDesign`（L641–L661）：改为 `ACTIVE` 态直接返回 `{ plan: clinicalPlan, selection: latestSessionSelection ?? null }`（允许 `selection` 为 `null`，下游 L970–L1009 已验证可安全处理 `selection === null`）
5. `discardEmptySeries`（L4883，Step 3 清理会话依赖时改为检测 `draft.clinicalPlanJson !== null`，因清空后 `clinicalPlanJson` 严格为 `null`，绝无误判）

**草稿复制与修订的明确继承规则**：
- **`createRevision`（L7702，已发布食谱发起修订版）**：自动继承原草稿的 `clinicalPlanJson`；若原草稿处于 `UNSET` 态且有旧 `RecipeDesignAgentSession.plan`，则**物化拷贝**到新修订草稿的 `clinicalPlanJson`（标 `planSource: 'INHERITED'`），确保修订历史处方食谱绝不丢临床目标！
- **`createSeriesStageDraft`（L3588，跨生命阶段新建阶段草稿，如成犬→幼犬）**：**不继承** `clinicalPlanJson`（留 `UNSET`），防止成犬数值限制误带到幼犬阶段。
- **`createCopiedSeriesDesign`（L4166）/ `createOrderSeriesDesign`（L4068，复制到另一只狗或新定制单）**：**不继承** `clinicalPlanJson`（留 `UNSET`），防止 A 狗的病史目标串给 B 狗。

#### 新增后台接口（`recipe-designer.controller.ts`）
- **权限守卫**：统一使用 **`AuthGuard + StaffGuard`**（与 `RecipeDesignerController` 全部编辑接口一致，避免锁死 `STAFF` 营养师，修复 Builder #4）。
- **状态锁**：`PUT` / `DELETE` 对 `status === 'PUBLISHED'` 的草稿一律返回 **HTTP 400**。
1. `GET /api/v1/recipe-designer/drafts/:draftId/clinical-plan`：返回 `{ state: 'ACTIVE' | 'CLEARED' | 'UNSET', source: 'DRAFT' | 'LEGACY_AGENT' | 'NONE', clinicalPlan, fediafBaselineSummary }`。
2. `PUT /api/v1/recipe-designer/drafts/:draftId/clinical-plan`：
   - 执行 `validatePlanConstraintsAgainstFediaf` 安全红线检查 + `medication.ts` 禁药拦截（任一硬违规返回 HTTP 400 附错误明细）。
   - 写入 `clinicalPlanJson`、`clinicalPlanUpdatedAt = now()`，置 `clinicalPlanClearedAt = null`，递增 `contentRevision`，清理过期 `nutritionReportJson` 缓存并重算评估。
   - 返回 `{ clinicalPlan, warnings, assessment }`。
3. `DELETE /api/v1/recipe-designer/drafts/:draftId/clinical-plan`：
   - 置 `clinicalPlanJson = null`、`clinicalPlanClearedAt = now()`、`clinicalPlanUpdatedAt = now()`，递增 `contentRevision`，清理过期报告缓存并重算评估。

#### 管理后台 UI 支持
- `AssessmentPanel.vue`、`NutritionReportDrawer.vue`、`DogInsightPanel.vue`、`CatalogSeriesInsightPanel.vue` 零重构即可直接展示由 `clinicalPlanJson` 驱动的「临床加严」徽章与方案卡片。
- 在 `DogInsightPanel.vue` 与 `CatalogSeriesInsightPanel.vue` 中：
  - 有方案时在方案卡片上提供「编辑 / 清空特殊营养目标」按钮；
  - 无方案时按老板确认项（见 §6 #2）决定是否提供空白态「+ 设置特殊营养目标」入口。

---

### 3.2 子模块 2B：原料建档直通化（食材线单次校验入库 + 补剂草稿共享 + 防重名补洞）

#### 1. 食材线：新增“跳过内部 AI 对话”的完整直通工具与入库通道
在 `IngredientCreationController`（`@Controller('api/v1/admin/ingredient-creation')`，`AuthGuard + AdminGuard`）下新增 **5 个无 `draftId` 依赖的直通接口**，100% 复用现有校验器与提交引擎：

1. **`POST /api/v1/admin/ingredient-creation/foods/search-candidates`**（7 大权威营养库无状态检索，修复 Builder #9）：
   - 支持 `mode: 'ranked' | 'raw' | 'library'`（分别映射 `IngredientCreationCandidateService` 的 `findCandidates`、`rawSearch`、`searchByLibrary`）。
   - 为本地 L1 候选元数据（~20k 行）加进程内短 TTL 缓存（如 5 分钟，L1 源库导入时主动失效；`foods/search-online` 写入的是 `MANUAL` 不污染 L1 缓存）。
2. **`POST /api/v1/admin/ingredient-creation/foods/search-online`**（白名单网页查数）：
   - 无状态封装 `IngredientCreationOnlineService`，抓取并写入 `nutrition_source_record`，返回可直接用于建档的 `sourceRecordId`。
3. **`POST /api/v1/admin/ingredient-creation/foods/merge`**（无状态多源营养合并，修复 Builder #2）：
   - 复用 `domain/ingredient-creation/nutrition-merge.ts` 与 `nutrition_source_record` 查询，接收 1..n 条 `sourceRecordId`（及生熟态、冲突选择），直接产出结构完整的 `ProfileDraft[]`（含逐项 `NutritionEvidenceEntry[]` 证据账本），让外部 Agent 无需手拼冗长账本字段。
4. **`POST /api/v1/admin/ingredient-creation/foods/procurement-sku-draft`**（无草稿依赖的商品截图识图）：
   - 接收 `{ imageUrl, baseUnit }`，复用 `ProcurementSkuDraftService.draftFromScreenshotForBaseUnit`。
5. **`POST /api/v1/admin/ingredient-creation/foods/validate`**（100% 对齐 `foods/commit` 的无副作用预检，修复红队 P1-4）：
   - 入参：`{ ingredient, profiles, primaryProfileIndex, procurementSku, coverageCategory?: 'MEAT_ORGAN' | 'STARCHY_VEGETABLE' | 'OTHER', exceptions?: ExceptionRecord[] }`。
   - **完整校验对齐**（确保 `validate` 通过后 `commit` 不会因校验漏项报 400）：
     1. 12 项食材卡规则 + 现网 `FOOD` 重名检测（`runIngredientCardCheck`）
     2. 营养档案可用性检查（复用 `hasUsableNutritionProfile`，空数组时返回结构化 `NUTRITION_PROFILE_MISSING` 而非抛异常）+ `IngredientDraftFinalCheckEvaluator`（单位、宏量加和、4/9/4 热量交叉核验、生熟覆盖、0.5% 来源一致性）
     3. `sourceRecordId` 存在且 `status === 'ACTIVE'` 检查 + `primaryProfileIndex` 边界与 `isPrimary` 一致性检查
     4. `assertCommitProcurementSku` + **数据库采购单位字典检查（`loadPurchaseUnitOptions` + `resolvePurchaseUnitCode`）**
   - 出参：`{ pass: boolean, ingredientCheck, nutritionCheck, procurementSkuErrors, sourceRecordErrors, blockingCount, uncoveredExceptionCodes }`。
6. **`POST /api/v1/admin/ingredient-creation/foods/commit`**（单一事务原子校验 + 入库，修复红队 P0-2）：
   - 入参：与 `foods/validate` 同构，外加 `reportAcknowledged: true`（受老板确认项 §6 #1 约束）与 `source?: 'EXTERNAL_AGENT' | 'MANUAL_FORM'`。
   - **重构 `IngredientCreationCommitService` 增加 `commitDirect(input)`**：
     1. 事务外先执行与 `foods/validate` 完全一致的全量预检 + 字典与源记录加载；任一 `blocking`、字典错误、或未附 `reason` 的 `exceptionable` 直接返回 **HTTP 400**（零写入）。
     2. 开启**单一 `prisma.$transaction(tx)`**：
        - 创建归档用 `ingredient_creation_draft`（`step = 'COMMIT'`，完整保留溯源链路且失败自动随事务回滚，绝不泄漏脏草稿）
        - 写入对应的两条 `ingredient_check_run` 记录（`INGREDIENT` + `NUTRITION`）
        - 执行共享 `pg_advisory_xact_lock` 防并发重名 + 写 `Ingredient` + `IngredientTagAssignment` + `ProcurementSku` + `ProcurementSkuPriceHistory` + 初始 `IngredientPriceHistory` + `NutritionFood`（`status: 'VERIFIED'`，**严格保留 `verifiedBy: createdBy` 与 `verifiedAt` 命名以通过 `removed-ai-ingredient.spec.ts` 回归防线**）+ `NutritionFoodMapping` + `IngredientCreationAudit`（记录操作人、来源 `EXTERNAL_AGENT`/`MANUAL_FORM`、例外项与确认时间）。

#### 2. 修复手动建档的 Postgres `NULL` 重名漏洞（修复红队 P1-3 与 Builder #7）
- 抽离公共函数 `normalizeIngredientName()` 与 `acquireIngredientNameLock(tx, normalizedName)`，由 `PrismaIngredientRepository.save()` 与 `IngredientCreationCommitService` 共用（保证同一把锁、同一套名称规范化）。
- 改造 `PrismaIngredientRepository.save()`（`prisma-ingredient.repository.ts:94–147`）：
  1. 将 `ingredient.upsert` 与 `setTags` 包进**同一个 `prisma.$transaction(tx)`**。
  2. 显式将 `brand`、`productModel` 规范化为 `val?.trim() || null`（**绝不把 `undefined` 传入 Prisma `where`**，避免误省略字段而误杀不同品牌补剂）。
  3. **新建时**：一律加锁并按全表唯一键口径 `where: { name, brand, productModel, id: { not: ingredient.id } }` 查重。
  4. **更新时**：先查旧记录；**仅当 `(name, brand, productModel)` 发生变化时**才执行加锁查重，防止生产库中可能残留的历史重名记录在编辑备注/库存/标签等无关字段时被卡死（部署前同步执行一次只读 SQL 盘点现网是否已有历史重复 `(name, NULL, NULL)` 记录）。

#### 3. 补剂线草稿支持管理员协同（修复红队 P1-5）
- 改造 `SupplementDraftService`（`supplement-draft.service.ts`）中**全部 5 处 `createdBy` 硬过滤**（`list`、`get`/`requireOwned`、`update`、`discard`、以及容易漏掉的 **`saveVerification` L239**）和下游 4 个服务：
  - 凡具备 `ADMIN` 角色均可查看、编辑、校验、提交与核验任意补剂草稿（保留 `createdBy` 原始创建人记录；继续保留 `expectedUpdatedAt` 乐观锁防并发覆盖；`IngredientCreationAudit` 记录实际执行 `finalize` 的操作人 `userId`）。
  - `SupplementDraftSummary` 新增 `createdBy`（及可选创建人名称）用于列表展示；`GET /supplement-drafts` 默认返回全部 `DRAFT`，支持 `?mineOnly=true` 仅看本人。
  - **跨人作废（`DELETE`）保护**：接口允许任意 `ADMIN` 清理过期草稿并记录审计日志；前端若检测到 `draft.createdBy !== currentUser.id`，弹窗提示“该草稿由其他管理员/外部 Agent 创建，确认作废？”。
  - 同步更新 3 个显式断言 404 隔离的单测文件：`supplement-draft.service.spec.ts`、`supplement-draft.controller.spec.ts`、`supplement-draft-ai.service.spec.ts`。
- 食材草稿列表 `GET /api/v1/admin/ingredient-creation/drafts` 同步支持 `?scope=all`。

#### 4. 管理后台 UI 精简架构（明确采用低风险“草稿驱动”路线，修复 Builder #3 与红队 P0-4 / P2-4）
- **补剂建档独立**：将 `<SupplementDraftFlow />` 挂出独立路由 `/ingredients/supplement-drafts`，在 `Ingredients/index.vue` 顶部直接提供「新增补剂（标准建档）」按钮。
- **食材结构化建档页采用“保留草稿驱动”路线（Option A）**：
  - 将 `ai-agent/index.vue` 右栏抽离为 `FoodStructuredCreationView.vue`（挂 `/ingredients/food-create`），**继续对接保留的服务器草稿接口（`/drafts/*`、`/merge`、`/checks`、`/authorize`）并保留 `draftReview.ts`、`draftResume.ts`、`staleBundle.ts`**，仅剥离左栏聊天对话与 `agent/run`、`agent/stream`、`search-plan`、`reviewLock.ts`。
  - 优势：零重写风险、完整保留网页端断点续编与多源合并冲突解决 UI；同时外部 Agent 优先调用更轻快的无状态直通接口 `/foods/*`。

---

### 3.3 子模块 2C：公共 AI 密钥配置解绑与安全迁移（防 AG1，修复红队 P0-3 与 Builder #6）

| 现存隐蔽耦合 | Step 2C 精确改造方案 |
|---|---|
| `SupplementLabelVisionService`（**L62 与 L138 两处调用**）与 `SupplementLinkPreviewService`（L564）均硬编码 `INGREDIENT_INTAKE` 且 `fallbackToDefault: false`；且常量导入自待删文件 `ingredient-creation-intake.service.ts` | ① **新增幂等 Prisma SQL 迁移**：将生产已启用的 `INGREDIENT_INTAKE` 行复制到 `SUPPLEMENT_LABEL`——覆盖**“行不存在”**以及**“行已存在但 `enabled = false AND api_key_encrypted IS NULL` 占位空行”**两种情况（修复红队 P0-3）；<br>② 将 `SUPPLEMENT_LABEL_AGENT_PURPOSE = 'SUPPLEMENT_LABEL'` 独立到保留常量文件（如 `agent-provider-config.service.ts`）；<br>③ 改造上述两处服务的全部 3 个调用点：用显式 `for (const purpose of ['SUPPLEMENT_LABEL', 'INGREDIENT_INTAKE'])` + `try/catch`（配 `fallbackToDefault: false`）依次尝试（绕开 `findDeepSeekConfig` 遇禁用行不回退的陷阱），Step 3 收口为仅查 `['SUPPLEMENT_LABEL']`；<br>④ 在 `AgentConfig` 页面明确将 `SUPPLEMENT_LABEL` 标为「补剂标签识图与链接抓取（需视觉模型如 deepseek-flash）」。 |
| `RecipeNamingService`（`recipe-naming.service.ts:31`）兜底链含 `'RECIPE_DESIGN'` | 改为显式 `try/catch` 依次尝试 `['RECIPE_NAMING', 'RECIPE_COPYWRITING', 'DEFAULT']`（`fallbackToDefault: false`）。 |
| `RecipeDesignerService:16304`（`resolveLightweightReviewModelConfig`）兜底链含 `'RECIPE_DESIGN_ORDER'` | Step 2C 先改为 `['RECIPE_NAMING', 'RECIPE_COPYWRITING', 'DEFAULT']`；若 Step 3 随未用上下文代码一并删除该方法（见 4.2），则自然消失。 |
| `AgentConfig` 中无任何后端调用的死孤儿项 `NUTRITION_REVIEW`（修复红队 P2-5） | 从 `admin-web/src/constants/agentPurposes.ts` 移除并更新 `agentPurposes.spec.ts`（后端营养治理实际走 `DEFAULT` / `'REVIEW'`，零影响）。 |
| 生产库前置核查 | 上线前核验生产 `agent_provider_config` 中 `DEFAULT` 行与迁移后的 `SUPPLEMENT_LABEL` 行均为 `enabled = true`、有有效密钥，且 `SUPPLEMENT_LABEL` 模型为视觉可用模型（`deepseek-flash`）。 |

---

### 3.4 子模块 2D：暴露确定性「补剂配比求解」只读接口（修复红队 P1-6 与 Builder #5）

- 将 `draft-port.ts` L1125–L1173 中的 `solveSupplements()` 编排逻辑抽到 `recipe-designer.service.ts`（或 `recipe-supplement-solver.service.ts`）。
- 在 `recipe-designer.controller.ts` 新增**纯只读计算接口**（不改草稿）：
  - 路由：`POST /api/v1/recipe-designer/drafts/:draftId/solve-supplements`（`AuthGuard + StaffGuard`；对 `PUBLISHED` 草稿返回 HTTP 400）
  - **精确入参**（严格对齐 `supplement-solver.ts:57–67`，删除不存在的 `strategy`）：
    - `adjustSalt?: boolean`（默认 `true`）
    - `candidateIngredientIds?: string[]`（可选；若传入，仅限制新选候选补剂池为该集合，草稿内已存在的补剂仍允许被算法调整用量或建议移除）
    - `planConstraints?: SolverPlanConstraintLimit[]`（可选；若省略，自动从草稿当前生效的临床营养方案加载；若显式传入，则在本次试算中覆盖生效方案）
  - 出参：建议补剂清单（原料 ID、名称、目标营养素、建议克重/粒数）、食盐调整建议、预期达标前后对比、未能完全覆盖的缺口说明。

---

## 4. 第三步设计：彻底减负（确认稳定后拆除内置对话壳）

**准入前置条件（Gate before Step 3）**：
1. Step 1 与 Step 2 已上线生产，外部 Agent（Antigravity / Codex）已实际稳定运行 **≥ 1–2 周**（覆盖健康犬定制单、病犬处方定制单、产品线食谱、新食材建档、新补剂建档 5 类核心场景）。
2. 生产库实测确认 `DEFAULT` 与 `SUPPLEMENT_LABEL`（视觉模型 `deepseek-flash`）均 `enabled = true` 且密钥有效；补剂双图识图、链接抓取、AI 封面生成、一键起名全部实测绿灯。

### 4.1 拆除前共享资产核查与抽离清单（已核对实际路径，修复红队 P0-4 & P2-1）

| 资产 | 实际路径 | 被谁依赖 | 处置方案 |
|---|---|---|---|
| `deepseek-tools-chat.ts` | `backend/src/application/recipe-designer/deepseek-tools-chat.ts`（**本就在 `agent/` 外**） | `recipe-cover-visual-brief.service.ts`（AI 封面视觉提示词） | **保持原地不动，严禁误删** |
| `catalog-port.ts` 保留函数 | `loadEffectiveSeriesTaxonomyLinks`、`loadSeriesIngredientSummaries`、`RecipeCatalogPort.getSeriesShelfContext` | `recipe-designer.service.ts`（L17155）、`recipe-taxonomy.service.ts`（L23） | 抽至 `application/recipe-designer/catalog-summary.service.ts` |
| `clinical-plan` 4 文件 | `clinical-plan.types.ts`（含 `AgentSelection`）、`plan-target-overrides.ts`、`plan-safety-validator.ts`、`medication.ts` | Step 2A 已抽离 | **保留不动** |
| `planConstraints.ts` + `planGroundingBadges.ts` | `admin-web/src/utils/recipeDesigner/` | `DogInsightPanel.vue`、`CatalogSeriesInsightPanel.vue` | **保留不动** |
| `draftReview.ts` + `staleBundle.ts` + `draftResume.ts` | `admin-web/src/views/Ingredients/ai-agent/` | `FoodStructuredCreationView.vue`、`profileFilters.ts`、`ingredientCardView.ts` | **保留不动**（不再误删） |
| **确认零非 Agent 调用的死代码**（修复红队 P2-1） | `design-context.ts`、`design-context.types.ts`、`dog-history.ts`、`plan-change-review.ts`、`RecipeEditOp` 及 `recipe-designer.service.ts` 内 7 个 Agent 专用方法（`getAgentDesignContext`、`findLastConfirmedOrderPlanForDog`、`resolveLightweightReviewModelConfig`、`previewDraftAfterOpsForAgent`、`computeDraftPanelAssessmentForAgent`、`getDraftAssessmentTargets`、`resolveAgentAssessmentTargets`） | 全库核查零非 Agent 调用方 | **Step 3 随对话层一并清理**（额外减负 ~2,000 行；若未来需要单接口拉全量狗狗上下文，可随时从 `getDogDesignInsight` 轻装扩展） |

### 4.2 食谱设计端下线范围（预计精简 ~29,000+ 行）
- **Backend 移除**：
  - `backend/src/interfaces/controllers/recipe-agent.controller.ts`（15 个 `/agent/*` 路由）
  - `backend/src/application/recipe-designer/agent/` 剩余全部纯对话编排、护栏、工具、学术搜索与上下文文件 + `recipe-design-agent-purpose.ts`
  - `recipe-designer.service.ts` 中的 7 个 Agent 专用方法；同时更新 `discardEmptySeries`（改为检测 `clinicalPlanJson !== null`）与 `loadAiDeliveryWarnings`（直接返回 `[]`）
  - `backend/skills/recipe-*/SKILL.md`（10 个文件夹）
  - 清理 `backend/src/app.module.ts` 对应注册（`knowledge-v3` 5 个服务保留代码与测试作为底座）
  - **保留历史只读回退**：`resolveEffectiveTargetsForDraft`、`getDogDesignInsight`、`getCatalogSeriesInsight`、`recipe-design-rationale.service.ts` 保留 `UNSET` 态对 `prisma.recipeDesignAgentSession` 的只读兼容。
- **Admin-Web 移除**：
  - `RecipeAgentDrawer.vue`（4,471 行）及纯抽屉辅助文件（`agentAsk.ts`、`agentInheritPlan.ts`、`agentScrollTarget.ts`、`agentTimeline.ts`、`selectionCatalog.ts`）
  - `Editor.vue` 中的抽屉引用、`agentDrawerVisible`、`syncAgentDraft` 轮询与工具栏按钮
  - `CatalogSeriesInsightPanel.vue` 中的 `copy-and-ai-adjust` 按钮（保留「仅复制到本阶段」）与 `getAgentSession` 调用代码
  - `admin-web/src/api/recipeDesigner.ts` 中 13 个 `/agent/` API 封装
  - `AgentConfig/index.vue` 与 `agentPurposes.ts` 中的 `RECIPE_DESIGN` / `RECIPE_DESIGN_CATALOG` / `RECIPE_DESIGN_ORDER` 行
  - 对应纯 Agent 单测与回归测试（保留 `planConstraints.spec.ts` 及评估/报告/发布/洞察全部测试）。

### 4.3 原料建档端下线范围（预计精简 ~12,000+ 行）
- **Backend 移除**：
  - `ingredient-creation.controller.ts` 中 5 个纯对话路由：`POST intake/classify`、`POST agent/run`、`POST agent/stream`、`POST drafts/:id/search-plan/confirm`、`DELETE drafts/:id/search-plan`（保留其余 22 个草稿/查数/合并/校验/入库/审计/补剂路由 + Step 2B 新增 6 个无状态直通路由）
  - 纯对话服务：`ingredient-draft-agent.service.ts`、`ingredient-creation-tools.service.ts`、`ingredient-creation-intake.service.ts`、`ingredient-search-plan.service.ts`、`ingredient-skill.service.ts`、`ingredient-name-classifier.service.ts`、`ingredient-name-summary.ts`、`agent-progress.ts`、`domain/ingredient-creation/search-plan.ts`
  - **同步清理 `ingredient-creation.types.ts:10`** 对 `NameClassification` 的导入与字段引用（修复红队 P0-4）
  - 对应 DTO：`agent-run.dto.ts`、`confirm-search-plan.dto.ts`
  - `backend/skills/ingredient-agent/`（3 份指令）及 `backend/copy-skills.js`、`backend/package.json` 的 `node copy-skills.js` 构建钩子（此时 `backend/skills/` 已空）
  - 补剂线 `SupplementLabelVisionService` & `SupplementLinkPreviewService` 正式收口为仅读取 `['SUPPLEMENT_LABEL']`（按 §6 #3 决定是否同时下线 `supplement-draft-ai.*` 第三步自动填表）
  - 保留并扩展 `backend/tests/regression/removed-ai-ingredient.spec.ts` 回归防线。
- **Admin-Web 移除**：
  - `ai-agent/index.vue` 左栏聊天区及纯对话 plumbing：`agentStream.ts`、`stepView.ts`、`reviewLock.ts`（**保留 `draftReview.ts`、`draftResume.ts`、`staleBundle.ts`** 服务结构化表单）
  - 废弃死代码：`ai-agent/supplement/supplementGates.ts`、`supplementFormState.ts`、`launchConfigState.ts`
  - `AgentConfig` 与 `agentPurposes.ts` 中移除 `INGREDIENT_INTAKE` 行，更新 `agentPurposes.spec.ts`
  - `adminMenu.ts` 移除 `'AI 添加原料'` 搜索关键词，替换为 `'新增食材'` / `'新增补剂'`；旧路由 `/ingredients/ai-agent`、`/ingredients/ai-create` 重定向到新的结构化建档页
  - 更新 `.agents/skills/supplement-product-selection/SKILL.md` 第五节交接指引，指向 `/ingredients/supplement-drafts`。

### 4.4 数据库表处置策略（只读留档，不 DROP）
所有相关表均无核心业务表外键依赖，本次不执行物理删表：
- **继续活跃写入（5 张）**：`ingredient_creation_draft`、`ingredient_creation_audit`、`ingredient_check_run`、`supplement_creation_draft`、`supplement_label_evidence`
- **历史只读回退 / 留档查账（4 张）**：`recipe_design_agent_session`、`recipe_design_agent_message`、`recipe_design_agent_approval`、`recipe_design_agent_snapshot`
- **已停写、留待未来单独清理（2 张，修复红队 P2-6）**：`supplement_form_term`（全库零引用）、`nutrition_record_classification`（仅原名称分类器写入，Step 3 后停写）

---

## 5. 风险矩阵与验证策略

| 风险点 | 触发环节 | 缓解措施 | 验证方式 |
|---|---|---|---|
| 补剂识图/链接抓取断链 | Step 2C / Step 3 | 幂等 SQL 迁移覆盖缺失与占位空行 + 两服务 3 处调用点显式 `try/catch` 双兼容过渡 + Step 3 上线前强检 `SUPPLEMENT_LABEL` 视觉模型 | 实测上传两张补剂图 + 贴 iHerb 链接预览 |
| AI 封面生成 / 分类统计中断 | Step 3 | 保留 `deepseek-tools-chat.ts` 原位；抽离 `catalog-port.ts` 3 个被依赖函数 | `npx tsc --noEmit` + 全量单测 + 后台实测生图与分类全景 |
| 历史病犬草稿或修订版丢临床目标 | Step 2A / Step 3 | 三态解析（`ACTIVE / CLEARED / UNSET`）+ `clinicalPlanClearedAt` 独立列 + `createRevision` 自动物化继承 | 覆盖“旧会话草稿 / 新写入 / 清空后 / 发布后修订 / 跨阶段复制” 5 类单测 |
| 食材直通入库脏草稿或绕过门禁 | Step 2B | `foods/validate` 与 `foods/commit` 100% 同构校验（含 DB 单位字典与源记录检查）；`commitDirect` 单事务内写入并保留 `verifiedBy: createdBy` | 缺标签/非法单位/缺 SKU/宏量超标/无 sourceRecordId 均返回 400 且 DB 零写入；`removed-ai-ingredient.spec.ts` 全绿 |
| 手动改历史重名食材报错或漏拦新重名 | Step 2B | 共享 `normalizeIngredientName` + `acquireIngredientNameLock`；显式 `brand ?? null`；仅在名称/品牌/型号变动时触发 UPDATE 查重 | 并发重复建 `(name, null, null)` 单测 + 历史重名仅改备注可保存单测 |
| 外部 Agent 与人工看不到彼此补剂草稿 | Step 2B | 解除 5 处 `createdBy` 硬隔离（含 `saveVerification`），保留乐观锁与跨人作废二次确认 | Admin A 创建 → Admin B 列表可见、更新、校验、Finalize、Reverify 集成测试 |

---

## 6. 业务决策确认记录（全部已定稿）

- **硬性安全红线（已确认）**：**严禁外部 Agent 直接操作数据库**，所有查询与写入一律走后台官方受权 API（经过权限、业务校验门禁、防重名事务锁与审计留痕后再由后台程序统一落库）。
- **#1 食材建档走 API 的默认落库节奏（已确认：节奏 A）**：外部 Agent 默认调用 `foods/validate` + `foods/commit` 官方 API，0 阻断校验通过后由后台直接一次成档并留存完整审计记录（触发可豁免例外项时必须附明确理由；同时保留 `/drafts/*` 供网页结构化表单断点续编使用）。
- **#2 食谱页病犬特殊营养目标弹窗（已确认）**：提供轻量弹窗支持人工查看、微调和清空，同时在空白状态保留「+ 设置特殊营养目标」入口。
- **#3 补剂建档页「AI 自动填表」按钮（已确认）**：Step 3 保留为可选按钮（不自动触发，供人工偶尔备用），底层双图识图与链接抓取保留。
- **#4 产品线旧临时微调目标 `workingTargets`（已确认）**：Step 3 一并取消，统一只保留一套清晰的「特殊营养目标」。

---

## 7. 全面审核记录（红队审查 + 工程落地性核验汇总）

本方案在提交前经过两路独立评审（红队架构审查 + 工程实施可行性核验），**全部 19 项查出的工程隐患与歧义均已核实源码并修正入本版方案**：

| 级别 | 编号 | 审核发现的问题 | 修正落点 |
|---|---|---|---|
| **P0 阻断** | P0-1 | 初稿 `clinicalPlanJson` 用 `minValue/maxValue` 与 `nonNutrient: string[]`，与现有评估器和双洞察面板字段不兼容，会导致病犬目标静默失效 | §3.1 严格对齐 `AgentPlanConstraint`（`min/max/label/hard`）与结构化 `AgentPlanNonNutrientConstraint` |
| **P0 阻断** | P0-2 | `IngredientCreationCommitService.commit()` 在事务外查草稿并拒收 `step='COMMIT'`，先建草稿再调会失败或泄漏脏草稿 | §3.2 重构 `commitDirect` 在单一事务内原子写入草稿、检查记录、原料、SKU、营养档案与审计 |
| **P0 阻断** | P0-3 | `SUPPLEMENT_LABEL` 若在生产已有禁用占位空行会被跳过迁移；且识图服务两处调用导入自待删文件 | §3.3 改用覆盖空行的幂等 SQL 迁移、抽离常量、两服务 3 处调用点改显式 `try/catch` 双兼容循环 |
| **P0 阻断** | P0-4 | Step 3 误列删除 `draftReview.ts`/`staleBundle.ts`、`medication.ts` 漏抽离、`NameClassification` 残留导入、`AgentSelection` 漏抽离、`deepseek-tools-chat.ts` 路径误判 | §3.1、§3.2.4、§4.1、§4.3 全部精确修正 |
| **P1 高危** | P1-1 | `CatalogSeriesInsightPanel.vue` 在抽屉关闭时仍会静默调用 `getAgentSession` | §2.1 Step 1 立刻收紧触发条件 |
| **P1 高危** | P1-2 | 漏掉已发布草稿修订（`createRevision`）继承目标与跨狗/跨阶段清目标规则；`{ cleared: true }` 哨兵会误伤 `discardEmptySeries` | §3.1 改用独立 `clinicalPlanClearedAt` 列 + 统一三态解析 + 补齐全部复制/修订继承规则 |
| **P1 高危** | P1-3 | `PrismaIngredientRepository.save()` 若传入 `undefined` 会漏过滤品牌；历史重名记录在更新无关字段时可能被阻断 | §3.2.2 显式转 `null`、共用名称锁、UPDATE 仅在名称/品牌/型号变动时查重 |
| **P1 高危** | P1-4 | `foods/validate` 漏校数据库采购单位字典与 `sourceRecordId` 存在性，可能与 `foods/commit` 结果不一致 | §3.2.1 补齐 100% 同构校验并增加无状态 `foods/merge` 与多模式 `foods/search-candidates` |
| **P1 高危** | P1-5 | `SupplementDraftService.saveVerification`（L239）存在第 5 处 `createdBy` 隔离过滤，且有 3 个单测断言 404 隔离 | §3.2.3 补齐 5 处改造、列表加创建人、补跨人作废确认与 3 个单测更新范围 |
| **P1 高危** | P1-6 | `solve-supplements` 初稿误写不存在的 `strategy` 参数，且未明确与 `clinicalPlanJson` 及已有补剂的交互 | §3.4 对齐 `adjustSalt` + `candidateIngredientIds` + `planConstraints` 精确契约 |
| **工程核验** | B-1~B-9 | 权限守卫误用 `AdminGuard`（应为 `StaffGuard` 兼容营养师）；明确 `FoodStructuredCreationView.vue` 采用低风险草稿驱动路线；纠正 `2026-12-14-medication` 规格实际已落地；补齐 `nutrition_record_classification` 留档清单与 `removed-ai-ingredient.spec.ts` 命名约束 | 分别修正入 §2.3、§3.1、§3.2、§3.4、§4.1、§4.4 |
