# 设计方案：统一原料管理基座、方式 B 审核工作台与外部 Agent 自动化重构

- **日期**：2026-12-25
- **状态**：已定稿（经双路红队复审修订并获老板确认），进入分阶段实施
- **落盘路径**：`docs/superpowers/specs/2026-12-25-unified-ingredient-workbench-design.md`
- **涉及模块**：`backend`、`admin-web`、`docs`、`.agents/skills`（**严格不修改 `miniapp/`**）
- **协作纪律**：遵循 `AGENTS.md` 主工作区只读原则；分 4 个单模块阶段、独立任务工位顺序合并上线，每阶段均可独立验证与回滚。

---

## 0. 给老板的一页纸业务总览

### 我们为什么要做这次彻底重构
1. **12 月 20 日的精简只是拆了“食材对话壳”，体系仍然割裂**：目前食材建档（`FoodStructuredCreationView.vue`，4,465 行遗留页）、补剂建档（另一套独立草稿表 + Web 端内置 AI 填表）、包材（完全无草稿审核）、存量原料编辑（缺字段、绕风控、营养单向不同步）、存量巡检（散落在 6 个入口）全部各自为政。
2. **Web 端不再养任何原料 AI**：所有调研、查营养库、读标签图、比价、存量巡检诊断，全部交给外部成熟 Coding Harness（Antigravity / Codex / DSH）自由发挥；**Web 端不保留任何原料 AI 辅助小按钮**，专注做“干净的工具基座 + 可视化审核落库工作台”。
3. **不束缚外部 Agent 手脚**：彻底废除老式多步骤状态机、强制前置检索方案卡点和繁杂工具指令。服务端只守住**不可妥协的数据底线**（权限边界、防重名、单位闭合、价格与采购风控、营养双向同步、事务落库与审计）；外部 Agent 怎么查资料、用什么顺序、如何分析，完全自由。

### 重构后的日常协作图景（方式 B）

```mermaid
flowchart LR
  EA["外部 Agent<br/>(Antigravity / Codex / DSH)<br/>自主调研 · 查库 · 看图 · 巡检"]
  API["SevenKitchen 官方基座 API<br/>全貌查询 · 全库巡检 · 传图<br/>统一提案写入 · 实时体检预览"]
  WB["Web 端「原料审核工作台」<br/>左队列 + 右对比(改前/改后)<br/>体检与影响面 · 原图与依据 · 人工微调"]
  DB["单一事务正式落库<br/>原料本体 + 营养档案双向同步<br/>关联配置 + 写入后全链路回查"]

  EA -->|"自由调研 & 提交提案"| API
  API -->|"进入待审核队列"| WB
  WB -->|"管理员审核通过"| DB
  WB -->|"退回修改(附意见)"| EA
  DB -->|"回查报告 / 存量巡检"| EA
```

### 已确认的 6 项核心业务决策
1. **方式 B（主战场与审核）**：外部 Agent 调研、查库、看图、巡检，通过官方受权 HTTP API 写入统一提案/待审区；人在 Web 端「原料审核工作台」可视化核对差异、下游影响面与证据后审核落库。**严禁外部 Agent 直接操作数据库，严禁代人调用审核通过接口。**
2. **Web 端零原料 AI 按钮**：彻底清除食材旧建档页、独立补剂草稿一套旧前后端及内置 AI 填表、原料侧采购截图识别入口、`SupplementOptionForm.vue`、`IngredientNutritionDialog.vue` 中隐藏的 `Agent 添加档案` 按钮与 `IngredientNutritionWorkbenchDrawer`、营养治理页的内置 AI 食材候选批量审核与旧补剂 OCR 草稿、后端旧向导与旧补剂死接口。
3. **严格保留共享与兼容资产（零误伤）**：
   - 保留员工小程序仍在调用的 `ProcurementSkuDraftService` 及 `POST /api/v1/recipe-designer/supplement-options`、`POST /api/v1/recipe-designer/supplement-label/extract`（仅删 Web 端入口与按钮）；
   - 保留 `AgentConfig` 与 `NutritionGovernanceController` 上的公共配置路由（`agent-settings*`、`agent-prompts`、`agent-providers/recipe-cover`、`agent-providers/zhipu-image*`）；
   - 保留 CFCT 原始营养源入库（`CfctSourceReviewPanel.vue`）与 **USDA 手工按 FDC ID 导入**（迁入新「营养源入库」页签）；
   - 保留 `NutritionGovernanceSourceType.SUPPLEMENT_LABEL` 数据来源枚举（仅退休 `agentPurposes` 中的 AI 用途项 `SUPPLEMENT_LABEL`）；
   - 所有历史数据库表只读留档、不物理 `DROP`。
4. **三类 × 增改审 × 增量把关 + 存量巡检全统一**：统一覆盖 `FOOD`（食材）/ `SUPPLEMENT`（补剂）/ `PACKAGING`（包材）的 `CREATE` / `UPDATE` 与全库健康巡检。
5. **人工操作边界**：Web 端顶部「新增原料」及列表行「复制新增」均进入统一「原料审核工作台」创建新增提案；存量原料日常快捷微调保留升级后的直接编辑表单（补齐补剂扩展字段、过敏原、最新入库与安全库存、营养双向同步与全部风控）。
6. **权限边界**：`STAFF`（员工/营养师）+ `ADMIN` 可查看全貌、查看健康巡检、查询目录与营养源、上传提案图片、起草/修改/提交提案；**仅 `ADMIN`** 可审核通过/退回/作废他人提案，且所有正式原料与营养档案的直接写操作一律收紧为 `AdminGuard`。

---

## 1. 目标、非目标与反目标

### 1.1 目标（Goals）
- **G1 统一提案基座**：用一套统一的 `IngredientProposal` 承接三类原料（`FOOD` / `SUPPLEMENT` / `PACKAGING`）的 `CREATE` 与 `UPDATE`，支持外部 Agent 与人工提交草稿、管理员在 Web 端审核落库。
- **G2 增量把关 + 存量巡检双闭环**：提交/审核前提供实时客观体检与下游影响预览；存量原料有统一的全库/单条健康巡检引擎，发现的问题可批量生成修正提案进入同一审核台。
- **G3 全链路关联完整覆盖**：不仅管原料本体，完整覆盖营养档案（含双向同步与共享档案安全拆分）以及三类原料各自的下游关联（食材：采购 SKU/包装层级、DIY 推荐、是否入库与安全库存、过敏原；补剂：形态/油性/保质期/开封效期/储存条件、补剂商城上架、DIY 推荐、等价组、分装包材关联、标签证据、是否入库与安全库存；包材：耗材与自重/最大承重、鲜食外箱配套与补剂分装包材规则引用）。
- **G4 彻底清退 Web 端原料 AI**：原料管理、提案工作台、营养档案页中不再保留任何触发大模型/识图/AI 起草的按钮。
- **G5 修补全部已核查的底层漏洞与权限漏洞**：封堵 RBAC 越权、修复价格历史未除以换算倍数的现网账目 Bug、补齐营养双向同步与 Copy-on-Write 拆分、补齐过敏原写入与缓存失效、补严删除全链路引用检查、对齐历史审计与标签证据表约束。
- **G6 通用轻量的外部 Agent 技能**：产出零步骤枷锁的通用技能 `.agents/skills/ingredient-lifecycle/SKILL.md`，并与 `procurement-and-inventory` 清晰拆分职责边界、统一沿用 `~/.sevenkitchen-auto-buy/config.json` 仓外凭据路径。

### 1.2 非目标（Non-Goals）
- 不修改 `miniapp/` 任何代码与提审包。
- 不删除公共 AI 配置中心（`AgentConfig`、`AgentProviderConfig`、`AgentPromptConfig`、`RecipeCoverConfig`）及食谱起名/封面/文案/制作步骤、采购报销、快递底单、体检报告等非原料 AI 功能。
- 不物理 `DROP` 任何历史草稿/审计/治理数据库表。
- 不改变既有核心业务算法公式（FEDIAF 2025 营养评估、补剂用量与损耗双口径、库存流水账规则、订单不可变快照、成本结算逻辑）。

### 1.3 反目标（Anti-Goals — 发生即视为失败）
- **AG1 绕过官方 API 直接写库或代人审核**：外部 Agent 严禁直连数据库改写任何业务表，严禁在未经人类确认的情况下调用 `approve`。
- **AG2 用流程卡点束缚外部 Agent**：禁止再设计“未先调 A 工具就拒调 B 工具”“改一个字段全部核验作废且卡规则版本号”“必填魔术占位符 `'__SKIP__'`”这类状态机牢笼。
- **AG3 误伤共享功能或小程序**：清理原料 AI 时导致员工小程序补剂库/采购截图识图、后台 `AgentConfig`、AI 食谱封面/起名/文案、CFCT 或 USDA 手工导入中断。
- **AG4 营养数据漂移或静默破坏线上业务**：编辑原料营养档案后与主 `NutritionFood` 不一致；拆分共享档案导致现有食谱保存报错；编辑/删除原料静默破坏已发布食谱、已审等价组、在用包材规则或库存流水。
- **AG5 越权后门**：`CUSTOMER` 或 `STAFF` 仍能绕过提案审核直接调用 `POST/PUT/DELETE /admin/ingredients*` 或 `PATCH /nutrition-foods*` 修改正式数据。

---

## 2. 第一层设计：底层数据基座修补 + 全貌查询 + 全库健康巡检（Backend Core）

### 2.1 权限矩阵收紧（封堵现网 RBAC 漏洞）

> 现网漏洞：`AdminController` 类级别仅挂 `StaffGuard`，导致 `STAFF` 可直接 `POST/PUT/DELETE /admin/ingredients*`；`NutritionFoodController` 甚至只挂 `AuthGuard`，任何登录的 `CUSTOMER` 都可调用 `PATCH /nutrition-foods/:id` 覆盖 `Ingredient.nutritionProfile`。

| 接口 / 操作域 | 读（`GET` / 只读检索） | 写（直接改正式库 / 审核） |
|---|---|---|
| 原料本体 `POST/PUT/DELETE /api/v1/admin/ingredients*`、`PUT :id/price` | `AuthGuard, StaffGuard` | **`AuthGuard, AdminGuard`** |
| 营养档案 `/api/v1/nutrition-foods*`（含 `POST`、`PATCH :id`、`DELETE :id`、`verify`、`deprecate`、`usda/import`、`mappings*`） | `AuthGuard, StaffGuard` | **`AuthGuard, AdminGuard`** |
| 过敏原字典 `GET /api/v1/admin/allergens` 与写入 `PUT /api/v1/admin/ingredients/:id/allergens` | `AuthGuard, StaffGuard` | **`AuthGuard, AdminGuard`** |
| 单原料全貌与全库巡检 `GET /admin/ingredients/:id/full-profile`、`GET /admin/ingredients/health-audit` | `AuthGuard, StaffGuard` | 只读 |
| 营养源与目录工具 `/admin/ingredient-tools/nutrition-sources/*`、`/admin/ingredient-catalog/{feed-additives,feed-materials}` | `AuthGuard, StaffGuard` | 仅 `search-online` 写入来源缓存表（允许 `StaffGuard`） |
| 提案上传图片 `POST /admin/ingredient-proposals/upload-image` | — | `AuthGuard, StaffGuard` |
| 提案列表/详情/新建/修改/预览/提交 `GET/POST/PATCH/preview/submit` | `AuthGuard, StaffGuard` | `AuthGuard, StaffGuard`（作废他人限定 `ADMIN`） |
| 提案审核 `approve` / `batch-approve` / `reject` / 作废他人提案 | — | **`AuthGuard, AdminGuard`** |

### 2.2 营养档案双向同步 & 共享档案 Copy-on-Write 拆分

1. **统一双向同步规则**：
   - `NutritionFood`（`isPrimary = true` 的主映射）与 `Ingredient.nutritionProfile` 必须始终一致。
   - 经 `PUT /api/v1/admin/ingredients/:id` 或 `IngredientProposal.approve` 修改营养数据时，在同一 `$transaction` 内同步更新主 `NutritionFood.nutritionData`：
     - `PACKAGING` 类型跳过营养同步。
     - 若本原料当前 **0 条**主映射：自动创建专属 `NutritionFood`（`dataSource = 'MANUAL'`，`status = 'VERIFIED'`，带防重名版本号）并建立 `isPrimary: true` 的 `NutritionFoodMapping`。
     - 若本原料当前主 `NutritionFood` 仅被本原料映射（`mappingCount === 1`）：原位更新该 `NutritionFood.nutritionData`。
     - **若本原料当前主 `NutritionFood` 被多条原料共享（`mappingCount > 1`）**：执行 **Copy-on-Write 拆分**（在同一 `$transaction` 内完成）：
       1. 加事务级名称锁（`pg_advisory_xact_lock`），查询同 `(name, dataSource)` 下 `max(version)` 生成不碰撞 `@@unique([name, dataSource, version])` 的新专属 `NutritionFood`（`name` 截断保护 ≤ 200 字符，`dataSource: 'MANUAL'` 或保留原来源并递增 `version = max + 1`，`status: 'VERIFIED'`）；
       2. 建立新映射 `(newFoodId, ingredientId, isPrimary: true)`；
       3. **将原共享映射 `(oldFoodId, ingredientId)` 降为 `isPrimary: false` 保留，绝不物理删除该映射**（保证已发布食谱保存时 `RecipeService.validateIngredientNutritionFoodMappings` 校验不会报 400）；
       4. 将本原料未发布 `DesignRecipeItem`（关联 `DRAFT` 状态草稿）、`IngredientNutritionProfileHistory`（unique `ingredientId`）以及 `IngredientNutritionPreparationHistory`（unique `[ingredientId, nutritionFoodId]`，注意处理目标键已存在的冲突）中指向 `oldFoodId` 的记录平滑迁移至 `newFoodId`；
       5. 在预览/审核台清晰提示本次修改触发了“共享档案拆分”。
   - 反向同步：`NutritionFoodService.update()` 修改 `NutritionFood.nutritionData` 时继续同步所有 `isPrimary = true` 的映射原料的 `Ingredient.nutritionProfile`，**且对已归入 `APPROVED` / `PENDING_REVIEW` 等价组的补剂执行退回草稿操作（见 2.3）**。

### 2.3 通用原料编辑全字段、价格历史 Bug 修复与风控收口

1. **补齐实体与仓储缺失的补剂扩展字段**：
   - `Ingredient` 实体（`domain/ingredient/ingredient.entity.ts`）现有 30 个位置参数，**使用尾部可选 `supplementMeta` 对象参数**承载 `physicalForm`、`isOilBased`、`shelfLifeMonths`、`storageCondition`、`openedShelfLifeDays`（避免继续拉长位置参数）。
   - 同步更新 `PrismaIngredientRepository.save`（修复现网漏写 `supplementRetailEnabled` 的缺陷！）、`InMemoryIngredientRepository`、`AdminController` 列表与详情响应。
2. **修复现网真实账目 Bug（价格历史单位错误）**：
   - `IngredientPriceHistory` 字段含义为 `oldCostPerBaseUnit` / `newCostPerBaseUnit`（元/基准单位）。现网 `IngredientService.updateIngredientPrice` 直接写入整瓶/整包价，导致补剂与包材成本历史偏大 100×~500×。
   - **修正**：统一记录 `perBaseUnitCost(price, purchaseToBaseRatio)`（即 `price / purchaseToBaseRatio`），且与原料更新包在**同一个 `$transaction`** 内。
   - **5 倍异常跳价校验**：改为校验**折合每基准单位成本**（当大瓶装更换导致瓶价翻倍但单粒价不变时不再误拦；管理员在提案审核台可显式勾选 `forcePriceChange: true` 修正原本录错的历史错价）。
3. **食材禁止手改单价的兼容性处理**：
   - `FOOD` 通过 `PUT /api/v1/admin/ingredients/:id` 时，仅当 `|nextPrice - existingPrice| > 1e-6` 时拒绝手改单价（防止人工表单原样回传旧价格时被误拦 400）。
4. **补剂商城开关风控（严禁调用非事务的 `updateCatalogItem`）**：
   - 开启 `supplementRetailEnabled: false → true` 时，**在写入前**调用纯函数 `evaluateSupplementIssues` 与 `SupplementDosageService.resolveConcentration` 校验（杜绝 `SupplementCatalogService.updateCatalogItem` 的先写后回滚非事务写法）；同时**将 `nextSupplementRetailEnabled`（而非硬编码的 `existing.supplementRetailEnabled`）传给 `resolveSafetyStockForPersistence`**，确保开启商城上架时同步触发安全库存必填校验。
   - 关闭 `supplementRetailEnabled: true → false` 或 `procurementEnabled: true → false` 时，核查在用食谱、剩余库存及是否组内最后在售项；若未传 `confirmForce: true`，抛出结构化 `ConflictException({ code: 'CONFIRM_FORCE_REQUIRED', ... })`（保持 `updateIngredient` 返回类型 `Promise<Ingredient>` 不变）。
5. **基准单位 `baseUnit` 修改保护**：
   - 凡存在 `ProcurementSku`、`InventoryLedgerEntry` 或 `RecipeItem` 任一记录时，一律禁止修改 `baseUnit`（补齐 `SUPPLEMENT`/`PACKAGING` 无 SKU 场景的漏洞）。
6. **补剂营养变动联动等价组**：
   - 在 `SupplementEquivalenceService` 新增事务内方法 `demoteForMemberNutritionChangeInTx(tx, ingredientId, actorId, reason)`：当已归入 **`APPROVED` 或 `PENDING_REVIEW`** 等价组的补剂有效营养成分发生变更时，同事务将该组退回 `DRAFT`（清空 `reviewedBy`/`reviewedAt`/`reviewNote`，保持 `isActive: true`）并写入 `SupplementEquivalenceGroupAudit`。
   - 同步接入 `IngredientService.updateIngredient`、`NutritionFoodService.update` 与 `IngredientProposal.approve`（提案审核台支持勾选 `reapproveGroup` 同事务重新审核通过）。
7. **NestJS DI 兼容保证**：
   - 已核查无循环依赖（`InventoryService`、`SupplementEquivalenceService`、`SupplementDosageService` 均不依赖 `IngredientService`）。
   - `IngredientService` 新增构造函数依赖一律标注 `@Optional()` 并在 `AppModule` 显式装配，避免破坏既有手写构造单测。

### 2.4 过敏原标签管理员读写与缓存失效
- 新增 `GET /api/v1/admin/allergens`（`AuthGuard, StaffGuard`）：返回启用中的 `AllergenTag` 列表（`id/code/name/aliases/category/commonRank`）。
- 新增 `PUT /api/v1/admin/ingredients/:id/allergens`（`AuthGuard, AdminGuard`）：校验所有 `allergenTagIds` 存在且 `enabled: true`，事务内更新 `IngredientAllergenTag`，**提交后立即调用 `allergenVocabularyService.invalidate()` 刷新 5 分钟内存缓存**。
- 提供只读名称别名匹配提示（疑似漏标过敏原，仅提醒不阻断）。

### 2.5 删除前全链路引用检查（补齐无外键与级联误删表）
`IngredientService.deleteIngredient` 在现有 5 张表（`RecipeItem`、`DesignRecipeItem`、`PurchaseItem`、`RecipeSupplementAlternative`、`SupplementPackagingRule`）基础上，补查：
- `InventoryLedgerEntry`
- `InventoryAllocationLine`
- `InventoryStocktakeLine`
- `InventoryAdjustment`
- `PurchaseRecord`
- `PurchaseOrderImportLine`
- `PurchaseOrderMatchAlias`
- `IngredientPriceChange`
- `SupplementOrderItem`（**双列**：`OR: [{ ingredientId: id }, { sourceIngredientId: id }]`）
- `OrderShipmentPackage`（**双列**：`OR: [{ boxIngredientId: id }, { thermalBagIngredientId: id }]`）
- `GlobalConfig`：**顶层列** `defaultProductLabelId`、`defaultIcePackId`，**以及 `packagingDeductionConfig` JSON 内全部 12 处包材槽位**：
  - `vacuumBagTiers[].vacuumBagIngredientId`
  - `freshZipBagIngredientId`
  - `boxPairings[].boxIngredientId`、`boxPairings[].thermalBagIngredientId`
  - `supplementPouchTiers.small6x8IngredientId`、`medium8x11IngredientId`、`large10x15IngredientId`
  - `supplementLabelIngredientId`、`supplementZipBagIngredientId`、`supplementDesiccantIngredientId`、`supplementBoxIngredientId`
- 活跃 `IngredientProposal`（阶段 2 接入：`status IN ('DRAFT', 'PENDING_REVIEW')` 且 `targetIngredientId = id`）

命中任一项时返回明确中文占用清单并禁止物理删除，引导改用关闭业务开关；同步更新 `backend/tests/application/ingredient/ingredient-delete.spec.ts`。

### 2.6 统一只读基座、防路由阴影与全库健康巡检
- **路由注册顺序硬规则**：静态路由 `GET /api/v1/admin/ingredients/health-audit` 所在控制器**必须在 `app.module.ts` 中注册在 `AdminController` 之前**（或在 `AdminController` 中严格置于 `@Get('ingredients/:id')` 之上），防止被 `:id = "health-audit"` 截胡导致 404。
- **`GET /api/v1/admin/ingredients/:id/full-profile`**（`AuthGuard, StaffGuard`）：一次返回原料全字段、全部 `NutritionFood` 映射与主档案同步状态、按类型关联（SKU/DIY/过敏原/最新 `SupplementLabelEvidence`/历史 `IngredientCreationAudit`/所属等价组与同组概览/上架体检/包材配置引用位置/实时库存）、食谱引用摘要、挂起中的待审提案、本条即时健康体检。
- **`GET /api/v1/admin/ingredients/health-audit`**（`AuthGuard, StaffGuard`）：统一复用 FEDIAF 2025 就绪度与 `evaluateSupplementIssues` 评估器，覆盖三类原料通用/营养/专属巡检维度与包材配置引用扫描。**响应严禁序列化原始 `nutritionData` 大对象**（防止 >5.8MB 响应膨胀），仅返回紧凑问题摘要与筛选项。
- **统一只读营养源与合规目录工具**（均 `AuthGuard, StaffGuard`）：
  - `POST /api/v1/admin/ingredient-tools/nutrition-sources/search`
  - `GET /api/v1/admin/ingredient-tools/nutrition-sources/:recordId`
  - `POST /api/v1/admin/ingredient-tools/nutrition-sources/search-online`
  - `POST /api/v1/admin/ingredient-tools/nutrition-sources/merge`
  - `GET /api/v1/admin/ingredient-catalog/feed-additives`（由 `AdminGuard` 调整为 `StaffGuard`）
  - `GET /api/v1/admin/ingredient-catalog/feed-materials`（新增，`StaffGuard`）

---

## 3. 第二层设计：统一 `IngredientProposal` 提案与方式 B 审核工作台

### 3.1 新建数据模型（Prisma Migration — 阶段 2 执行）
新增 `ingredient_proposal` 表（enums：`IngredientProposalAction = CREATE|UPDATE`、`IngredientProposalStatus = DRAFT|PENDING_REVIEW|APPROVED|REJECTED|DISCARDED`、`IngredientProposalSource = EXTERNAL_AGENT|WEB_ADMIN|HEALTH_AUDIT`）：
- 核心列：`id`、`action`、`ingredientType`、`targetIngredientId?`、`title`、`status`、`source`、`batchKey?`、`batchTitle?`（支持存量巡检批次归组筛选）、`schemaVersion`、`payload`（Json）、`rationale?`、`evidence?`（Json）、`baseSnapshot?`（Json）、`baseUpdatedAt?`、`reviewNote?`、`resultIngredientId?`、`resultSummary?`（Json）、`createdBy`、`submittedBy?`、`submittedAt?`、`reviewedBy?`、`reviewedAt?`、`createdAt`、`updatedAt`。

### 3.2 `UPDATE` 增量操作语义与请求体上限
- **`CREATE` 提案**：填写对应类型的模块字段即可。
- **`UPDATE` 提案（Patch + 集合增量 Ops 语义）**：
  - 标量字段只传需要修改的字段；
  - 多子项集合使用**增量操作对象**，避免全量回传导致误删或突破体积上限（单条食材营养映射实测可达 ~180KB）：
    - `tagOps: { add?, remove?, set? }`
    - `allergenTagOps: { add?, remove?, set? }`
    - `procurementSkuOps: { upsert?, deactivateIds? }`
    - `recommendedProductOps: { upsert?, deactivateIds? }`
    - `nutritionProfileOps: { upsert?, setPrimaryProfileId?, removeMappingIds? }`（支持按 `nutritionFoodId` 或 `preparationState` 定位，支持营养素局部字段 patch）
- **请求体上限**：提案接口单独放宽 JSON body limit 至 `1mb`，防止多档案 `CREATE` 触发 `413 Payload Too Large`。

### 3.3 无头图片上传接口
- 新增 `POST /api/v1/admin/ingredient-proposals/upload-image`（`AuthGuard, StaffGuard`）：
  - 校验文件非空（修复旧 `upload-diy-image` 缺文件时解引用崩溃 500）、MIME 白名单与大小上限；
  - 经 `TencentCosService.uploadImage` 上传并返回公开 CDN HTTPS `{ url, key }`；
  - 解决外部 Agent 无浏览器时无法上传补剂正面图/标签图/DIY 图/采购截图的断点。

### 3.4 统一 API 契约（`/api/v1/admin/ingredient-proposals`）

| 方法与路径 | 守卫 | 用途 |
|---|---|---|
| `GET /` | `StaffGuard` | 提案列表（支持 `status`/`action`/`ingredientType`/`source`/`batchKey`/`targetIngredientId`/`keyword`） |
| `POST /` | `StaffGuard` | 新建提案（支持 `submitForReview: true` 一步进待审） |
| `GET /:id` | `StaffGuard` | 读取提案详情 + 实时计算的字段级 Diff + 体检与影响面预览 +（已落库）回查报告 |
| `PATCH /:id` | `StaffGuard` | 更新 `DRAFT` / `REJECTED` 提案（支持 `expectedUpdatedAt` 乐观锁与 `submitForReview: true`） |
| `POST /:id/preview` | `StaffGuard` | 无副作用实时体检与下游影响预览 |
| `POST /:id/submit` | `StaffGuard` | `DRAFT / REJECTED → PENDING_REVIEW`（不因 WARNING 阻拦提交） |
| `POST /:id/upload-image` | `StaffGuard` | 无头上传证据/正面/标签/DIY 图片 |
| `POST /:id/approve` | **`AdminGuard`** | 原子审核通过并单事务落库 + 写入后全链路回查（支持显式 `forcePriceChange` / `confirmForce` / `reapproveGroup`） |
| `POST /batch-approve` | **`AdminGuard`** | 安全批量审核通过（服务端逐条强校验 `blockers === 0 && warnings === 0 && recipeImpactCount === 0` 且无并发冲突，任一不满足则跳过并说明原因） |
| `POST /:id/reject` | **`AdminGuard`** | 退回修改（必填 `reviewNote`） |
| `DELETE /:id` | `StaffGuard`（他人限定 `AdminGuard`） | 作废 `DRAFT / PENDING_REVIEW / REJECTED` 提案 |
| `POST /:id/reverify` | `StaffGuard` | 对已落库提案重跑全链路回查 |

### 3.5 去枷锁的精准门禁分级（BLOCKER vs WARNING/IMPACT）

**硬阻断（`BLOCKER` — 仅拦 `approve`，不拦草稿保存与 `submit`）**：
- 必填身份信息缺失或与现有原料重名（所有类型均走 `acquireIngredientNameLock`）；
- 计量单位/包装层级不闭合（字典外单位、倍数 ≤ 0、有 SKU/流水/食谱时强改 `baseUnit`）；
- 价格底线违规（`FOOD` 禁止手改单价；非食材误清零或折合单价 >5× 异常跳变且未显式确认 `forcePriceChange`）；
- 安全库存底线违规（启用采购或补剂商城在售且需入库时 `safetyStock` 为空）；
- **`FOOD` `CREATE`**：**仅当 `procurementEnabled === true` 时要求至少 1 条 `ProcurementSku`**（默认/首个 SKU 初始化成本价、禁止手填食材价）；`procurementEnabled === false` 允许 0 SKU（仅 `WARNING`）；
- **`SUPPLEMENT` `CREATE`**：**仅当 `procurementEnabled || supplementRetailEnabled` 时要求采购单位/倍数/采购价**；等价组留空或 `null` 仅为 `WARNING`（彻底废弃 `'__SKIP__'` 占位符）；
- **`PACKAGING`**：永不要求营养档案、饲料合规标签或商城字段；
- 营养档案硬错误（非法单位、宏量物理不可能、绑定不存在/废弃 `sourceRecordId`、`FOOD` `CREATE` 缺至少一份可用营养档案）；
- 补剂商城硬门槛（液体禁止开商城上架、开启商城缺形态/保质期/储存条件、同等价组启用采购 > 2 个）；
- 并发冲突（`UPDATE` 提案涉及字段与 `baseSnapshot` 不一致，需刷新复核或显式覆盖）；
- **`UPDATE` 增量门禁**：仅对本次 patch 触及的字段及新破坏的不变量阻断，绝不逼迫单点巡检修复补齐无关历史缺项。

**客观提醒与下游影响面（`WARNING / IMPACT` — 清晰展示给人知情放行）**：
- 营养值与来源偏差、4/9/4 能量反算偏差、生熟缺一、FEDIAF 缺项、未归等价组、未挂 SKU（未启用采购时）；
- 受影响的已发布/草稿食谱清单、共享营养档案拆分提醒、等价组将退回草稿提醒（审核台可勾选 `reapproveGroup`）、关停采购/商城的在用食谱与库存清单、受影响的包材配套规则、疑似漏标过敏原。

### 3.6 `approve` 原子事务与历史表兼容不变量
1. 事务内首步原子抢占：`tx.ingredientProposal.updateMany({ where: { id, status: 'PENDING_REVIEW' }, data: { status: 'APPROVED', ... } })`，`count === 0` 立即抛 `409 Conflict` 防双击重复落库。
2. 所有类型均调用 `acquireIngredientNameLock(tx, normalizedName)` 防 `brand/productModel = NULL` 并发重名。
3. 核验 `baseSnapshot` / `baseUpdatedAt` 防丢更新。
4. `inventoryTracked: true → false` 同事务调用 `inventoryService.clearNonStockedResidualInTx(tx, id, actorId)`。
5. 等价组变更走 `SupplementEquivalenceService.assignInTransaction`；营养变动走 `demoteForMemberNutritionChangeInTx`（或按审核人勾选 `reapproveGroup` 同事务重审）。
6. 审计与标签证据表 NOT NULL 约束兼容：
   - `IngredientCreationAudit`：`draftId` 为 NOT NULL（无 FK），写入 `draftId: proposal.id` 并在 `Ingredient.properties` 记录 `ingredientProposalId`；`AdminController.getAllIngredients` 的 `hasCreationAudit` 同时兼容识别 `APPROVED` 的 `CREATE` 提案；
   - `SupplementLabelEvidence`：`servingUnitsPerDose`、`conversionSnapshot`、`createdBy` 均为 NOT NULL——**仅当提案提供了有效标签证据且 `servingUnitsPerDose > 0` 时写入**，由服务端构造 `conversionSnapshot`。
7. 过敏原变更提交后立即调用 `allergenVocabularyService.invalidate()`。
8. 解耦 `SupplementVerificationService` 的核心核验逻辑（不依赖 `SupplementCreationDraft`），覆盖三类原料执行写入后全链路回查并存入 `resultSummary`。

---

## 4. 第三层设计：Admin-Web 统一工作台与彻底清理

### 4.1 管理后台界面重组（零 AI 按钮）
- **`/ingredients` 原料库主入口**：
  - 顶部按钮收口为：**「原料审核台（待审 N 条）」**、**「新增原料」**（直达工作台新建提案）、**「员工新增的采购商品」**；列表行 **「复制新增」** 进入预填的 `CREATE` 提案（不再绕过提案直接写库）。
  - 页签精简为 4 个：**标准原料** / **健康巡检**（复用同一后端评估器，并与 `IngredientReadiness.vue`、`SupplementShop/Catalog.vue` 互链不矛盾） / **标签体系** / **营养源入库**（**同时包含 `CfctSourceReviewPanel.vue` 与迁移过来的 USDA 手工按 FDC ID 导入**）。
- **侧边栏角标与冲突可见性**：
  - `adminMenu.ts` + `MainLayout.vue` + `workbenchApi.summary()` 增加 `ingredientProposals` 待审角标；
  - `Ingredients/index.vue`、`IngredientForm.vue`、`SupplementShop/Catalog.vue` 行内展示「有 N 条待审提案」提醒。
- **`/ingredients/proposals` 主从分栏审核工作台**：
  - 左侧紧凑待审队列（支持按状态/类型/动作/来源/`batchKey` 批次筛选）；
  - 右侧可视化审核与微调区（`UPDATE` 默认高亮改前→改后对比；并行展示体检项、影响面与原图/来源证据）；
  - 提供 **「通过并看下一条」**、**「退回修改」**、**「保存微调」** 及仅面向 0 阻断/0 提醒/0 食谱影响提案的 **「安全批量通过」**；
  - 按角色控制：对 `STAFF` 禁用「通过 / 退回 / 批量通过 / 作废他人」按钮并提示「需管理员审批」；
  - 旧路由重定向：`/ingredients/{food-create,supplement-drafts,ai-create,ai-agent}` → `/ingredients/proposals`；`/nutrition-governance` → `/ingredients?tab=nutrition-sources`。
- **升级日常人工表单**：
  - `IngredientForm.vue` 补齐补剂扩展字段、过敏原、最新入库与安全库存，**保持与 `SupplementShop/Catalog.vue` 嵌入时的 `:ingredient` / `@submit` / `@cancel` 契约向后兼容**；
  - 从 `IngredientNutritionDialog.vue` 彻底移除 **`Agent 添加档案`** 按钮、`IngredientNutritionWorkbenchDrawer` 引用与 `nutritionGovernanceApi` AI 调用。

### 4.2 彻底清理清单与共享保护边界

| 类别 | 清理范围 | 必须保留（严禁误删） |
|---|---|---|
| **Admin-Web 页面与组件** | `FoodStructuredCreationView.vue`、`admin-web/src/views/Ingredients/ai-agent/**`、`SupplementDraftPage.vue`、`SupplementOptionForm.vue`、`admin-web/src/api/{ingredientCreation,supplementDrafts}.ts`、`IngredientNutritionGovernancePanel.vue` 内 AI 匹配与旧补剂 OCR 页签及对应 `AgentBatchReviewPanel`、`FoodCandidatesTable`、`IngredientNutritionWorkbenchDrawer`、`SupplementDraftsTable`、`agentPurposes.ts` 中的 `SUPPLEMENT_LABEL` 用途项 | `CfctSourceReviewPanel.vue`、USDA FDC ID 手工导入、`nutritionGovernance.ts`（拆分或仅精简删去 AI 候选/旧补剂草稿方法，保留 `agent-*` 与 `sources/*` 供 `AgentConfig` 与 `RecipeDesigner` 使用）、**数据来源枚举 `SUPPLEMENT_LABEL`** |
| **Backend 服务与控制器** | `SupplementDraftAiService`、`supplement-draft-ai.{prompt,schema}.ts`、`SupplementLabelVisionService`、`SupplementLabelIntakeService`、`SupplementLinkPreviewService`、`SupplementAgentController`、`SupplementDraftController`、`IngredientCreationController` 及旧向导/旧补剂死路由、`NutritionGovernanceController` 上 AI 候选审核与旧补剂 OCR 路由 | **`ProcurementSkuDraftService`**（小程序共用）、`RecipeDesignerController` 上 `POST supplement-options` 与 `POST supplement-label/extract`（小程序共用）、`AgentProviderConfigService`、`AgentPromptConfigService`、`TrustedNutritionWebSearchService`、`DeepSeekWebSearchClient`、`domain/nutrition-governance/*`（20+ 脚本复用）、`NutritionGovernanceController` 上 `agent-settings*` / `agent-prompts` / `zhipu-image*` / `sources/*`、数据库迁移 `20261220030100` |
| **测试同步** | 更新 `backend/tests/regression/removed-ai-ingredient.spec.ts` 指向新统一提案落库服务；清理/迁移依赖旧控制器的 18 个后端测试及 `admin-web` Vitest / `node --test`（`ingredientManagementCenter.test.js`、`nutritionGovernanceWorkbench.test.js`、`nutritionGovernanceDeepSeekAgent.test.js`、`agentPurposes.spec.ts`） | 全量保留非原料 AI、小程序兼容与业务不变量测试 |
| **数据库表** | **不物理 `DROP` 任何表** | `ingredient_creation_draft`、`supplement_creation_draft`、`ingredient_check_run`、`ingredient_nutrition_candidate`、`supplement_nutrition_draft`、`nutrition_agent_review_job` 只读留档 |

---

## 5. 第四层设计：外部 Agent 通用技能与凭据约定

1. **新增通用技能 `.agents/skills/ingredient-lifecycle/SKILL.md`**：
   - 只写 **4 块高密度通用内容**：① 安全红线（严禁直写库、方式 B 交人审核）；② 三类原料业务与全链路关联速查表；③ 官方基座接口工具箱（按需自取，**不规定步骤顺序**）；④ 交付给人的审核摘要格式（改/增了什么 + 核心依据 + 体检提醒/影响面 + 可点击的 Web 审核链接）。
   - **凭据路径**：统一沿用仓库现有采购/发货技能标准 **`~/.sevenkitchen-auto-buy/config.json`**（调用 `POST /api/v1/auth/admin-login` 换取 Bearer Token），不再新建第二套凭据目录。
2. **清晰拆分与更新现有技能（消除抢活冲突）**：
   - 更新 `.agents/skills/README.md`、`.agents/skills/procurement-and-inventory/SKILL.md`、`references/00-tablet-api-and-wecom.md`、`references/04-ingredient-and-sku-onboarding.md`：
     - `procurement-and-inventory`：专注库存盘点/领用、日采/多渠道补货、物流验收退货、补剂市场选品比价、给已有原料新建采购 SKU；
     - `ingredient-lifecycle`：专注 `FOOD` / `SUPPLEMENT` / `PACKAGING` 标准原料的新增、编辑、健康巡检、营养档案、过敏原、等价组与提案提交；
     - 删除 `04-ingredient-and-sku-onboarding.md` 中“委派浏览器操作 `/ingredients/supplement-drafts` 点 AI 起草”和调用旧 `/admin/ingredient-creation/foods/*` 的过期指引。

---

## 6. 四阶段实施路线图（单模块工位、每阶段独立可回滚）

| 阶段 | 模块 | 核心交付 | 回滚方式 |
|---|---|---|---|
| **阶段 1** | 仅 `backend/` | 权限收紧 + 过敏原读写与缓存失效 + `Ingredient` 实体/仓储全字段 + 价格历史单位 Bug 修复 + 补剂上架/等价组/baseUnit/删除全链路保护 + 营养双向同步（含共享 Copy-on-Write 拆分）+ `full-profile` / `health-audit` / `ingredient-tools/nutrition-sources/*` / `feed-materials`（零 DB Migration） | 单次 revert 阶段 1 合并提交 |
| **阶段 2** | 仅 `backend/` | Prisma Migration 新增 `ingredient_proposal` + 统一提案 CRUD/增量 Ops/无头传图/实时预览与影响面/安全批量通过/原子落库与写入后回查 + 完整测试 | 回滚代码（新表无外键影响旧业务） |
| **阶段 3** | 仅 `admin-web/` | `/ingredients/proposals` 主从分栏审核工作台 + `/ingredients` 健康巡检与营养源入库（含 USDA 导入）+ 侧边栏角标与待审提醒 + `IngredientForm.vue` 升级 + 剥离 `IngredientNutritionDialog.vue` 中 AI 按钮 + 旧路由重定向 | 单次 revert 阶段 3 合并提交 |
| **阶段 4** | 先 `admin-web/` 后 `backend/` + `.agents/skills/` & `docs/` | 彻底删除旧壳、旧内置原料 AI、死接口与过期测试（保留全部共享与小程序兼容资产）；更新 `removed-ai-ingredient.spec.ts`；上线 `ingredient-lifecycle` 技能并更新活文档 | 按独立提交分别回滚 |

---

## 7. 双路红队复审修订总表（已全部核实并闭环）

| 级别 | 发现的问题（经实码核验） | 修订落点 |
|---|---|---|
| **P0** | 删除 `RecipeDesignerController` 上 `supplement-options`/`supplement-label/extract` 会导致小程序 `supplement-library.vue` 404 | §0、§4.2：保留两后端接口给小程序兼容，仅删除 Web 端 `SupplementOptionForm.vue` 与调用 |
| **P0** | `AdminController` 允许 `STAFF` 直接写原料，`NutritionFoodController` 甚至只挂 `AuthGuard`（`CUSTOMER` 可改营养） | §2.1：全部正式写接口收紧为 `AdminGuard` |
| **P0** | `GET /admin/ingredients/health-audit` 若注册在 `AdminController` 之后会被 `GET ingredients/:id` 截胡 | §2.6：静态子路由控制器严格注册在 `AdminController` 之前 |
| **P0** | 共享 `NutritionFood` Copy-on-Write 拆分若直接删旧映射会触发 `@@unique` 碰撞并弄坏食谱保存校验 | §2.2：加锁递增 `version` + 旧映射降为 `isPrimary: false` 留存 + 迁移未发布草稿与历史偏好 |
| **P0** | `IngredientCreationAudit.draftId` 与 `SupplementLabelEvidence.{servingUnitsPerDose,conversionSnapshot}` 均为 NOT NULL | §3.6：传 `draftId: proposal.id` 并在有完整证据时才写 `SupplementLabelEvidence` |
| **P0** | 删除保护漏查 `GlobalConfig` 顶层列与 `packagingDeductionConfig` 12 处槽位、双列引用及级联误删表 | §2.5：逐表逐列补齐全链路删除检查与单测更新 |
| **P0** | `IngredientNutritionDialog.vue` 藏有 `Agent 添加档案` 按钮与 `IngredientNutritionWorkbenchDrawer` 依赖 | §4.1、§4.2：彻底剥离并保持手动档案管理可用 |
| **P0** | `nutritionGovernanceApi` 被 `AgentConfig` / `RecipeDesigner` 共用；`SUPPLEMENT_LABEL` 数据枚举被食谱依赖 | §0、§4.2：精确拆分保留公共配置与数据枚举，仅退场 AI 用途项与原料 AI 接口 |
| **P0** | 现网传图 `upload-diy-image` 仅限 `AdminGuard` 且缺文件校验会 500，阻断无头外部 Agent 传图 | §3.3：新增 `StaffGuard` 可用的 `POST /ingredient-proposals/upload-image` |
| **P0** | USDA 手工按 FDC ID 导入藏在即将下线的「食材匹配」页签；`复制新增` 绕过提案 | §4.1：USDA 导入迁入「营养源入库」页签；`复制新增` 改为预填新建提案 |
| **P0** | `removed-ai-ingredient.spec.ts` 硬断言旧 commit 服务路径；vitest + `node --test` 多处耦合 | §4.2：阶段 4 同步更新回归防线与受影响测试 |
| **P1** | `IngredientService.updateIngredientPrice` 把整瓶价直接写入每基准单位成本历史 | §2.3：统一除 `purchaseToBaseRatio` 并在同一事务写入 |
| **P1** | 旧版 4 个死板硬门禁（食材无条件强制 SKU、补剂无条件强制采购价、`'__SKIP__'` 占位符、全量编辑阻断） | §3.5：全部解除，改为按开关启用触发 + `UPDATE` 增量门禁 |
| **P1** | `UPDATE` 全量传数组易误删子项且营养映射易超 100KB 报 413 | §3.2：集合改增量 Ops 语义 + 提案接口 body limit 放宽至 `1mb` |
| **P1** | 并发双击/NULL 重名/丢更新/`inventoryTracked→false` 清库存/`baseUnit` 改单位/等价组退回/非事务 `updateCatalogItem` | §2.3、§3.6：全部补齐事务内原子不变量 |
| **P1** | `IngredientService` 手写单测构造、`PrismaIngredientRepository.save` 漏写 `supplementRetailEnabled` | §2.3：依赖 `@Optional()`、实体用尾部可选 `supplementMeta` 对象参数 |
| **P1** | `procurement-and-inventory` 技能触发词冲突、旧浏览器填表指引、凭据路径不一致 | §5：清晰拆分职责边界，统一沿用 `~/.sevenkitchen-auto-buy/config.json` |
| **P1** | 存量巡检批量 15–30 条提案审核效率与防撞车提示 | §3.4、§4.1：主从分栏 + 批次筛选 +「通过并看下一条」+ 安全批量通过 + 角标与行内待审提示 |
| **P2** | `AllergenVocabularyService` 5 分钟缓存失效、`SupplementVerificationService` 解耦、`health-audit` 防 5.8MB 膨胀、角色按钮禁用、`Catalog.vue` 兼容、`adminMenu` 搜索词 | §2.4、§2.6、§3.6、§4.1：全部纳入对应阶段 |

---

## 8. 明确留给实施阶段（Builder）决定的工程细节
- `IngredientProposal` 的索引组合、默认分页大小与内部 TypeScript 类型拆分；
- 审核工作台前端子组件拆分与 Diff 表格视觉样式；
- `health-audit` 批量查询与防 N+1 优化细节；
- `domain/ingredient-creation/*` 纯规则文件的最终目录归置；
- 各阶段新增单元测试/集成测试的组织方式。
