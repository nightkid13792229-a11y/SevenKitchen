# 00 · 接口、凭据、脚本与工具手册

所有脚本均只依赖 **Python 3 标准库**，不需要额外 `pip install`。

## 1. 凭据与认证

`scripts/recipe_cli.py` 按以下顺序自动寻找本机凭据（均在仓库外）：

1. `~/.config/sevenkitchen/recipe-auth.json`
2. `~/.config/sevenkitchen/shipping-auth.json`
3. `~/.sevenkitchen-auto-buy/config.json`

也可用环境变量覆盖：
- `SEVENKITCHEN_API_BASE`（可带或不带 `/api/v1`）
- `SEVENKITCHEN_TOKEN`（直接提供管理员 JWT）
- `SEVENKITCHEN_USERNAME` / `SEVENKITCHEN_PASSWORD`

认证方式：向 `POST {apiBaseUrl}/auth/admin-login` 发送 `{username, password}`，取 `data.token` 作为 `Authorization: Bearer <token>`。脚本不会打印任何密码、密钥或完整 token。

## 2. `recipe_cli.py` 子命令清单

通用写法：

```bash
python3 .agents/skills/recipe-design/scripts/recipe_cli.py <子命令> [参数] --pretty
```

写操作默认通过 `--json '{...}'` 或 `--file payload.json` 传入请求体。

### 2.1 产品线、分类与在架盘点

| 子命令 | 对应官方接口 | 用途 |
| --- | --- | --- |
| `panorama` | `GET /admin/recipe-taxonomy/panorama` | 获取需求分类与在架系列全景 |
| `taxonomy-tree` | `GET /admin/recipe-taxonomy/tree` | 获取分类树 |
| `taxonomy-links-set <seriesId>` | `PUT /admin/recipe-taxonomy/series/:seriesId/links` | 更新系列分类挂载 |
| `ingredient-stats [--series-id ID] [--include-draft-days N]` | `GET /recipe-designer/catalog/ingredient-stats` | 统计在架系列食材频次，辅助去重 |
| `series-list [--query ...] [--design-mode CATALOG\|ORDER]` | `GET /recipe-designer/series` | 查询系列列表 |
| `series-create` | `POST /recipe-designer/series` | 新建系列（`name`, `scenario`, `referenceDogId`, `taxonomyNodeIds`） |
| `series-rename <seriesId>` | `PATCH /recipe-designer/series/:seriesId` | 修改系列名称（≤12 字） |
| `series-catalog-insight <seriesId> [--draft-id ID]` | `GET /recipe-designer/series/:seriesId/catalog-insight` | 对比当前系列与同分类/在架系列 |
| `series-release-readiness <seriesId>` | `GET /recipe-designer/series/:seriesId/release-readiness` | 上架前总检（blocker / warning） |
| `series-release-settings <seriesId>` | `PATCH /recipe-designer/series/:seriesId/release-settings` | 保存系列发布呈现设置（封面、标签、卖点、描述等） |
| `series-release-draft <seriesId>` | `PATCH /recipe-designer/series/:seriesId/release-draft` | 保存已上架系列的待发布修改草稿 |
| `series-release <seriesId>` | `POST /recipe-designer/series/:seriesId/release` | 正式上架或发布新改动 |
| `series-unpublish <seriesId>` | `POST /recipe-designer/series/:seriesId/unpublish` | 下架系列 |
| `stage-drafts-create <seriesId>` | `POST /recipe-designer/series/:seriesId/stage-drafts` | 新增生命阶段草稿（`scenario`, `sourceDraftId`） |
| `stage-copy-ingredients <seriesId> <lifeStage>` | `POST /recipe-designer/series/:seriesId/stages/:lifeStage/copy-ingredients` | 从另一生命阶段复制原料清单（`sourceLifeStage`） |
| `stage-duplicate <seriesId> <lifeStage>` | `POST /recipe-designer/series/:seriesId/stages/:lifeStage/duplicate` | 复制生命阶段草稿 |
| `health-tags` | `GET /admin/recipes/metadata/health-tags` | 拉取可用健康标签 ID 列表（供 `targetHealthTags` 与封面角标使用） |
| `recipe-templates [--keyword KW] [--kind K]` | `GET /recipe-designer/recipe-templates` | 搜索可复用模板食谱 |

### 2.2 草稿、营养方案、原料与评估

| 子命令 | 对应官方接口 | 用途 |
| --- | --- | --- |
| `ingredient-options [--q KW] [--type FOOD\|SUPPLEMENT] [--category C] [--nutrient-key K] [--scenario S] [--page P] [--page-size N]` | `GET /recipe-designer/ingredient-options` | 检索可选食材与补剂档案（含 `nutritionFoodId`、`ingredientId`；`--limit` 为 `--page-size` 别名） |
| `draft-get <draftId>` | `GET /recipe-designer/drafts/:id` | 读取草稿详情（原料、修订号、评估、呈现、步骤） |
| `draft-update <draftId>` | `PATCH /recipe-designer/drafts/:id` | 更新草稿元信息（场景、损耗率等） |
| `items-sync <draftId>` | `PUT /recipe-designer/drafts/:id/items/sync` | 整表同步原料与克重（带 `expectedIngredientsRevision`） |
| `assess <draftId>` | `POST /recipe-designer/drafts/:id/assess` | 触发后端营养计算与合规评估 |
| `solve-supplements <draftId>` | `POST /recipe-designer/drafts/:id/solve-supplements` | 自动求解补剂克重（`adjustSalt`, `candidateIngredientIds`, `planConstraints`） |
| `clinical-plan-get <draftId>` | `GET /recipe-designer/drafts/:id/clinical-plan` | 读取营养方案 |
| `clinical-plan-set <draftId>` | `PUT /recipe-designer/drafts/:id/clinical-plan` | 写入外部 Agent 营养方案（建议 `planSource: "EXTERNAL_AGENT"`） |
| `clinical-plan-clear <draftId>` | `DELETE /recipe-designer/drafts/:id/clinical-plan` | 清空营养方案 |
| `production-steps-get <draftId>` | `GET /recipe-designer/drafts/:id/production-steps` | 读取制作步骤 |
| `production-steps-set <draftId>` | `PATCH /recipe-designer/drafts/:id/production-steps` | 保存制作步骤（body: `{"steps": [...]}`） |
| `presentation-set <draftId>` | `PATCH /recipe-designer/drafts/:id/presentation` | 保存封面 URL、封面标题、描述、卖点、设计思路 |
| `nutrition-report-generate <draftId>` | `POST /recipe-designer/drafts/:id/nutrition-report` | 生成/刷新正式营养报告 |
| `nutrition-report-get <draftId>` | `GET /recipe-designer/drafts/:id/nutrition-report` | 读取已保存的营养报告 |
| `draft-publish <draftId>` | `POST /recipe-designer/drafts/:id/publish` | **通用食谱必做**：把单个生命阶段草稿发布成待上架 `READY` 版本（再执行 `series-release`） |
| `launch-readiness <draftId>` | `GET /recipe-designer/drafts/:id/launch-readiness` | 单份草稿发布/入仓前检查 |
| `draft-revisions <draftId>` | `POST /recipe-designer/drafts/:id/revisions` | 基于正式版创建修订草稿 |
| `draft-revert <draftId>` | `POST /recipe-designer/drafts/:id/revert-to-latest-official` | 回退草稿至最新正式版 |

### 2.3 定制订单与狗狗档案

| 子命令 | 对应官方接口 | 用途 |
| --- | --- | --- |
| `orders-list [--status S] [--limit N]` | `GET /admin/custom-recipe/orders` | 列出定制订单 |
| `api POST /admin/custom-recipe/orders/assisted` | `POST /admin/custom-recipe/orders/assisted` | 后台代客创建定制单（支持老客户 0 元赠送单 `payment.isGift=true`） |
| `order-detail <orderId>` | `GET /admin/custom-recipe/orders/:orderId` | 读取订单详情、问卷、附件、交付记录 |
| `order-workspace <orderId>` | `GET /recipe-designer/orders/:orderId/workspace` | 读取设计工作台与槽位状态 |
| `dog-insight <dogId> [--draft-id ID] [--recent-days N]` | `GET /recipe-designer/dogs/:dogId/design-insight` | 读取犬只档案、健康、`historyRecipes`、`sameOrderRecipes` |
| `dog-notes-set <dogId>` | `PATCH /recipe-designer/dogs/:dogId/design-notes` | 更新犬只设计备注 |
| `order-design-blank <orderId>` | `POST /recipe-designer/orders/:orderId/designs/blank` | 为订单新建空白设计槽位 |
| `order-design-from-template <orderId>` | `POST /recipe-designer/orders/:orderId/designs/from-template` | 从已有模板复制创建设计槽位（`sourceRecipeId`, `name?`） |
| `order-design-stage-set <orderId> <designId>` | `PATCH /recipe-designer/orders/:orderId/designs/:designId/stage` | 原地切换定制槽位的生命阶段（`{"scenario": "..."}`） |
| `order-design-delete <orderId> <designId>` | `DELETE /recipe-designer/orders/:orderId/designs/:designId` | 删除未交付槽位 |
| `order-stage-ready <orderId> <designId>` | `POST /recipe-designer/orders/:orderId/designs/:designId/ready` | 加入本单待提交仓库 |
| `order-stage-and-deliver <orderId> <designId>` | `POST /recipe-designer/orders/:orderId/designs/:designId/stage-and-deliver` | 入仓；若本单份数已齐且未指定 `deliver:false`，则直接交付 |
| `order-submit-designs <orderId>` | `POST /admin/custom-recipe/orders/:orderId/submit-designs` | 批量提交已就绪槽位完成交付 |
| `aftersale-reopen-design <aftersaleId>` | `POST /recipe-designer/aftersales/:aftersaleId/reopen-design` | 售后重开定制设计 |
| `order-redeliver-batch <orderId>` | `POST /admin/custom-recipe/orders/:orderId/redeliver-batch` | 批量重新交付已修改食谱 |

### 2.4 封面上传与兜底调用

- **上传封面图**（multipart `file` 字段，上传到腾讯云 COS 并返回可访问 URL）：
  ```bash
  python3 .agents/skills/recipe-design/scripts/recipe_cli.py cover-upload /path/to/cover.png --pretty
  ```
- **通用兜底请求**（遇到尚未封装的新接口时可直接调用，不限制扩展）：
  ```bash
  python3 .agents/skills/recipe-design/scripts/recipe_cli.py api GET "/recipe-designer/drafts/<id>/assessment-inputs" --pretty
  # 核查补剂/原料的生产采购启用状态（procurementEnabled）与实时库存（选补剂前必查）
  python3 .agents/skills/recipe-design/scripts/recipe_cli.py api GET "/admin/inventory" --pretty
  python3 .agents/skills/recipe-design/scripts/recipe_cli.py api GET "/admin/ingredients?type=SUPPLEMENT" --pretty
  ```

## 3. `kb_search.py` 离线知识库检索

检索范围：`docs/knowledge-base/source-layer/*.json`（原文段落）与 `docs/knowledge-base/tables/*.json`（结构化表格，如 FEDIAF/NRC 指标表）。

```bash
# 查看知识库文档分组与表格数量
python3 .agents/skills/recipe-design/scripts/kb_search.py catalog

# 按关键词检索原文段落（可选 --doc 过滤前缀，如 fediaf / nrc / acvim / iris / wsava / aaha）
python3 .agents/skills/recipe-design/scripts/kb_search.py find "pancreatitis" "low fat" --limit 6

# 读取某篇文档的指定章节或页码全文
python3 .agents/skills/recipe-design/scripts/kb_search.py read acvim-ACVIM-2019-犬慢性肝炎诊断与治疗 --page 5 --limit 10

# 检索或精确读取结构化表格
python3 .agents/skills/recipe-design/scripts/kb_search.py table FEDIAF-III-3a
python3 .agents/skills/recipe-design/scripts/kb_search.py table "dry matter" --limit 5
```

> 查到依据后，引用时带上文档名称/docId 与页码（无页码时写章节），不要编造来源。

## 4. 关键写接口最简 JSON 示例

- **`clinical-plan-set <draftId>`**（`unit` 仅允许 `PERCENT_DM | PER_KG_DM | PER_1000_KCAL | PER_MJ | G_PER_DAY | OTHER`；`constraints` 与 `nonNutrient` 至少填 1 条；每条数值约束必须有 `label` 且 `min`/`max` 至少填一个）：
  ```json
  {
    "summary": "成年犬温和低脂方案",
    "planSource": "EXTERNAL_AGENT",
    "rationale": "参考 FEDIAF 2025 与 ACVIM 指南……",
    "constraints": [
      { "key": "fat", "label": "脂肪", "unit": "PERCENT_DM", "min": 6, "max": 12 }
    ],
    "nonNutrient": [
      { "label": "脂肪来源控制", "value": "避免高脂部位与动物内脏过量" }
    ]
  }
  ```
- **`items-sync <draftId>`**（`preparationMethod` 在 `launch-readiness` 中会校验，食材类务必填写；补剂项须附带对象数组 `supplementTargets`，EPA/DHA 拆分为 `fattyAcids.epa` 与 `fattyAcids.dha`）：
  ```json
  {
    "expectedIngredientsRevision": 3,
    "items": [
      {
        "nutritionFoodId": "<food-id>",
        "ingredientId": "<ingredient-id>",
        "weightG": 300,
        "preparationMethod": "去皮去筋切丁",
        "includeInAssessment": true
      },
      {
        "nutritionFoodId": "<supplement-food-id>",
        "ingredientId": "<supplement-ingredient-id>",
        "weightG": 4.5,
        "includeInAssessment": true,
        "supplementTargets": [
          { "fieldPath": "minerals.calcium", "label": "钙", "unit": "g" }
        ]
      }
    ]
  }
  ```
- **`production-steps-set <draftId>`**：
  ```json
  {
    "steps": [
      { "sortOrder": 1, "instruction": "鸡胸肉按生重称量切小丁，不额外加热。", "durationMinutes": null, "temperatureC": null, "equipment": null }
    ]
  }
  ```
- **`series-release-draft <seriesId>`**（保存系列级待发布改动，含标签与最多 2 个封面角标）：
  ```json
  {
    "expectedUpdatedAt": null,
    "name": "低脂鸡肉餐",
    "coverImageUrl": "https://...",
    "coverTitle": "温和低脂",
    "sellingPoint": "去皮鸡胸肉搭配南瓜燕麦",
    "targetHealthTags": ["<health-tag-id>"],
    "badgeHealthTagIds": ["<health-tag-id>"],
    "taxonomy": [{ "kindId": "<kind-id>", "nodeId": "<node-id>" }]
  }
  ```
- **`taxonomy-links-set <seriesId>`**：`{ "nodeIds": ["<node-id-1>"] }`
- **`draft-publish <draftId>`**：`{ "name": "低脂鸡肉餐", "reviewNote": "如有非合规放行必传审核说明" }`
