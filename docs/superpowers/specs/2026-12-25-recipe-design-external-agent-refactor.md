# 食谱设计流程重构：Web 基座 + 外部 Agent 技能架构

- **日期**：2026-12-25
- **状态**：已上线（`admin-web`：`802f46da3`，`backend`：`486a18bb1`）
- **前置背景**：承接 `2026-12-20-web-agent-slimming-design.md`（内置对话 Agent 已退场）。

## 1. 重构目标与原则

将食谱设计的 AI 自动化能力彻底从 Web/生产端剥离，转变为：
- **Web / 后端**：只提供确定性的营养计算、补剂求解、方案存储、去重查询、版本快照、合规校验、封面上传与上架/交付基座。
- **外部 Agent 技能**（`.agents/skills/recipe-design/`）：面向 Antigravity / Codex / OpenCode / DSH 等成熟外部 Agent，提供通用流程指引、离线知识库检索脚本与官方接口 CLI，不设非必要的门禁束缚。

## 2. 清理范围

### 2.1 管理后台（`admin-web/`，`802f46da3`）
- 移除全部食谱单点 AI 生成按钮、封面 AI 生成配置、提示词抽屉与命名候选组件（`AiNameField.vue`、`recipeNaming.ts`、`WrapupAgentConfigDrawer.vue`、`RecipeCoverConfigDrawer.vue`、`zhipuImage.ts`、`seriesAiCover.ts`）。
- 保留手工编辑、手工命名（12 字计数器）、手工上传封面（`POST /api/v1/admin/recipes/upload-image`）与废弃预览清理、上下架及交付能力。

### 2.2 后端（`backend/`，`486a18bb1`）
- **新增 / 迁移的基座能力**：
  - 开放 `GET /api/v1/recipe-designer/catalog/ingredient-stats`（支持 `seriesId`、`excludeSeriesId`、`includeDraftDays`），供外部 Agent 做在架产品线食材去重。
  - 将 `stageAndDeliverOrderDesign` 迁入 `OrderRecipeDesignService`，保留 `POST /api/v1/recipe-designer/orders/:orderId/designs/:designId/stage-and-deliver`（入仓并在份数齐备时直接交付，不合规仍须人工审核备注）。
  - 将非 AI 的通俗食材分组纯函数内联至 `catalog-port.ts`。
- **清理的旧 AI 服务与接口**（删除 21 个源码文件、21 个测试文件及 `prisma/check-recipe-copywriting.ts`）：
  - 命名、文案、设计思路、制作步骤生成、通用/定制一键收尾、封面生图/视觉简报/质检/配置、智谱生图客户端、Agent 提示词配置服务及对应控制器。
  - `agent-provider-config.service.ts` 移除仅服务于封面的 `getProviderSettings` / `updateProviderSettings`。
- **刻意保留的共享模块**：
  - `design-rationale-config.ts`、`recipe-copywriting-compliance.ts`（合规禁用词扫描）。
  - `cover-reference.service.ts`、`cover-trash.service.ts`、`ai-cover-preview.*`（手工上传废弃预览清理）。
  - `deepseek-chat.ts`、`deepseek-tools-chat.ts` 与非食谱 AI（采购、补剂标签识图、健康报告提取、发货存根识别）。
- **旧数据库表处理**：`recipe_design_agent_*`、`recipe_cover_config`、`agent_prompt_config` 均保持**冷归档**，不做 `DROP TABLE` 迁移。

## 3. 新外部技能包（`.agents/skills/recipe-design/`）

- 退场 `.agents/skills/recipe-editor-content-fill/`。
- 新建 `.agents/skills/recipe-design/`：
  - `SKILL.md`：总纲、5 条底线、按需路由表、阶段机制（默认 `磨合期`，用户明确授权后切 `熟练期`）。
  - `references/00-api-and-tools.md`：凭据加载、CLI 命令表、封面上传与 `kb_search.py` 用法。
  - `references/01-catalog-recipe-design.md`：通用/橱窗食谱全流程（磨合期 5 停点：① 产品线定位 → ② 营养方案 → ③ 原料清单 → ④ 全生命阶段配方配齐并达标审核 → ⑤ 收尾与上架）。
  - `references/02-custom-recipe-design.md`：定制订单食谱全流程（磨合期 4 停点：① 狗狗健康分析 → ② 营养方案 → ③ 原料清单 → ④ 收尾与交付）。
  - `references/03-lifecycle-and-revision.md`：已上架通用食谱与已交付定制食谱的修改、版本回退、下架、重发与售后重开。
  - `references/04-nutrition-and-wrapup-guide.md`：知识库查证、补剂求解、步骤/命名/文案/封面通用指导。
  - `scripts/recipe_cli.py`：纯 Python 3 标准库 CLI（含 `cover-upload` 与通用 `api` 兜底）。
  - `scripts/kb_search.py`：纯 Python 3 标准库离线知识库检索（`catalog` / `find` / `read` / `table`）。
