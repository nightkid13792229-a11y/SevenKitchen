# 01 · 通用 / 橱窗食谱全流程

适用于小程序食谱橱窗中的通用产品线（新建或扩充）。**磨合期设 5 个停点**，每个停点向用户汇报后等确认再继续。

---

## 阶段 ① · 产品线定位（停点 1）

1. 拉取现状：
   - `recipe_cli.py panorama --pretty`（查看需求分类、在架系列分布与空缺）
   - `recipe_cli.py ingredient-stats --pretty`（查看现有产品线主蛋白、内脏/水产、碳水、蔬果使用频次）
   - 按需调用 `series-list --design-mode CATALOG --pretty`
2. 分析并向用户输出定位建议：
   - 目标需求分类（对应 taxonomy 节点）与覆盖生命阶段（如成犬/幼犬/老年犬等）
   - 与在架系列在营养特征、蛋白来源与场景上的差异化
   - 拟避开的高频重复原料与待选特色原料方向
3. **停点 1**：请用户确认系列名称方向、需求定位与目标生命阶段。

---

## 阶段 ② · 营养方案确认（停点 2）

1. 按产品线目标使用 `kb_search.py` 查证 FEDIAF / NRC / 相关指南指标（如热量密度、宏量占比、钙磷比、脂肪/蛋白/纤维/微量元素上下限）。
2. 设计结构化营养方案（摘要、依据、营养素约束、非营养约束）。
3. **停点 2**：向用户汇报营养方案与文献依据；确认后创建系列（`series-create`）并获取基准阶段草稿 ID，再通过 `clinical-plan-set <draftId>` 写入（`planSource: "EXTERNAL_AGENT"`）。

---

## 阶段 ③ · 原料框架与选材去重（停点 3）

1. 使用 `ingredient-options` 检索库内可用食材与补剂，拿到准确的 `nutritionFoodId` / `ingredientId`。
   - **选材原则（不考虑实时库存）**：通用/橱窗食谱属于长期上架的标准产品线，**设计时不需要考虑仓库当前实时库存**（即使某项食材或补剂当前库存为 0 或偏低，只要处于生产采购启用目录 `procurementEnabled = true`，仍应以营养契合度、产品线定位与去重为核心标准正常选用，切勿因临时缺货而放弃更优原料）。
2. 调用 `series-catalog-insight <seriesId> --draft-id <draftId>` 与 `ingredient-stats --series-id <seriesId>`，检查与在架系列在主蛋白、内脏/水产、碳水、蔬果等维度上的重叠情况。
3. 给出原料框架与建议初始配比（包括预处理方式 `preparationMethod` 与补剂候选列表）。
4. **停点 3**：向用户汇报原料清单、占比思路、与在架食谱的去重对比，确认后继续。

---

## 阶段 ④ · 配齐配方与全生命阶段达标审核（停点 4）

1. 基准阶段精调：
   - `items-sync <draftId>` 写入原料与克重（传入当前 `expectedIngredientsRevision`）
   - `assess <draftId>` 查看营养素达标与风险提示
   - `solve-supplements <draftId>` 求解补剂克重（如需要可设 `adjustSalt: true` 或指定 `candidateIngredientIds`）
   - 反复微调食材/补剂克重并重新 `assess`，直至基准阶段营养平衡达标。
2. 多生命阶段扩展：
   - 用 `stage-drafts-create <seriesId>` 补齐定位确认的所有生命阶段草稿（如需要可传 `sourceDraftId`）
   - 用 `stage-copy-ingredients <seriesId> <lifeStage>` 复制基准原料框架
   - 针对每个生命阶段独立执行 `items-sync` → `solve-supplements` → `assess`，按阶段特征（如幼犬钙磷与能量、老年犬磷与蛋白）做专门调整，直到**全部生命阶段**达标。
3. **停点 4（全部生命阶段配齐并达标审核）**：
   - 输出一张汇总对比表：各生命阶段的能量密度、水分、蛋白/脂肪/碳水干基占比、钙磷比、关键指标达成情况、核心补剂用量及任何仍存在的偏差说明。
   - **必须停下来等待用户逐项审核**，确认全部阶段通过后再进入收尾。

---

## 阶段 ⑤ · 收尾与上架（停点 5）

所有文案与封面均由外部 Agent 完成（参考 [04-nutrition-and-wrapup-guide.md](04-nutrition-and-wrapup-guide.md)）：

1. 为各阶段草稿写入预处理与制作步骤：`production-steps-set <draftId>`（不写克重，且确认每项需预处理食材均已填 `preparationMethod`、补剂已配置目标营养素）。
2. 为各阶段草稿写入呈现文案（如需要）：`presentation-set <draftId>`（严禁医疗宣称）。
3. **关键必做：先逐个阶段发布成待上架版本**：对每个已达标审核通过的生命阶段草稿调用 `draft-publish <draftId>`（可传 `{"reviewNote": "..."}`）。**只有发布成 `READY` 的阶段，后面的整系列上架才会把它们推到小程序橱窗。**
4. 拉取健康标签 ID：`recipe_cli.py health-tags --pretty`（系列上架必填至少 1 个 `targetHealthTags`，可选最多 2 个 `badgeHealthTagIds` 封面角标；**封面角标不放 `符合 FEDIAF 2025`、`鲜肉现制` 等全店通用背书，只放有区分度的差异化标签**）。
5. 由外部 Agent 制作 **16:9 横图（750×422）**封面：出图前先查看同主蛋白与相邻在售食谱的现有封面，以**“小程序橱窗缩略图一眼可区分”**为最高目标独立构思（**所有食材必须保持生鲜未烹调状态**，不套固定模板、不列风格池），每张封面单独派发新的生图子 Agent 串行生成，完成生鲜态、食材忌口与去标题区分度盲测后，调用 `recipe_cli.py cover-upload <local-image-path>` 获取 URL。
6. 保存系列级待发布信息（纯食材精简标题：主蛋白统一后置、仅 2–3 个主角食材、不带竖线 `|`、≤12 字；一句话卖点按 45–70 字精简版设计思路撰写；以及封面 URL、封面副标题、健康标签、差异化封面角标、分类挂载）：
   - 推荐统一使用 `series-release-draft <seriesId>`（带最新 `expectedUpdatedAt` 防覆盖）
   - 若仅补充分类挂载也可单独用 `taxonomy-links-set <seriesId>`；老流程呈现设置可用 `series-release-settings <seriesId>`
7. 调用 `series-release-readiness <seriesId>` 做上架前总检（重点确认无 `NAME_REQUIRED`、`COVER_IMAGE_REQUIRED`、`SELLING_POINT_REQUIRED`、`HEALTH_TAG_REQUIRED`、`TAXONOMY_REQUIRED` 等阻断项）。
8. **停点 5**：向用户展示最终标题、文案、标签/角标、封面预览路径/URL、各阶段步骤摘要及 `release-readiness` 结论；确认后调用 `series-release <seriesId>` 完成上架。
