---
name: ingredient-lifecycle
description: >-
  SevenKitchen 统一外部 Agent 原料生命周期技能：覆盖食材（FOOD）、补剂（SUPPLEMENT）、包材（PACKAGING）
  三类标准原料的新增、编辑、存量健康巡检、营养档案（含生熟双态与共享拆分）、过敏原、合规目录、补剂等价组、
  标签证据上传及向 Web「原料审核工作台」提交提案（IngredientProposal）。
  Triggers on: 新增标准原料、编辑原料档案、补齐营养档案/过敏原/安全库存/等价组、全库原料健康巡检、提交原料审核提案、
  create/edit/audit FOOD, SUPPLEMENT, or PACKAGING ingredients in SevenKitchen.
---

# 七号厨房 · 原料生命周期通用技能（外部 Agent 版）

本技能提供三类标准原料（`FOOD` 食材 / `SUPPLEMENT` 补剂 / `PACKAGING` 包材）的**安全边界、领域与字段速查、官方基座接口工具箱与审核摘要格式**。**不规定固定步骤顺序**——由你根据当前任务自行组合调用官方工具。

---

## 1. 安全红线与职责边界

1. **严禁直写数据库**：所有读写一律走生产官方 HTTP 接口；正式落库只通过统一提案队列 **`IngredientProposal`**（`source: "EXTERNAL_AGENT"`）。
2. **严禁自行审批通过**：你只负责查证、传图、校验预览并提交提案至待审（`submitForReview: false` 先存草稿 → `/preview` 确认 **0 硬阻断** → 再调用 `/submit`）。**所有「审核通过 / 退回 / 批量通过」一律由管理员在 Web 原料审核工作台人工完成**（`https://sevenkitchen.cloud/ingredients/proposals?id=<id>`；严禁发裸 IP `1.14.3.2` 链接）。
3. **强制「先查全貌体检 → 先草稿预览 → 零阻断再送审」**：
   - 修改任何已有原料（`UPDATE`）前，必须先调用 `GET /admin/ingredients/:id/full-profile` 检查原档案的历史体检红灯与字段快照：若原档案本身存在硬阻断缺项（例如商城在售补剂缺 `storageCondition`）或成对联动字段（例如改补剂展示单位 `unitDisplayLabel` 时必须同步更新 `properties.display_unit` 与 `properties.serving_unit_label`），必须在本次提案中一并补齐。
   - **一律两步送审**：先以 `submitForReview: false` 创建草稿，再调用 `POST /admin/ingredient-proposals/:id/preview` 逐项核对 `blockers` 与 `warnings`，确认 `blockers` 为空（且可消除的 `warnings` 已修复）后再调用 `POST /admin/ingredient-proposals/:id/submit`。后端提交接口也会直接拦截所有数据类硬阻断，严禁把带硬阻断的半成品提案推入待审队列。
4. **凭据安全与认证**：从 `~/.sevenkitchen-auto-buy/config.json`（权限 `0600`）的 `sevenkitchen` 节点读取账号与环境地址，调用 `POST /api/v1/auth/admin-login`（请求体 `{ "username": "...", "password": "..." }`），取响应 **`data.token`** 作为 Bearer Token；严禁把账号、密码或 Token 回显到对话或写入仓库。
5. **与 `procurement-and-inventory` 的清晰分工**：
   - **`ingredient-lifecycle`（本技能）**：三类标准原料的新增提案、编辑提案、健康巡检整改、营养档案、过敏原、合规目录、等价组与标签证据。
   - **`procurement-and-inventory`**：库存盘点与领用、日采与多渠道补货、物流追踪与拆箱验收/退换货、补剂市场选品排雷比价、给**已有标准原料**新增采购商品（SKU）。
   - **`diy-affiliate-links`**：DIY 补剂推荐购买链接（京东联盟永久链接 / 淘宝联盟淘口令 / iHerb 官方链接）的选品、转链与巡检；最终落库仍走本技能的 `IngredientProposal` 提案队列。

---

## 2. 三类原料领域与关键字段速查表

| 原料类型 | 核心 `payload` 字段与类型不变量 | 关联子项 / 合规 / 下游挂载 |
| :--- | :--- | :--- |
| **`FOOD`（食材）** | `baseUnit`（`G`/`ML`/`PCS`）；`properties.edible_yield_rate`（**小数范围 `(0, 1]`，如 `0.85`、`1.0`**）；`inventoryTracked`（除饮用水等特殊项外默认 `true`）；`safetyStock`（商超当日达稳定款默认 `0`，线上快递按「物流天数 + 2～3 天缓冲」）。**`CREATE` 时若传 `purchaseToBaseRatio` 须为 `1`，且禁止填写大于 0 的 `currentPricePerPurchaseUnit`**（食材成本走采购 SKU）。 | • 生/熟营养档案（`RAW`/`COOKED` 优先配齐；支持双向同步，共享档案修改时自动 Copy-on-Write 拆分）。<br>• 采购商品 SKU（仅 `procurementEnabled: true` 时校验必填；关闭时允许 0 条并给提醒）。<br>• 合规目录：《饲料原料目录》（`feed-materials`），写入 **`properties.label_category`** + **`properties.label_names`**（字符串数组）。<br>• 过敏原标签（`allergenTagOps`：禽肉/畜肉/鱼虾贝/蛋奶/谷物/豆类/坚果等必核）。<br>• 可选 DIY 推荐商品（`diyEnabled: true` + `recommendedProductOps`）。 |
| **`SUPPLEMENT`（补剂）** | `baseUnit` 与 `unitDisplayLabel` 1:1（`PCS↔粒/片/滴`、`ML↔ml`、`G↔g`）；`physicalForm`（枚举：**`POWDER \| TABLET \| CAPSULE \| LIQUID`**）；`shelfLifeMonths`（原厂保质期月数）；`storageCondition`；`isOilBased`；`openedShelfLifeDays`。**注意：`servingUnitsPerDose`（标签每份含多少粒/滴/g/ml）必须放在 `evidence` 中，不要放在 `payload` 里！** | • 三开关矩阵：`procurementEnabled`（生产采购）/ `diyEnabled`（家庭 DIY 推荐，液体/固体均可）/ `supplementRetailEnabled`（补剂商城上架——**必须非液体**、内容物与胶囊壳全安全、填齐 `shelfLifeMonths` 与储存条件）。<br>• 合规目录：《饲料添加剂品种目录》（`feed-additives`）或《饲料原料目录》，写入 `properties.label_category` + `properties.label_names`。<br>• 等价组使用标量字段：**`payload.equivalenceGroupId`**（留空/`null` 代表暂不归组，**严禁传 `'__SKIP__'`**）与 **`payload.equivalencePriority`**；同口径 = 营养素 × 形态/来源/成分谱（纯 DHA 不并入 EPA+DHA 组）。<br>• 标签证据 `evidence`：`frontImageUrl`、`labelImageUrl`、`productUrl`、`productName`、**`servingUnitsPerDose`（须 > 0 才会持久化整条标签证据记录）**、`labelText`、`selectionSnapshot`、`sourceRecordIds`、`notes`、`attachments`。 |
| **`PACKAGING`（包材）** | **仅限随单消耗品**：新增必填 **`properties.is_consumable: true`**（嵌套在 `properties` 内，snake_case；设备/厨具/周转箱等固定资产走 `procurement-and-inventory` 手册 `06`）。`weightG`（单件自重，必填）；外箱类 `maxCapacityG`（最大承重，必填）。 | • 开启 `procurementEnabled` 与 `inventoryTracked` 并设初始 `safetyStock`。<br>• 落库后提醒人工核对「全局配置 → 包材自动扣减」槽位或「补剂商城 → 补剂包材规则」挂载，否则发货不会自动扣库存。 |

**提案顶层字段、增量 Ops 与并发约定（严格对齐后端 DTO）**：
- **新建提案（`POST /admin/ingredient-proposals`）顶层字段**：`title`（**必填**，≤ 200 字）、`action`（`CREATE | UPDATE`）、`ingredientType`（`FOOD | SUPPLEMENT | PACKAGING`）、`targetIngredientId`（`UPDATE` 必填）、`source`（`"EXTERNAL_AGENT"`）、`batchKey`、`batchTitle`、`rationale`（可选说明理由，无 `summary` 字段）、`submitForReview`（`boolean`）、`payload`、`evidence`。
- **并发防丢更新**：`POST` 创建 `UPDATE` 提案时后端自动抓取 `baseUpdatedAt` 快照（无需手工传原时间戳）；修改提案本身（`PATCH /:id`）时传 **`expectedUpdatedAt`**（提案自身的 `updatedAt`）。
- **集合增量 Ops（`payload` 内准确字段名）**：
  - `procurementSkuOps`: `{ upsert?: [...], deactivateIds?: string[] }`
  - `nutritionProfileOps`: `{ upsert?: [...], setPrimaryProfileId?: string, removeMappingIds?: string[] }`
  - `allergenTagOps`: `{ add?: string[], remove?: string[], set?: string[] }`
  - `recommendedProductOps`: `{ upsert?: [...], deactivateIds?: string[] }`
  - `tagOps`: `{ add?: string[], remove?: string[], set?: string[] }`
  - 等价组不是 Ops 对象，直接传标量 **`equivalenceGroupId`** 与 **`equivalencePriority`**。
- **`nutritionProfileOps.upsert[]` 结构与多源合并注意**：每项支持 `nutritionFoodId`（改已有档案）、`name`、`displayNameZh`、`preparationState`（`RAW | COOKED`）、`isPrimary`、`sourceRecordId`、`nutritionData`（按 `{ macros, minerals, vitamins, aminoAcids, fattyAcids, meta }` 分组）或局部 `nutrientPatch`（顶级对象浅合并）。`POST /admin/ingredient-tools/nutrition-sources/merge` 返回的是扁平 `profileDraft.entries` 数组，传入 `nutritionProfileOps.upsert` 前须按 `fieldPath` 分组映射成 `nutritionData`。
- 提交前可调用 `/preview` 做无副作用实时校验、字段 Diff 与下游食谱/订单影响面预览；`WARNING` 提醒不阻断提交，但必须原样告知人工审核者。

---

## 3. 官方基座接口工具箱（按需自取）

> 生产 API 基地址：**`https://api.sevenkitchen.cloud/api/v1`**（内网/IP 备用：`http://1.14.3.2:8080/api/v1`）。以下路径均省略 `/api/v1` 前缀。

| 分类 | 方法与路径 | 用途 / 关键参数 |
| :--- | :--- | :--- |
| **认证** | `POST /auth/admin-login` | `{ username, password }` → 返回 `data.token`（Bearer Token） |
| **存量巡检与档案** | `GET /admin/ingredients/health-audit` | 全库健康巡检（`type`, `severity`, `issueCode`, `onlyActive`, `keyword`, `page`, `pageSize`） |
| | `GET /admin/ingredients/:id/full-profile` | 单条原料全貌（主档 + 营养档案 + SKU + 过敏原 + 等价组 + 库存 + 引用食谱 + 体检） |
| | `GET /admin/ingredients` | 标准原料列表与查重 |
| | `GET /admin/allergens` | 启用中的过敏原标签字典 |
| | `GET /admin/ingredient-catalog/feed-additives?q=...` | 查《饲料添加剂品种目录》合规规范名 |
| | `GET /admin/ingredient-catalog/feed-materials?q=...` | 查《饲料原料目录》合规规范名 |
| | `GET /admin/supplement-equivalence/groups` | 查补剂等价组列表 |
| **营养源工具** | `POST /admin/ingredient-tools/nutrition-sources/search` | 检索本地营养源（`mode: ranked \| raw \| library`, `name`, `nameEn`, `state: RAW \| COOKED`, `terms`, `library`, `limit`） |
| | `GET /admin/ingredient-tools/nutrition-sources/:recordId` | 读取单条来源记录完整营养数值与出处元数据 |
| | `POST /admin/ingredient-tools/nutrition-sources/search-online` | 白名单权威营养库联网检索并写入来源缓存 |
| | `POST /admin/ingredient-tools/nutrition-sources/merge` | 无状态多源营养合并（传入 `primarySourceRecordId`、`supplementalSourceRecordIds`、`resolutions`；返回扁平 `entries`） |
| **传图与提案队列** | `POST /admin/ingredient-proposals/upload-image` | 无头上传证据图（`multipart/form-data`，字段名 `file`，JPG/PNG/WebP/GIF ≤ 10MB → `{ url, key }`） |
| | `POST /admin/ingredient-proposals` | 新建提案（`title` 必填，`action`, `ingredientType`, `targetIngredientId`, `source: "EXTERNAL_AGENT"`, `batchKey`, `batchTitle`, `rationale`, `submitForReview`, `payload`, `evidence`） |
| | `GET /admin/ingredient-proposals` | 查询提案列表（支持按状态/类型/来源/`batchKey` 筛选） |
| | `GET /admin/ingredient-proposals/:id` | 读取提案详情 + 实时 Diff + 体检与影响面 |
| | `PATCH /admin/ingredient-proposals/:id` | 修改 `DRAFT` 或 `REJECTED` 提案（可传 `expectedUpdatedAt` 防冲突） |
| | `POST /admin/ingredient-proposals/:id/preview` | 无副作用实时体检与下游影响预览（校验字段在响应 `data` 顶层：`blockers`、`warnings`、`recipeImpactCount`） |
| | `POST /admin/ingredient-proposals/:id/submit` | 将提案送入待审队列 |
| | `DELETE /admin/ingredient-proposals/:id` | 作废自己创建的提案 |

---

## 4. 交付给人的审核摘要格式

每次提交提案（或批量巡检提交）后，向用户输出简明清晰的中文审核摘要，固定包含 4 项：

1. **变更摘要**：新增或修改了哪条原料、涉及哪些关键关联（营养档案 / 采购 SKU / 过敏原 / 等价组 / 安全库存 / 开关矩阵）。
2. **核心依据**：营养数据来源（库名 + 记录名/编号）、标签核对要点、合规目录名、过敏原判断、选品链接或比价结论。
3. **体检与影响面**：`preview` 返回的阻断项（`BLOCKER`）、提醒项（`WARNING`）、受影响的食谱或订单数量；若无异常明确写「零阻断 / 零提醒」。
4. **一键审核直达链接**（一律使用正式域名 `https://sevenkitchen.cloud`，**严禁发 `http://1.14.3.2/...` 裸 IP 链接**）：
   - 单条提案：`https://sevenkitchen.cloud/ingredients/proposals?id=<proposalId>`
   - 批量提案：同时给出 `batchKey` 与队列入口 `https://sevenkitchen.cloud/ingredients/proposals?batchKey=<batchKey>`（默认只筛选 `PENDING_REVIEW`；若以草稿状态提交，请追加 `&status=DRAFT`），并提示「请在工作台审核通过，我不会自行通过或直写数据库」。
