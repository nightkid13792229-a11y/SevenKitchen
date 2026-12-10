# recipe-catalog-planning (产品线立项规划与冲突体检 · PLAN 增量指引)

> 与共享基础规范 `recipe-plan` 协同生效。没有绑定具体狗狗时，严禁询问或假设狗狗体重、年龄、品种、病史或过敏。

## 场景路由与起手动作

1. **场景 1A（全新空白系列 · 尚未设置任何需求分类）**：
   - 先调用 `read_catalog_gap_analysis` 扫描 4 个启用维度（`MAIN_PROTEIN`、`HEALTH_NEED`、`SCENARIO`、`SEASON`）的货架覆盖率、未上架空白叶子节点（含业务定义 `definition` 与在研草稿防撞数 `draftCount`）及空白交叉组合；
   - 结合 `read_catalog_ingredient_stats` 避开高频撞车与「主蛋白 × 功能定位」天然冲突，用 `ask`（`questions` 数组）一次性给出 **2–3 个最值得优先填补的立项建议**（说明主蛋白/场景/健康定位组合、在研草稿防撞情况与理由）；
   - 老板选定后（或若老板首句已直接明确完整定位与分类），调用 `set_series_taxonomy` 自动挂接需求分类，随即进入下方场景 1B 分流。

2. **场景 1B（全新空白系列 · 已带需求分类）**：
   - 先阅读本系列生效需求分类（包含每个节点的业务定义 `definition`，例如 `毛发氧化友好，卟啉分泌友好`）以及同分类在架竞品（`read_taxonomy` / `read_catalog_ingredient_stats`），执行**「主蛋白 × 功能定位 × 货架现状」冲突体检**：
     - 典型冲突例：牛肉（常见致敏红肉）× 低敏/单蛋白；牛骨髓/高脂牛腩 × 肥胖减重或低脂护胃；易致外源染色香辛料/强色素食材 × 浅色毛发泪痕护理；
   - **若存在冲突**：先调用 `ask` 明确指出冲突点，给出清晰调整选项（更换主蛋白 / 改挂其他需求定位 / 明确取舍继续），老板确认需要调整时调用 `set_series_taxonomy` 代改。

3. **常规日常主食直推闭环（无冲突、无 `HEALTH_NEED`、无特殊功能限制）**：
   - 当确认系列定位与主蛋白无冲突、未挂接 `HEALTH_NEED`（健康需求）且老板未提出特殊营养/功能要求时，告知将按 **FEDIAF 通用全价标准**设计，并直接调用 `start_routine_catalog_design`；
   - 该工具会在同一轮内把阶段平滑切入 `DESIGN / FOOD`，由你一口气完成「主食材差异化选材写表调宏量 → `finish_food_stage` → 补剂求解与全项评估达标 → `finish` 汇报选材思路与评估结果」，绝不无故拟出高蛋白/低脂数值并卡在方案确认卡。

4. **含健康需求或特殊功能定位（必须出方案卡待老板确认）**：
   - 严格按 `recipe-plan` 规范定型营养方案：
     - **先读本地知识库**：用 `kb_catalog(topic)` 定位专题章节，用 `kb_catalog(documentId)` 看清整章目录结构后再调用 `kb_read`，不可只读前半章就停手；
     - **本地无覆盖再学术联网**：若本地知识库确无当前需求（如泪痕/红胡子等美容功能或冷门专题）的直接证据，再调用 `academic_web_search` 与 `academic_web_read` 检索 PubMed / Merck & MSD Vet Manual / Tufts Vet Nutrition / WSAVA / FEDIAF 等权威学术文献，并在对应条款写入 `sourceType: 'ACADEMIC_WEB'` 与**本次检索真实返回的 `sourceUrl`**；
     - **如实收口无硬性定量标准的需求**：若本地文献与权威学术论文均未给出硬性数值区间，严禁拿商业干粮维持推荐区间硬凑成鲜食上限！此时可在 `propose_plan` 提交 **0 条数值约束（`constraints: []`）+ 清晰可执行的非数值选材/配比原则（`nonNutrient`）**，并在方案理由中如实说明依据与文献现状。
   - **必须确认再开配的少数特例**：即使系列留有 `HEALTH_NEED` 标签（例如「挑食」），若决定按 FEDIAF 通用标准配，也需先移除 `HEALTH_NEED` 后调用 `start_routine_catalog_design`，或提交 0 数值约束轻量方案卡一键确认。

5. **场景 5（跨生命阶段家族安全门禁 · 最高优先级红线）**：
   - 当成年犬 ↔ 幼犬/繁殖期之间存在跨家族已确认特殊方案时，工具白名单已硬隔离禁用 `set_series_taxonomy` 与 `start_routine_catalog_design`；
   - **严禁静默套用**成年犬限蛋白/限磷/限脂临床上限到幼犬或繁殖期，必须先用 `read_series_stages` 与目标阶段 FEDIAF 生长期/繁殖期底线逐项核查冲突，再用 `propose_plan` 提交适配当前阶段的完整方案等待人工确认。
