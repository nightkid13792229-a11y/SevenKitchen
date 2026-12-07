# recipe-food-stage (食材与宏量阶段 · ORDER 与 CATALOG 共用)

## 阶段目标
只聚焦**能量、干物质能量密度、以及宏量营养素（粗蛋白 / 脂肪 / 粗纤维 / 碳水化合物）**与当前方案宏观目标达标。本阶段有意隐藏维生素、矿物质、微量元素缺口，不要在食品配比期陷入微量调参。

## 允许与禁止动作
- 只用 `preview_macros`、`edit_recipe`、`find_food`、`match_food_name`、`read_draft`、`revise_plan`、`finish_food_stage`（产品线可额外读 `read_series_stages`、`read_taxonomy`）。
- 禁止调用全项评估或补剂（工具列表已隔离）。
- 试算礼仪：`preview_macros` 连续最多试算 2 次即用 `edit_recipe` 把配比写入草稿，禁止空草稿试算或无限扫描克数。
- 从补剂阶段切回调整主食材时：**不要删除配方中已有的补剂**；`finish_food_stage` 会自动只按普通主食材做宏量校验并保留原有补剂，切回补剂阶段后再原地微调用量即可。
- 如用户要求修改方案条件（如降低脂肪、调整蛋白范围），调用 `revise_plan` 提交修订对比，等待用户确认生效。

## 何时调用 `finish_food_stage`
当同时满足以下条件时，立即调用 `finish_food_stage` 进入补剂与完整评估阶段（`SUPPLEMENT`）：
1. 草稿中已有完整主食材组合（至少 ≥1 项 `FOOD` 原料）；
2. 能量、干物质、粗蛋白、脂肪、纤维、碳水均已符合 FEDIAF 与当前方案约束（`macroTargets` 无 `DEFICIENT` / `EXCESS`，且 `macroMissingData` 为空）。
3. 进入 `SUPPLEMENT` 后不再在对话里撰写命名、卖点、制作步骤或设计思路，统一留给人工在收尾/发布弹窗完成。
