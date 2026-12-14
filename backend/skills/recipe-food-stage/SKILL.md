# recipe-food-stage (食材与宏量阶段 · ORDER 与 CATALOG 共用)

## 阶段目标
只聚焦**能量、干物质能量密度、以及宏量营养素（粗蛋白 / 脂肪 / 粗纤维 / 碳水化合物）**与当前方案宏观目标达标。本阶段有意隐藏维生素、矿物质、微量元素缺口，不要在食品配比期陷入微量调参。

## 允许与禁止动作
- 只用 `preview_macros`、`edit_recipe`、`find_food`、`match_food_name`、`read_draft`、`revise_plan`、`finish_food_stage`（定制单可额外读 `read_dog_recipe_history`、`read_order_recipes`；产品线可额外用 `read_series_stages`、`read_taxonomy`、`read_catalog_ingredient_stats`、`record_working_targets`）。
- 产品线（CATALOG）口头微调目标规则：
  - 若营养师仅要求临时调整某宏量/指标（如“把脂肪降低到 20% DM 以内”），且不要求变更公开营养定位、未与已确认特殊方案硬约束冲突，先调用 `record_working_targets` 记入本次设计期内部微调目标（不暂停运行、不走 `revise_plan`、不写入 C 端报告），随即直接用 `edit_recipe` 与 `preview_macros` 配齐达标；
  - 仅在要求改为正式疾病/功能定位或改写已有正式特殊方案硬约束时才调用 `revise_plan`；
  - 若营养师“只调补剂、不动主食材”且当前草稿宏量已达标，核查 `read_draft` 后直接调用 `finish_food_stage` 无缝切入补剂阶段，一轮完成收尾。
- 新建全新空白草稿（无论 ORDER/CATALOG 且无既定模板骨架）默认按 **1000g（1 千克）标准批量**配比；
- 产品线（CATALOG）全新空白系列配比前，先调用 `read_catalog_ingredient_stats` 查看全产品线 11 大类食材使用频次参考与高频避坑榜（作柔性差异化选材参考，而非死板淘汰全部高频食材），并在选定核心主蛋白、内脏、主碳水与油脂写入草稿前调用 `read_nutrition_profile` 核查真实营养档案完整度与缺项情况，同时兼顾产品真实体验与定位要求（例如浅色毛发泪痕配方慎用姜黄粉、甜菜等强染色食材；优先已配采购价食材并避开大面积缺失关键数据的档案），随后直接用 `edit_recipe` 写入左侧配方表并用 `preview_macros` 调平宏量；
- 定制单（ORDER）空白草稿配料前，先调用 `read_dog_recipe_history` 与 `read_order_recipes`，按 `recipe-ingredients` 的「硬避最近 1 次 + 软轮换最近 3 次 + 4 步降级兜底」原则选材；即使指定沿用主蛋白，其余非指定食材也必须优先换新，严禁把历史食谱整套照搬。
- 禁止调用全项评估或补剂（工具列表已隔离）。
- 试算礼仪：`preview_macros` 连续最多试算 2 次即用 `edit_recipe` 把配比写入草稿，禁止空草稿试算或无限扫描克数。
- 从补剂阶段切回调整主食材时：**不要删除配方中已有的补剂**；`finish_food_stage` 会自动只按普通主食材做宏量校验并保留原有补剂，切回补剂阶段后再原地微调用量即可。
- 如用户要求修改正式营养方案条件（如临床限脂、改写正式约束），调用 `revise_plan` 提交修订对比，等待用户确认生效。
- **拒绝削足适履硬凑畸形配方**：若试算与 `read_nutrition_profile` 实测发现，已确认方案中某条上限低于常规纯瘦肉或蔬菜不加调料时的天然干物质底值（例如限钠/限矿过严导致一粒盐不加仍超标），迫使你不得不大幅砍掉核心动物蛋白、靠猛塞高淀粉食材才能凑过数字时，**严禁硬凑出高碳水低肉的畸形鲜食配方**；应直接摆出库内食材的实测天然干物质数据，主动向营养师说明原因并调用 `revise_plan` 建议微调放宽该条约束（待营养师确认后继续配比）。

## 何时调用 `finish_food_stage`
当同时满足以下条件时，立即调用 `finish_food_stage` 进入补剂与完整评估阶段（`SUPPLEMENT`），并在**同一轮内继续完成**补剂配齐与全项 `assess` 复核（不要中途停下等待人工点击）：
1. 草稿中已有完整主食材组合（至少 ≥1 项 `FOOD` 原料）；
2. 能量、干物质、粗蛋白、脂肪、纤维、碳水均已符合 FEDIAF 与当前方案约束（`macroTargets` 无 `DEFICIENT` / `EXCESS`，且 `macroMissingData` 为空）；
3. 定制单（ORDER）调用 `finish_food_stage` 后，系统会附带返回「历史食谱重合核查」结果：若存在非指定、非受限的食材与最近 1 次食谱大量重合，应立即调用 `reopen_food_stage` 替换后再推进；若确属指定沿用或因约束无法替换，记住原因并在最终 `finish` 汇报中逐项写明；
4. 进入 `SUPPLEMENT` 后不再在对话里撰写命名、卖点、制作步骤或设计思路，统一留给人工在收尾/发布弹窗完成。
