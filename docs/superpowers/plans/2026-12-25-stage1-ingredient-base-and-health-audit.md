# 施工计划：阶段 1 — 原料统一基座修补、全貌查询与健康巡检（仅 Backend）

- **日期**：2026-12-25
- **对应设计方案**：`docs/superpowers/specs/2026-12-25-unified-ingredient-workbench-design.md`（§2 第一层）
- **范围**：**严格仅修改 `backend/`**（零 `admin-web/`、零 `miniapp/`、**零 Prisma Schema Migration**）
- **执行方式**：独立任务工位，小步提交，每一步可独立验证与回滚；阶段 1 整体零数据库结构变更，回滚只需单次 revert 合并提交。

---

## 0. 开工前准备与基线

1. **新开工位**（主工作区只读，绝不在 `main` 上写代码）：
   ```bash
   cd /Users/zhaochen/Documents/SevenKitchen
   bash scripts/session.sh start "原料统一基座阶段一" --slug ingredient-base-stage1
   ```
2. **确认基线**（联调/开发期间严禁跑 `npm run build`，因 `deleteOutDir: true`）：
   ```bash
   cd <worktree>/backend
   npx tsc --noEmit && npm test
   ```
   若存在历史红灯，记录基线用例名，区分“原有失败”与“新增失败”。

---

## 1. 子任务 1.1：RBAC 权限收紧与目录守卫对齐

### 修改文件
1. **`backend/src/interfaces/controllers/admin.controller.ts`**
   - 保持类级别 `@UseGuards(AuthGuard, StaffGuard)`（读接口仍对 `STAFF` 开放）；
   - 为以下正式原料写接口显式加上 `@UseGuards(AdminGuard)`：
     - `POST /api/v1/admin/ingredients`
     - `PUT /api/v1/admin/ingredients/:id`
     - `PUT /api/v1/admin/ingredients/:id/price`
     - `DELETE /api/v1/admin/ingredients/:id`
2. **`backend/src/interfaces/controllers/nutrition-food.controller.ts`**
   - 将类级别守卫从 `@UseGuards(AuthGuard)` 收紧为 `@UseGuards(AuthGuard, StaffGuard)`（封堵 `CUSTOMER` 越权访问与篡改漏洞）；
   - 为以下全部写操作方法显式加上 `@UseGuards(AdminGuard)`：
     - `POST /api/v1/nutrition-foods`
     - `PATCH /api/v1/nutrition-foods/:id`
     - `DELETE /api/v1/nutrition-foods/:id`
     - `PATCH /api/v1/nutrition-foods/:id/verify`（保持）
     - `PATCH /api/v1/nutrition-foods/:id/deprecate`
     - `POST /api/v1/nutrition-foods/usda/import`
     - `POST /api/v1/nutrition-foods/:id/mappings`
     - `PATCH /api/v1/nutrition-foods/:id/mappings/:ingredientId`
     - `DELETE /api/v1/nutrition-foods/:id/mappings/:ingredientId`
3. **`backend/src/interfaces/controllers/ingredient-catalog.controller.ts`**
   - 将类级别守卫从 `@UseGuards(AuthGuard, AdminGuard)` 调整为 `@UseGuards(AuthGuard, StaffGuard)`（允许营养师/外部 Agent 只读查询合规目录）；
   - 注入 `FeedMaterialCatalogService`（`backend/src/domain/ingredient/feed-material-catalog.service.ts`），新增只读路由 `GET /api/v1/admin/ingredient-catalog/feed-materials`（与现有 `feed-additives` 同构，支持 `?q=` 查询）。

---

## 2. 子任务 1.2：过敏原标签管理员读写接口与缓存失效

### 修改 / 新增文件
1. **`backend/src/application/health/allergen-vocabulary.service.ts`**
   - 新增 `listEnabledTags()`：按 `commonRank asc` 返回所有 `enabled: true` 的 `AllergenTag`（`id`, `code`, `name`, `aliases`, `category`, `commonRank`）。
   - 新增 `suggestAllergensForName(name: string)`（纯匹配辅助，返回名称命中 `aliases` / `name` 的推荐标签列表，供体检与全貌使用）。
   - 新增 `setIngredientAllergenTags(ingredientId: string, allergenTagIds: string[], source: 'MANUAL' | 'AUTO' = 'MANUAL', tx?: Prisma.TransactionClient)`：
     - 校验原料存在（未传 `tx` 时查库）；
     - 去重后校验全部 `allergenTagIds` 均存在于 `AllergenTag` 且 `enabled: true`（缺失或停用抛 `BadRequestException`）；
     - 在事务内差量增删 `IngredientAllergenTag`（保留未变动的既有记录与来源）；
     - **事务提交后必须调用 `this.invalidate()`**（如传入外部 `tx`，由调用方在事务外调用 `invalidate()`），确保 5 分钟内存缓存立即生效。
2. **新增或挂载控制器接口**（建议放在子任务 1.4 的 `IngredientWorkbenchReadController` 同级或独立 `AdminAllergenController`，并确保注册在 `AdminController` **之前**）：
   - `GET /api/v1/admin/allergens`（`AuthGuard, StaffGuard`）
   - `PUT /api/v1/admin/ingredients/:id/allergens`（`AuthGuard, AdminGuard`，校验 `{ allergenTagIds: string[], source?: 'MANUAL' | 'AUTO' }` DTO）

---

## 3. 子任务 1.3：`Ingredient` 实体/仓储全字段、价格历史 Bug 修复、风控收口与营养双向同步

### 修改文件
1. **`backend/src/domain/ingredient/ingredient.entity.ts`**
   - 在现有 30 个位置参数末尾增加**可选 `supplementMeta?: IngredientSupplementMeta` 对象参数**，包含：
     - `physicalForm?: IngredientPhysicalForm | null`
     - `isOilBased?: boolean`
     - `shelfLifeMonths?: number | null`
     - `storageCondition?: string | null`
     - `openedShelfLifeDays?: number | null`
   - 保持全部现有位置参数签名不变，确保既有调用方与测试零破坏。
   - 在实体属性与更新方法上同步暴露上述字段（含既有 `supplementRetailEnabled`）。
2. **`backend/src/infrastructure/repositories/prisma-ingredient.repository.ts`**
   - `toDomain` 映射完整回填 `supplementRetailEnabled` 与 `supplementMeta` 5 个字段；
   - `save` 持久化数据时**补齐写入** `supplementRetailEnabled`、`physicalForm`、`isOilBased`、`shelfLifeMonths`、`storageCondition`、`openedShelfLifeDays`（修复现网漏写 `supplementRetailEnabled` 的缺陷）。
3. **`backend/src/infrastructure/repositories/in-memory-ingredient.repository.ts`**
   - 同步补齐上述 6 个补剂扩展字段的保存与克隆读写，保持内存仓储与 Prisma 仓储行为一致。
4. **`backend/src/application/supplement-shop/supplement-equivalence.service.ts`**
   - 新增事务内方法 `demoteForMemberNutritionChangeInTx(tx, ingredientId, actorId, reason)`：
     - 查询该原料当前所属 `SupplementEquivalenceGroup`；
     - 若组存在且状态为 **`APPROVED` 或 `PENDING_REVIEW`**，在同一 `tx` 内将其置为 `status: 'DRAFT'`, `reviewedBy: null`, `reviewedAt: null`, `reviewNote: null`（保持 `isActive: true`），并插入 `SupplementEquivalenceGroupAudit` 审计记录；
     - 返回 `{ demoted: boolean, groupId?: string, previousStatus?: string }` 供调用方回报提示或预览。
5. **`backend/src/application/nutrition-food/nutrition-food.service.ts`**
   - 新增 `syncIngredientNutritionToPrimaryFoodInTx(tx, params)`（供 `IngredientService` 及阶段 2 提案落库复用）：
     - 入参：`{ ingredientId, ingredientName, ingredientType, nutritionProfile, actorId, preparationState? }`；
     - `PACKAGING` 类型直接返回 `{ action: 'SKIPPED' }`；
     - 查本原料主映射（`isPrimary: true`）：
       - **0 条主映射**：在事务内加名称锁，创建专属 `NutritionFood`（`dataSource: 'MANUAL'`, `status: 'VERIFIED'`, `verifiedBy: actorId`, `verifiedAt: now`, 名称截断 ≤ 200 字符，`version` 防碰撞）+ `NutritionFoodMapping(isPrimary: true)`，返回 `{ action: 'CREATED', nutritionFoodId }`；
       - **1 条主映射且 `mappingCount === 1`**：原位更新 `NutritionFood.nutritionData`（保留既有字段元信息兼容），返回 `{ action: 'UPDATED', nutritionFoodId }`；
       - **共享档案 `mappingCount > 1`（Copy-on-Write 拆分）**：
         1. 加事务级名称锁（`pg_advisory_xact_lock`），在同 `(name, dataSource)` 下查 `max(version)` 生成 `version = max + 1`（或安全截断专属名）的新 `NutritionFood`（`status: 'VERIFIED'`）；
         2. 新建主映射 `(newFoodId, ingredientId, isPrimary: true)`；
         3. 将旧映射 `(oldFoodId, ingredientId)` **更新为 `isPrimary: false`（绝不物理删除，避免破坏食谱校验 `RecipeService.validateIngredientNutritionFoodMappings`）**；
         4. 迁移该原料关联的 **未发布 `DRAFT` `DesignRecipeItem`**、`IngredientNutritionProfileHistory`（unique `ingredientId`）及 `IngredientNutritionPreparationHistory`（unique `[ingredientId, nutritionFoodId]`，处理目标冲突）指向 `newFoodId`；
         5. 返回 `{ action: 'FORKED', previousNutritionFoodId: oldFoodId, nutritionFoodId: newFoodId, migratedDraftItemCount }`。
   - 改造 `NutritionFoodService.update()`：同步 `Ingredient.nutritionProfile` 给主映射原料时，若原料为已归组补剂且营养数据变动，调用 `SupplementEquivalenceService.demoteForMemberNutritionChangeInTx`（以 `@Optional()` 注入避免破坏单测）。
6. **`backend/src/application/ingredient/ingredient.service.ts`**（同步在 `AppModule` 装配新 `@Optional()` 依赖）：
   - 构造函数末尾追加 `@Optional()` 依赖：`nutritionFoodService?: NutritionFoodService`、`supplementEquivalenceService?: SupplementEquivalenceService`、`supplementDosageService?: SupplementDosageService`、`inventoryService?: InventoryService`（保留原有位置参数顺序，确保现有手写构造的单测不破）。
   - **DTO 扩展**：`UpdateIngredientDto` 补齐 `physicalForm`、`isOilBased`、`supplementRetailEnabled`、`shelfLifeMonths`、`storageCondition`、`openedShelfLifeDays`、`confirmForce?: boolean`、`forcePriceChange?: boolean`、`operatorId?: string`。
   - **`updateIngredient` 统一风控与同步**：
     - `FOOD` 改价保护：仅当 `dto.currentPricePerPurchaseUnit !== undefined` 且 `|nextPrice - existingPrice| > 1e-6` 时抛 `BadRequestException`（避免表单原样回传旧价报错）。
     - `SUPPLEMENT` / `PACKAGING` 改价保护：当单价或 `purchaseToBaseRatio` 发生变化时，校验防归零与 **折合每基准单位成本（`price / ratio`）的 5 倍异常跳变**（`forcePriceChange` 可显式放行）；并在同一事务内通过 `IngredientCostHistoryService` 写入**折合每基准单位成本**的 `IngredientPriceHistory`。
     - `baseUnit` 修改保护：除 `ProcurementSku` 外，补查 `InventoryLedgerEntry` 与 `RecipeItem`；任一存在均抛 `BadRequestException`。
     - `supplementRetailEnabled` **开启**：写库前调用纯函数 `evaluateSupplementIssues`（来自 `supplement-catalog-issues.ts`）与 `SupplementDosageService.resolveConcentration` 拦截硬问题，**严禁调用非事务的 `SupplementCatalogService.updateCatalogItem`**；同时把 **`nextSupplementRetailEnabled`** 传入 `resolveSafetyStockForPersistence` 与 `shouldEnforceSafetyStock` 判定（修复现网硬编码 `existing.supplementRetailEnabled` 的漏洞）。
     - `supplementRetailEnabled` 或 `procurementEnabled` **关闭**：检查在用食谱引用、剩余库存余额及（商城关停时）是否等价组内最后在售项；未传 `confirmForce: true` 时抛结构化 `ConflictException({ code: 'CONFIRM_FORCE_REQUIRED', ... })`。
     - `nutritionProfile` 变更：在同一事务内调用 `syncIngredientNutritionToPrimaryFoodInTx`；若该原料为 `SUPPLEMENT` 且有效营养成分变化，同事务调用 `demoteForMemberNutritionChangeInTx`。
     - 事务内衔接 `inventoryTracked: true → false` 的 `onBecameUntrackedInTx` 回调。
   - **`updateIngredientPrice` 修复账目 Bug**：
     - 改为计算并校验**折合每基准单位成本**（`price / purchaseToBaseRatio`）的 5 倍异常跳变；
     - 在同一事务内写入 `IngredientPriceHistory`，记录 `oldCostPerBaseUnit` / `newCostPerBaseUnit`（修复现网直接写整瓶价的 100×~500× 误差）。
   - **`deleteIngredient` 全链路引用保护**：
     - 在现有 5 表检查基础上补查：`inventoryLedgerEntry`、`inventoryAllocationLine`、`inventoryStocktakeLine`、`inventoryAdjustment`、`purchaseRecord`、`purchaseOrderImportLine`、`purchaseOrderMatchAlias`、`ingredientPriceChange`、`supplementOrderItem`（`OR: [{ ingredientId: id }, { sourceIngredientId: id }]`）、`orderShipmentPackage`（`OR: [{ boxIngredientId: id }, { thermalBagIngredientId: id }]`）、`globalConfig`（顶层 `defaultProductLabelId` / `defaultIcePackId` + `packagingDeductionConfig` JSON 内全部 12 处包材槽位）。
     - 注意对 mock 环境下可选表方法做清晰封装（或同步补齐 `ingredient-delete.spec.ts` mock），确保测试真实覆盖全部检查项。
7. **`backend/src/interfaces/controllers/admin.controller.ts`**
   - 更新 `buildIngredientDetailResponse` / `getAllIngredients` 返回新增补剂扩展字段；
   - 调用 `updateIngredient` 时透传 `confirmForce`、`forcePriceChange` 与 `operatorId`。

---

## 4. 子任务 1.4：统一只读基座 — 全貌查询、全库健康巡检与营养源工具

### 新增文件
1. **`backend/src/application/ingredient/packaging-config-references.ts`**（纯函数/轻量扫描器）
   - 解析 `GlobalConfig.{defaultProductLabelId, defaultIcePackId, packagingDeductionConfig}`（覆盖全部 12 处包材槽位）与 `SupplementPackagingRule`；
   - 提供 `findPackagingReferences(ingredientId, globalConfig, rules)`（给 `deleteIngredient`、`full-profile`、`health-audit` 及阶段 2 影响预览共用，避免多处复制粘贴）。
2. **`backend/src/application/ingredient/ingredient-health-audit.service.ts`**
   - 复用既有评估逻辑（`IngredientReadinessService` 的 FEDIAF 2025 覆盖评估、`evaluateSupplementIssues` 补剂商城体检、`requiresIngredientSafetyStock`、`AllergenVocabularyService.suggestAllergensForName`、`packaging-config-references.ts`）。
   - 覆盖通用、营养、食材、补剂、包材五组确定性检查项：
     - 通用：合规标签缺漏/不在目录、需入库且启用缺安全库存、疑似重名、单位异常；
     - 营养（`FOOD`/`SUPPLEMENT`）：无主营养档案、主档案 `PENDING`、主档案与本体 `nutritionProfile` 不同步、FEDIAF 关键营养素缺失、宏量/热量 4-9-4 异常、补剂缺默认目标或浓度缺失；
     - 食材：启用采购无 `ProcurementSku`、成本价为 0、名称命中常见过敏原未标注、生熟档案缺一；
     - 补剂：商城上架体检问题、液体误开商城、未归等价组或组非 `APPROVED`、同等价组启用采购超限、缺正面/标签证据图、开 DIY 缺链接或主图；
     - 包材：耗材缺 `weightG`、泡沫箱缺 `maxCapacityG`、启用采购但未挂载任何外箱/补剂包材规则、单价为 0。
   - **内存安全硬约束**：绝不在响应中返回原始 `nutritionData` 大对象，仅返回紧凑的 `summary` 统计与逐项 `{ ingredientId, name, type, severity, issues[] }`。
   - 支持单条模式（`auditSingle(ingredientId)`）与全库筛选分页模式（`auditAll(filters)`，支持 `type`, `severity`, `issueCode`, `onlyActive`, `keyword`, `page`, `pageSize`）。
3. **`backend/src/application/ingredient/ingredient-full-profile.service.ts`**
   - 聚合单条原料全貌：`ingredient`（全字段）、`nutritionProfiles`（全部 `NutritionFood` 映射 + 主/次 + 同步一致性 + `nutritionData`）、按类型关联（`FOOD`: `procurementSkus` + `recommendedProducts` + `allergens`；`SUPPLEMENT`: `latestEvidence` + `equivalenceGroup` + 同组成员摘要 + `catalogIssues` + DIY + 匹配包材规则；`PACKAGING`: `packagingReferences`）、`inventorySummary`、`creationAudit`（兼容历史 `IngredientCreationAudit`）、`recipeUsages`（已发布/草稿食谱清单）、`healthAudit`（调用 `auditSingle`）；预留 `pendingProposals: []` 字段待阶段 2 接入。
4. **`backend/src/interfaces/controllers/ingredient-workbench-read.controller.ts`**
   - `@Controller('api/v1/admin')`、`@UseGuards(AuthGuard, StaffGuard)`
   - 暴露：
     - `GET ingredients/health-audit`
     - `GET ingredients/:id/full-profile`
     - `GET allergens`
     - `PUT ingredients/:id/allergens`（方法级 `@UseGuards(AdminGuard)`）
   - **注册顺序硬约束**：在 `backend/src/app.module.ts` 的 `controllers` 数组中，**必须注册在 `AdminController` 之前**，防止 `ingredients/health-audit` 被 `AdminController` 的 `GET ingredients/:id` 截胡！
5. **`backend/src/interfaces/controllers/ingredient-tools.controller.ts`**
   - `@Controller('api/v1/admin/ingredient-tools/nutrition-sources')`、`@UseGuards(AuthGuard, StaffGuard)`
   - 薄封装复用现有 `IngredientCreationCandidateService`、`IngredientCreationOnlineService`、`IngredientCreationMergeService` 与 `PrismaService`：
     - `POST search`（支持 `ranked` / `raw` / `library` 模式）
     - `GET :recordId`（读取单条 `NutritionSourceRecord` 完整数值与来源元数据）
     - `POST search-online`（白名单联网检索并写入 `NutritionSourceRecord`）
     - `POST merge`（无状态多源合并计算，产出标准 `NutritionProfileV2` 与证据清单）
   - 注意：本阶段**不删除**现有 `IngredientCreationController`（保留兼容直至阶段 4 切换完）。
6. **`backend/src/app.module.ts`**
   - 注册 `IngredientHealthAuditService`、`IngredientFullProfileService`、`IngredientWorkbenchReadController`（strictly before `AdminController`）、`IngredientToolsController`；确认 `IngredientService` 依赖装配就绪。

---

## 5. 子任务 1.5：测试覆盖与验收标准

### 必须新增 / 更新的测试文件
1. **RBAC 权限测试**：`STAFF` 调 `POST/PUT/DELETE /admin/ingredients*`、`PUT :id/allergens`、`PATCH /nutrition-foods/:id` 返回 403；`CUSTOMER` 调 `NutritionFoodController` 任何接口返回 403；`STAFF` 调 `full-profile`、`health-audit`、`allergens`、`feed-materials`、`ingredient-tools/*` 正常放行。
2. **过敏原读写与缓存失效测试**：启用标签写入、停用/不存在标签拒收、写后立即调用 `invalidate()`。
3. **营养双向同步 + Copy-on-Write 拆分测试**：
   - 0 主映射 → 新建专属 `MANUAL`/`VERIFIED` `NutritionFood` + 主映射；
   - 单映射 → 原位更新 `NutritionFood.nutritionData`；
   - 多原料共享 → 事务内生成不撞 unique 的新档案、旧映射保留为 `isPrimary: false`、未发布草稿 `DesignRecipeItem` 与历史偏好平滑迁移、另一条共享原料营养完全不变。
4. **价格历史修复 & 风控测试**：
   - `updateIngredientPrice` 与 `updateIngredient` 写入 `IngredientPriceHistory` 为 `price / purchaseToBaseRatio`；
   - `FOOD` 回传原价不报错，改价被拦截；
   - `SUPPLEMENT` 换大瓶价翻倍但折合单价不变时不被误拦；
   - `supplementRetailEnabled` 开启触发上架体检与安全库存必填；关闭触发 `CONFIRM_FORCE_REQUIRED`；
   - 补剂营养改动同步把 `APPROVED` 和 `PENDING_REVIEW` 等价组退回 `DRAFT` 并写审计（含 `NutritionFoodService.update` 路径）；
   - `baseUnit` 在有流水/食谱引用时禁止修改。
5. **删除全链路保护测试**（更新 `backend/tests/application/ingredient/ingredient-delete.spec.ts`）：逐项验证新增的 11 类引用（含 `GlobalConfig` 顶层与 JSON 12 槽位、双列引用）均被拦截并返回可读中文清单。
6. **路由注册与只读接口测试**：
   - 验证 `health-audit` 在 `AppModule` 注册顺序严格位于 `AdminController` 之前，不会被 `:id` 截胡；
   - 验证 `health-audit` 响应不包含原始 `nutritionData` 大对象；
   - 验证 `full-profile` 按 `FOOD` / `SUPPLEMENT` / `PACKAGING` 正确聚合全部关联。

### 验收命令（阶段 1 结束前必跑）
```bash
cd backend && npx tsc --noEmit && npm test
```
> 严禁在联调期间跑 `npm run build`。

### 阶段 1 完成标准
1. `npx tsc --noEmit` 零错误。
2. `npm test` 全部通过（相比阶段 1 基线零新增失败）。
3. `git diff --stat` 仅包含 `backend/` 目录内文件（零 `admin-web/`、零 `miniapp/`、零 Prisma migration）。
4. 合并 `main` 后部署后端，实测 `GET /api/v1/admin/ingredients/health-audit` 返回 200 且紧凑可控、`GET /api/v1/admin/ingredients/:id/full-profile` 对三类各抽检 1 条数据完整。
