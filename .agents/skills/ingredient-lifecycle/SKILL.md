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

本技能提供三类标准原料（`FOOD` 食材 / `SUPPLEMENT` 补剂 / `PACKAGING` 包材）的**安全边界、领域速查、官方基座接口工具箱与审核摘要格式**。**不规定固定步骤顺序**——由你根据当前任务自行组合调用官方工具。

---

## 1. 安全红线与职责边界

1. **严禁直写数据库**：所有读写一律走生产官方 HTTP 接口；正式落库只通过统一提案队列 **`IngredientProposal`**（`source: "EXTERNAL_AGENT"`）。
2. **严禁自行审批通过**：你只负责查证、传图、校验预览并提交提案至待审（`submitForReview: true` 或调用 `/submit`）。**所有「审核通过 / 退回 / 批量通过」一律由管理员在 Web 原料审核工作台人工完成**（`http://1.14.3.2/ingredients/proposals?id=<id>`）。
3. **凭据安全**：从 `~/.sevenkitchen-auto-buy/config.json`（权限 `0600`）读取账号与环境地址，调用 `POST /api/v1/auth/admin-login` 换取 Bearer Token；严禁把账号、密码或 Token 回显到对话或写入仓库。
4. **与 `procurement-and-inventory` 的清晰分工**：
   - **`ingredient-lifecycle`（本技能）**：三类标准原料的新增提案、编辑提案、健康巡检整改、营养档案、过敏原、合规目录、等价组与标签证据。
   - **`procurement-and-inventory`**：库存盘点与领用、日采与多渠道补货、物流追踪与拆箱验收/退换货、补剂市场选品排雷比价、给**已有标准原料**新增采购商品（SKU）。

---

## 2. 三类原料领域与全链路关联速查表

| 原料类型 | 核心字段与单位口径 | 营养档案 / 证据 / 合规 / 下游关联 |
| :--- | :--- | :--- |
| **`FOOD`（食材）** | `baseUnit`（`G`/`ML`/`PCS`）；`edibleYieldPercent`（**10–100%**）；`inventoryTracked`（除饮用水等特殊项外默认 `true`）；`safetyStock`（商超当日达稳定款默认 `0`，线上快递按「物流天数 + 2～3 天缓冲」）。 | • 生/熟营养档案（`RAW`/`COOKED` 优先配齐；支持双向同步，共享营养档案修改时自动 Copy-on-Write 拆分）。<br>• 采购商品 SKU（仅开启 `procurementEnabled` 时按需校验/填写，不强制无条件绑定）。<br>• 合规目录：《饲料原料目录》（`feed-materials`）。<br>• 过敏原标签（禽肉/畜肉/鱼虾贝/蛋奶/谷物/豆类/坚果等必核）。<br>• 可选 DIY 推荐商品（`diyEnabled` + 链接 + 主图）。 |
| **`SUPPLEMENT`（补剂）** | `baseUnit` 与 `unitDisplayLabel` 1:1（`PCS↔粒/片/滴`、`ML↔ml`、`G↔g`）；**`servingUnitsPerDose`（关键换算字段：标签每份含多少粒/滴/g/ml，用于把每份营养值折算到每 1 基准单位）**；原厂保质期 `shelfLifeMonths` 与储存条件。 | • 三开关矩阵：`procurementEnabled`（生产采购）/ `diyEnabled`（家庭 DIY 推荐，液体/固体均可）/ `supplementRetailEnabled`（补剂商城上架——**必须非液体**、内容物与胶囊壳全安全、填齐 `shelfLifeMonths` 与储存条件）。<br>• 合规目录：《饲料添加剂品种目录》（`feed-additives`）或《饲料原料目录》。<br>• 标签证据 `evidence`：`frontImageUrl`、`labelImageUrl`、`labelText`、`productUrl`、`productName`、`notes`。<br>• 等价组（`equivalenceOps`）：同口径 = 营养素 × 形态/来源/成分谱（纯 DHA 不并入 EPA+DHA 组）。<br>• 特殊剂型/规格商城款需核对分装包材规则与安全库存。 |
| **`PACKAGING`（包材）** | **仅限随单消耗品**（`isConsumable = true`；设备/厨具/周转箱等固定资产走 `procurement-and-inventory` 手册 `06`）。`weightG`（单件自重，必填）；外箱类 `maxCapacityG`（最大承重，必填）。 | • 开启 `procurementEnabled` 与 `inventoryTracked` 并设初始 `safetyStock`。<br>• 落库后提醒人工核对「全局配置 → 包材自动扣减」槽位或「补剂商城 → 补剂包材规则」挂载，否则发货不会自动扣库存。 |

**`UPDATE` 提案与增量 Ops 约定**：
- 修改已有原料时优先带 `targetIngredientUpdatedAt`（并发冲突防丢更新）；
- 子集合变更使用增量 Ops，不要全量覆盖：`skuOps`、`nutritionOps`、`allergenOps`、`equivalenceOps`、`diyOps`；
- 提交前可调用 `/preview` 做无副作用实时校验、字段 Diff 与下游食谱/订单影响面预览；`WARNING` 提醒不阻断提交，但必须原样告知人工审核者。

---

## 3. 官方基座接口工具箱（按需自取）

> 默认基地址取自配置文件（生产：`http://1.14.3.2/api/v1` 或 `https://sevenkitchen.cloud/api/v1`）。以下路径均省略 `/api/v1` 前缀。

| 分类 | 方法与路径 | 用途 / 关键参数 |
| :--- | :--- | :--- |
| **认证** | `POST /auth/admin-login` | 用配置文件里的管理员账号换取 Bearer Token |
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
| | `POST /admin/ingredient-tools/nutrition-sources/merge` | 无状态多源营养合并（传入 `primarySourceRecordId`、`supplementalSourceRecordIds`、`resolutions`） |
| **传图与提案队列** | `POST /admin/ingredient-proposals/upload-image` | 无头上传证据图（`multipart/form-data`，字段名 `file`，JPG/PNG/WebP/GIF ≤ 10MB → `{ url, key }`） |
| | `POST /admin/ingredient-proposals` | 新建提案（`action: CREATE \| UPDATE`, `ingredientType`, `targetIngredientId`, `source: "EXTERNAL_AGENT"`, `batchKey`, `submitForReview`, `summary`, `payload`, `evidence`） |
| | `GET /admin/ingredient-proposals` | 查询提案列表（支持按状态/类型/来源/`batchKey` 筛选） |
| | `GET /admin/ingredient-proposals/:id` | 读取提案详情 + 实时 Diff + 体检与影响面 |
| | `PATCH /admin/ingredient-proposals/:id` | 修改 `DRAFT` 或 `REJECTED` 提案 |
| | `POST /admin/ingredient-proposals/:id/preview` | 无副作用实时体检与下游影响预览 |
| | `POST /admin/ingredient-proposals/:id/submit` | 将提案送入待审队列 |
| | `DELETE /admin/ingredient-proposals/:id` | 作废自己创建的提案 |

---

## 4. 交付给人的审核摘要格式

每次提交提案（或批量巡检提交）后，向用户输出简明清晰的中文审核摘要，固定包含 4 项：

1. **变更摘要**：新增或修改了哪条原料、涉及哪些关键关联（营养档案 / 采购 SKU / 过敏原 / 等价组 / 安全库存 / 开关矩阵）。
2. **核心依据**：营养数据来源（库名 + 记录名/编号）、标签核对要点、合规目录名、过敏原判断、选品链接或比价结论。
3. **体检与影响面**：`preview` 返回的阻断项（`BLOCKER`）、提醒项（`WARNING`）、受影响的食谱或订单数量；若无异常明确写「零阻断 / 零提醒」。
4. **一键审核直达链接**：
   - 单条提案：`http://1.14.3.2/ingredients/proposals?id=<proposalId>`
   - 批量提案：同时给出 `batchKey` 与队列入口 `http://1.14.3.2/ingredients/proposals?batchKey=<batchKey>`，并提示「请在工作台审核通过，我不会自行通过或直写数据库」。
