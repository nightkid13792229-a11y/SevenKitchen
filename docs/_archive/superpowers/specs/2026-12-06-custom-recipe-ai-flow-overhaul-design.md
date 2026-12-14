# 定制食谱 AI 设计流程优化与局部重构设计稿

- 日期：2026-12-06
- 状态：已确认（2026-12-06）
- 模块：`backend` / `admin-web`（不涉及 `miniapp`，不修改产品线 `CATALOG` 业务口径）
- 相关文档：
  - [2026-11-29 定制食谱「设计思路」设计稿](file:///Users/zhaochen/Documents/SevenKitchen/.worktrees/20261206-custom-recipe-ai-overhaul/docs/superpowers/specs/2026-11-29-custom-recipe-design-rationale-design.md)
  - 注：本设计自包含并扩展了「食材段 / 补剂段」两段式隔离与刹车防空转方案。

---

## 1. 背景与定位

### 1.1 实际使用画像（与当前系统假设的错位）

1. **单一专业使用者**：本工具实际只有老板本人（专业营养师）日常操作，不存在「员工初稿 → 管理员审批上线」的分权诉求；现有大量权限提示与两段式入仓/交付中转纯属多余摩擦。
2. **单份为主、多份并行**：当前定制单以一单 1 份为主，一单多份（2–5 份）也不少，且存在老狗跨单回购场景。
3. **协同偏好**：希望与 AI「边聊边商量着推进」，但当前对话窗口只支持纯文本且靠硬门禁卡片强制锁死状态，导致「审核老卡死、想回退改方案改不动、抽屉遮住右侧爱犬与评估面板」。
4. **本轮边界**：由于产品线（`CATALOG`）与定制线（`ORDER`）共用食谱编辑器，整个编辑器的跨线大换皮与板块大重组留待通用食谱线优化完成后统一立项；**本轮沿用现有编辑器视觉风格与大框架，集中重塑定制线 AI 协作流程与 3 处局部界面交互**。

### 1.2 现有核心痛点清单

1. **门禁过多且确认后锁死**：方案/选材/补剂卡片绑定硬状态锁，审核常通不过且无法自由回退修改。
2. **对话排版可读性差**：聊天窗口只渲染纯文本，信息一多糊成一团。
3. **回购重复制定方案**：同一只狗复购时，AI 不能比对健康档案变化并沿用上一次定下的方案，动辄重造一套。
4. **编辑器与 AI 各自为政**：
   - AI 抽屉浮层遮挡右侧 `AssessmentPanel` 与 `DogInsightPanel`；
   - 编辑器评估图表只算通用 FEDIAF 标准，未叠加显示本单临床加严约束；
   - 「爱犬信息」面板漏展示已入库的体重目标、健康管理意向、临床病症、确诊/可疑过敏分级、喜好/挑食、多条体检趋势。
5. **配方阶段四大业务失真**：
   - 生/熟营养档案靠提示词猜，常与厨房预煮/生制习惯选反；
   - 食材未配补剂前被按全项达标打分，导致拿低含量食材硬凑微量缺口、甚至死循环试算；
   - 未区分「已有导入参考方（微调优化）」与「空编辑器（按 11 类多样性框架从零搭料）」；
   - 制作步骤按早期选材清单写，未严格按最终配方明细与最终生/熟档案生成。
6. **收尾与交付交互割裂繁琐**：上线检查混杂产品线信息、多块保存按钮互相阻断、设计思路生成后交互混乱、制作步骤「一步一大卡」难以纵览、12 字以内定制食谱命名缺乏明确口径。

---

## 2. 目标 / 非目标 / 反目标

### 2.1 目标（Goals）

- **G1 柔性协作，随时可改**：保留防呆工程护栏（防 AI 空转死循环），但彻底取消「确认后锁死不可回退」的人为门禁；方案、食材、补剂、收尾文案在交付前随时可由人手改或对话指挥 AI 改。
- **G2 营养方案三原则**：老狗回购先做变化比对，无实质变化直接沿用上一次方案；临床病症从知识库检索并**叠加**到 FEDIAF 上，严禁检索 NRC/其他通用标准覆盖 FEDIAF；编辑器评估面板同步叠加显示临床约束。
- **G3 食材 / 补剂严格分层 + 生熟记忆**：区分「改参考方 / 按 11 类框架搭新方」；食材段工具层屏蔽微量缺口；生/熟档案参考预处理记忆机制，直接沿用该原料上次选用过的营养档案。
- **G4 定制专属极简收尾**：制作步骤严格以最终配方明细与最终生熟档案为唯一真源、改成连贯清单展示；支持「一键 AI 补齐收尾资料」及对话直改；定制食谱命名规范落为「≤12 字 + 主蛋白与主碳水」；单人直接交付，去掉多余中转。
- **G5 沿用现有风格完成局部 UI 顺手化**：AI 对话并排停靠 + Markdown 富文本排版；补齐「爱犬信息」与置顶当前方案；精简定制线收尾面板。

### 2.2 非目标（Non-Goals）

- 本轮不做食谱编辑器跨线（`CATALOG` + `ORDER`）整体视觉换皮或五栏大重组。
- 不修改营养计算引擎底层公式、FEDIAF 标准表数据、过敏原词表或剂量换算规则。
- 不修改小程序端页面与顾客交付页布局（仅消费端继续按现有 `designRationale`、`name`、`steps` 展示）。
- 不影响 `CATALOG`（产品线）食谱的命名规范（`价值点｜食材`）、卖点校验、系列发布流程与门禁。
- 不做多营养师复杂审批流重构（按老板一人使用口径精简订单交付交互，后端仍保留 `AdminGuard` 安全底线）。

### 2.3 反目标（Anti-Goals）

- 不允许在任何提示词或工具返回中引导 AI 去知识库检索 NRC/AAFCO 通用需求量去覆盖编辑器内置的 FEDIAF 标准。
- 不允许在食材配比阶段返回微量营养素缺口或“红叉计数”，防止模型继续拿蔬菜/肉硬凑钙碘。
- 不允许制作步骤读取早期 `selection` 历史清单，也不允许 `designRationale` 在 AI 生成后被锁死或必须先点“保存”才能切换。
- 不允许在定制单收尾抽屉里保留互相卡死的独立保存按钮（如步骤没点保存就禁用交付按钮）。

---

## 3. 核心业务流程重塑（4 步柔性协作）

```
[第1步 营养管理方案] ──(确认进入，随时可回改)──> [第2步 食材方案与配比]
        ▲                                              │
        │                                    宏量/结构就绪（随时可回改）
        │                                              ▼
        └────────(对话或界面随时微调)──────── [第3步 补剂方案与收口]
                                                       │
                                                 配方定稿（随时可回来微调）
                                                       ▼
                                            [第4步 收尾资料与直接交付]
```

### 3.1 柔性状态机制（去门禁锁死，留防空转护栏）

1. **状态模型兼容（`ORDER` 与 `CATALOG` 明确隔离）**：
   - 保留 `RecipeDesignAgentSession.phase` 枚举（`PLAN` / `SELECT` / `DESIGN`）供既有查询兼容。**`CATALOG`（产品线）完整保留现有的 `PLAN -> SELECT -> DESIGN` 三阶段与 `preview_assessment` 逻辑，本轮不动**；
   - **`ORDER`（定制线）流程简化为 `PLAN -> DESIGN`（跳过硬锁死 `SELECT` 阶段）**：
     - 老板确认营养管理方案（`confirmPlan`）后，`phase` 直接推进至 `DESIGN` 且 `designStage = 'FOOD'`，`read_draft`、`find_food`、`edit_recipe` 立即全部可用；
     - **进入 `DESIGN` 后，方案与选材随时可改（不锁死）**：`revise_plan` 在 `ORDER` 的 `PLAN` 与 `DESIGN` 阶段均直接可用——调用后立即更新 `session.plan` 并**保留 `planConfirmedAt` 不清空**，向对话输出一条轻量通知（「方案已更新，评估标准已同步切换」），**在同一轮内不强制中断会话**，AI 可顺着用户的要求继续调整配方；
     - 若用户提出增删或重选食材，AI 可直接通过 `edit_recipe` 对当前草稿增删替换，无需退回清空；保留工具级防库外幻觉校验：**所有写入草稿的 `nutritionFoodId` 必须来自原料库真实记录**；若出现库外或无档案食材，在对话清晰提示并提供直达建档链接，其余可用食材可正常先落草稿，不阻断全局。
   - 在 `ORDER` 模式下引入 `designStage: RecipeAgentDesignStage`（`FOOD | SUPPLEMENT`）作为工具白名单的**工程护栏**，支持双向切换：
     - 默认新建会话进入 `FOOD` 段（食材配比，屏蔽微量，下线 `preview_assessment`，提供 `preview_macros`）；
     - 宏量校验通过后通过 `finish_food_stage` 翻到 `SUPPLEMENT` 段（开放全量评估 `assess` 与补剂提案 `propose_supplement`）；
     - **灵活回退（放开限制）**：若在 `SUPPLEMENT` 段老板明确要求微调某食材克数或换一种肉，AI 可调用 `reopen_food_stage` 切回 `FOOD` 段调整，**不再禁止回头**；仅禁止 AI 未经用户指令擅自来回横跳。
2. **保留的工程防空转护栏**（沿用并收紧 11-30 设计，防 Token 爆炸）：
   - 连续 2 次 `preview_macros` 未写入草稿 → 工具表收窄强制 `edit_recipe`；
   - 宏量指纹或全量缺口签名连续 2 次无变化 → 立即停下交给人；
   - 单次运行工具上限从 `320` 降至 `120`，最长运行从 `30` 分钟降至 `20` 分钟。

---

### 3.2 第 1 步：营养管理方案（跨单回购复用 + 临床叠加）

1. **跨单回购智能检查（新增核心能力）**：
   - 当草稿绑定订单犬只 `dogId` 时，Agent 上下文工具 `read_design_context`（及新增只读字段 `lastConfirmedOrderPlan`）自动查询**该犬最近一次已确认或已交付的定制单**中的 `RecipeDesignAgentSession.plan`：
     - **默认筛选与多份取用口径（默认决定）**：优先筛选该犬历史上状态为 `DELIVERED` / `COMPLETED` 的定制单（若无，兜底查找 `IN_PROGRESS` 中存在 `status IN ('READY', 'DELIVERED')` 槽位且 `planConfirmedAt != null` 的订单）；若历史订单包含多份，取 `planConfirmedAt` 最新（或创建时间最新）的那份方案。
     - **变化比对数据源（默认决定）**：新增 `RecipeDesignAgentSession.dogContextSnapshot`（JSON）字段，在每次 `confirmPlan` 时留存当时犬只关键上下文（体重、BCS、生命阶段、绝育状态、过敏记录、临床病症、体重目标、最近就诊/体检日期）；对于没有该字段的存量历史单，按 `planConfirmedAt` 时间戳之后是否新增了 `MedicalRecord` / `CheckupRecord` / `AllergyRecord`、体重大幅变化（>10%）、以及本单与历史单的 `medicalConditions` / `targetGoal` / `allergies` 差异来做客观比对（并在未留存的历史字段上向模型明确标注“无历史对照基线”）。
   - Agent 首次发言必须执行**变化比对**：
     - **无实质变化**（生命阶段未变、临床病症/过敏原未新增、近期体检无新异常、本单目标一致）：用简洁表格直接列出「上次定案的营养管理方案」并标注变化对比结论（如「较 2026-10-18 无实质变化，建议直接沿用」），提供**「确认沿用」**内联按钮；
     - **有实质变化**（如新增过敏原、体检新发现肾脏/胰腺问题、幼犬转成犬、减肥目标切换）：高亮列出**具体变化点**，仅围绕变化点检索知识库并给出修订建议。
   - 同订单多份（2–5 份）时，除沿用本单第 1 份已确认方案（现有 `inheritPlanConstraints`）外，第 1 份本身也可一键沿用历史订单方案；`RecipeDesignAgentSession` 增加可空字段 `planSourceDraftId` 记录方案来源。

2. **临床约束叠加 FEDIAF（双层防线，严禁通用标准覆盖）**：
   - **知识库检索边界**：`recipe-plan` Skill 明确规定：仅针对**特定临床病症 / 特殊生理需求**检索知识库并提炼差异化约束；**严禁**在知识库里检索 NRC、AAFCO 或通用犬粮标准来生成基础营养素目标或覆盖编辑器内置的 FEDIAF 标准。
   - **数据结构与校验**：`AgentNutritionPlan.constraints` 仅存放相对于 FEDIAF 的加严约束或疾病特异性约束。服务端校验若检测到方案在无特定临床病症依据下试图覆盖大量通用微量元素（如整套替换钙磷钾镁维生素基线），给出警告提示并阻止非临床基线替换。
   - **编辑器评估面板同步叠加（打通前后端体验）**：
     - 扩展 `POST /api/v1/recipe-designer/assess-items` 请求 DTO，允许传可选 `draftId`；
     - 当 `draftId` 对应 `ORDER` 草稿且存在**已确认的** `AgentNutritionPlan`（`planConfirmedAt != null`）时，服务端自动复用 `buildPlanTargetOverrides(plan, baseTargets)` 将临床约束叠加进评估目标，并在返回项中附带 `overriddenByPlan: true`、`baseMinValue` / `baseMaxValue`；
     - 即使草稿方案刚在对话中更新（`revise_plan` 会保持 `planConfirmedAt` 不清空），前端 `Editor.vue` 触发重算时即自动按最新方案重算，`AssessmentPanel.vue` 直接展示「FEDIAF 通用标准 + 本单临床加严」的真实红绿结果。
     - **【已确认口径 #1 · 全链路同步生效】**：定制单（`ORDER`）已确认的临床约束（`buildPlanTargetOverrides`）**全链路同步生效**——不仅作用于编辑器实时评估（`assess-items`），也同步作用于草稿正式评估（`assessDraft` / `assessDraftForAgent`）、交付前最终检查（`evaluateDraftLaunchReadiness` / `stageDraft`）以及冻结给顾客看的交付营养报告（`nutritionDetailedData.report`），确保后台配菜、交付卡点与顾客报告口径 100% 一致（详见第 8 节）。

---

### 3.3 第 2 步：食材方案与配比（导入判断 + 11 类框架 + 生熟记忆）

1. **入口分流（已有参考食谱 vs 空白编辑器）**：
   - Agent 进入食材配比时，第一步必读 `read_draft` 检查当前草稿 `items`：
     - **分支 A · 编辑器已有食材**（如老板从模板库导入或手动先放了参考食谱）：明确判定为**「优化与调整模式」**，先逐项核对现有食材是否违反本单方案（忌口/过敏/临床限制/生熟档案），只给出需要替换、删减或调比例的修改建议，不推翻重来。
     - **分支 B · 编辑器为空**（从零设计）：结合本单临床病症与过敏忌口制定食材清单；**若狗狗健康或临床病症不限制食材多样性**，默认严格按 **11 类食材多样性框架** 搭建初版结构：
       1. 主蛋白
       2. 内脏
       3. 蛋类
       4. 水产
       5. 谷物
       6. 根茎类蔬菜
       7. 抗炎抗氧化蔬果
       8. 菌藻
       9. 坚果种子
       10. 油脂
       11. 食用盐
       *(注：对应现有 `food-category-map.ts` 分类，补充/统一命名映射与 `SEASONING` 中的食用盐识别；若某临床病症如严格低脂/低嘌呤/单一蛋白排查需跳过某类，AI 在表格中简短注明跳过原因即可，不作为硬门禁卡死。)*
     - **定稿落地节奏**：先与老板在清晰表格中敲定食材清单方向（含缺失原料提醒），确认后即批量写入编辑器并开始调整克数，支持反复增删与微调。

2. **食材段两段式隔离（根治拿低含量食材硬凑微量 & 试算空转）**：
   - 在 `designStage === 'FOOD'` 期间：
     - **工具层屏蔽微量**：只开放 `preview_macros`（只返回总重、能量密度、干物质及粗蛋白/粗脂肪/膳食纤维/碳水 4 项宏量数值与范围，叠加临床宏量约束），下线 `preview_assessment`，禁止在食材段调用 `assess` 和 `propose_supplement`，`read_launch_readiness` 剔除营养计数。
     - 这样 AI 在食材段看不到缺钙、缺碘、缺维 D 等微量红叉，彻底杜绝拿蔬菜/肉硬堆克数去补微量的问题。
     - 当食材结构合理且宏量指标全部落在「FEDIAF + 本单临床约束」范围内后，AI 调用 `finish_food_stage` 进入 `SUPPLEMENT` 阶段（若 2 轮微调仍无法满足宏量，停下向老板询问取舍，不空转）。

3. **生/熟营养档案自动记忆（参考 `IngredientNutritionPreparationHistory`）**：
   - **设计思路**：不维护复杂的“哪些食材该生/哪些该熟”硬编码规则表，直接参考现有「原料 + 营养档案 → 最近预处理写法」的成功模式，建立「原料 → 最近一次选用营养档案」记忆表：
     - 新增 Prisma 模型 `IngredientNutritionProfileHistory`（字段：`id`、`ingredientId` 唯一键、`nutritionFoodId`、`usedAt`、`source`、`updatedBy`）。
     - **写入/更新时机**（遵循现有预处理历史口径）：
       1. 人工在编辑器里新增原料并首次保存、或在明细行手动把某原料的档案从生切换成熟（或反之）时，自动 upsert 更新该原料的最近选用 `nutritionFoodId`；
       2. 订单设计入仓/交付或草稿保存确认时兜底同步。
     - **AI 选档优先级（服务端硬约束，不靠 AI 猜）**：
       1. `find_food` / `match_food_name` 返回候选与 `edit_recipe` 默认匹配档案时，服务端优先查询 `IngredientNutritionProfileHistory`：
          - **命中历史记忆**：自动选定该 `nutritionFoodId`（生或熟档案），并在返回给模型与前端明细中标注 `profileMemorySource: 'HISTORY'`（前端显示「沿用上次」）；同时自动带出 `IngredientNutritionPreparationHistory` 中对应的预处理文案。
          - **从未用过的新原料（未命中记忆）**：回退到 `isPrimary` 默认档案，并标注 `profileMemorySource: 'DEFAULT_NEW'`，前端在该行显示轻提示「首次使用，请确认生/熟」，待老板确认或切换一次后即写入记忆。
     - **特殊情况破例**：个别犬只肠胃极弱需把平时生用的肉类预煮时，老板可在编辑器明细行下拉框一键切成熟档案，系统提示是否仅本单使用（默认更新习惯，或可选不覆盖全局记忆——**默认决定：手动切换直接更新该原料最近记忆；若后续发现某些特例需要“仅本单临时切换”，可在下拉旁留一个轻勾选，本轮先直接记录最新选用，保持极简**）。

---

### 3.4 第 3 步：补剂方案与收口微调

1. 进入 `designStage === 'SUPPLEMENT'` 后，开放全量 `assess`（严格按 **FEDIAF + 本单临床约束** 计算）。
2. AI 逐项检查微量营养素缺口，并**重点核查临床与通用上限不超标**（例如补鱼油/藻油不触发低脂上限、补钙/碘/钠不触发矿物质或肾病上限）。
3. AI 调用 `propose_supplement` 给出补剂清单（优先一剂多补，只选已开启生产/采购开关的补剂，不编造剂量）。
4. 老板在对话的轻量补剂勾选条上勾选或微调用量后一键写入配方，写入后可在编辑器或对话中再微调克数并触发复评，直到满意。

---

### 3.5 第 4 步：收尾资料与直接交付

1. **制作步骤：唯一真源与实时口径（服务端统一生成器）**
   - 彻底修复「按当初选材清单写步骤」的旧 Bug，且不采用脆弱的纯文本正则校验：
   - 新增独立服务端服务 **`RecipeProductionStepsService`**（与 `RecipeDesignRationaleService` / `RecipeNamingService` 同构）：
     - **输入严禁读取 `session.selection` 及早期选材聊天记录**；只实时读取当前草稿最新落库的 `DesignRecipeItem[]`，并强制附带每行**当前真实绑定的 `NutritionFood.preparationState`（生/熟）**与 `preparationMethod`；
     - 当用户在对话中要求局部微调步骤（如「把红薯改成切小丁蒸熟」）时，Agent 的 `write_production_steps` 工具不再让主 Agent 凭记忆手写步骤数组，而是只传可选 `editInstruction` 调用 `RecipeProductionStepsService`，由服务端结合当前最新 `DesignRecipeItem[]` 增量更新或重生成并落库；
     - 「一键 AI 补齐收尾资料」同样复用 `RecipeProductionStepsService`，保证两处入口口径 100% 一致；
   - `recipe-production` Skill 明确指示：**只看本单最新配方明细里的实际生/熟状态分组编写**：
     - 选用了「熟」档案的食材 → 统一归入**预煮处理**（并注明冷却至不烫手）；
     - 选用了「生」档案的食材 → 统一归入**生制处理与打碎**；
     - 油脂、盐与所有补剂 → 归入**混合搅拌**；
     - 末尾固定保留两条备注（`备注：冷冻保存 -18℃，保质期 6 个月。`、`备注：食用前推荐蒸煮或低温慢煮。`）。

2. **定制食谱命名规范（≤ 12 字）**
   - 保留 12 字硬上限（匹配生产端 70mm 单行标签打印不溢出），新增 `ORDER` 模式专属命名分支（不改动 `CATALOG` 产品线的 `价值点｜食材` 规则）：
     - **核心规则**：去掉竖线，用自然短语命名，**总字数 ≤ 12 字**；
     - **必备信息密度**：**必须明确体现主蛋白 + 主碳水**（若该配方无谷物/根茎类主碳水，则用占比最高的核心蔬菜替代，如「鸡胸西蓝花低脂餐」）；后半部分可按需自然带出 2–4 字风味/工艺/温和定位词（如「鸭胸南瓜温和餐」「兔肉红薯低脂餐」）；
     - **合规与避重**：沿用 `scanForbiddenClaims` 禁用疗效词，并在同订单多份之间自动传入同单其它份名称以防重名。

3. **设计思路（面向顾客）：随时可改、对话联动**
   - 修复当前生成后状态同步与表单脏标记卡死问题：
     - 在对话或收尾面板生成后，直接写入草稿或立即刷新表单基线并允许**随时自由手动编辑**；
     - 新增/开放 Agent 轻量写工具：`update_design_rationale`、`update_recipe_name`（配合改造后的 `write_production_steps`），让老板直接在右侧聊天框说一句「把设计思路第二段改温柔一点」「食谱改名叫兔肉红薯餐」「步骤里把红薯改成切小丁蒸熟」就能直接改写并刷新左侧收尾面板。

4. **「一键 AI 补齐收尾资料」**
   - 新增接口 `POST /api/v1/recipe-designer/drafts/:id/autofill-order-wrapup`（权限为 `StaffGuard`，与现有草稿编辑权限一致）：
     - 前置：检查当前草稿非空且属于 `ORDER` 模式（前端调用前先 `flushNow` 落盘，确保按最新配方生成）。
     - **占位名识别口径修复（关键）**：现有 `OrderRecipeDesignService.createBlank` / `createFromTemplate` 会初始化 `${dogName}定制 · 新食谱` 或 `${dogName}定制 · ${templateName}`（不以「未命名」开头且常超 12 字）。本接口识别为临时/未正式命名时，统一按「空值、以`未命名`开头、以`${dogName}定制 · `开头、或字数超过 12 字的初始自动名」判定，确保新建或套模板草稿都能顺利被 AI 命名为 ≤12 字的正式名称。
     - 并发/串行执行：
       1. 若判定为占位/未命名，按定制命名规则生成 1 个首选名 + 2 个备选名，并将首选名写入系列/草稿名；
       2. 调用 `RecipeProductionStepsService` 按最终配方明细与最终生熟档案生成连贯结构化制作步骤并落库；
       3. 若设计思路为空（或请求显式传 `overwriteRationale: true`），生成顾客版设计思路并落库；
     - **设计建议 / 默认决定**：封面图生图耗时较长（且可能涉及视觉审美确认），**默认不包含在「一键补齐」里，保留独立按钮「AI 生成封面」**（或提供一个默认不勾选的可选复选框「同时生成封面图」）。单项生成失败时只记录该项失败原因并继续完成其余项，绝不整单报错回滚。

5. **极简直接交付（告别繁琐中转）**
   - 单份定制单（`quantity === 1`）：在定制收尾面板底部直接提供主按钮**「直接交付给顾客」**。后端新增原子操作接口 `POST /api/v1/recipe-designer/orders/:orderId/designs/:designId/stage-and-deliver`（保留 `AdminGuard` / `@Roles('ADMIN')`），一次点击完成标为就绪并通知顾客，彻底免去「加入本单待提交 → 返回工作台 → 再点最终提交」的来回跳转。
   - 多份定制单（`quantity > 1`）：收尾面板顶部直接显示本单 `1..N` 份状态与快捷切换标签；对于尚未建立的第 `k..N` 份空白槽位，**直接在收尾面板顶部槽位栏提供 `+ 从模板新建 / + 空白草稿` 入口**（复用既有创建接口），彻底不用退回 `OrderDesignWorkspace.vue`；每份标为就绪后，全部齐套时同一面板直接出现**「交付整单给顾客（N 份）」**（原有 `OrderDesignWorkspace.vue` 仍保留兼容入口）。
   - 售后改稿（带 `aftersaleId`）：保持当前一键**「重新交付给顾客」**就地完结。
   - **【已确认口径 #2 · 保留手填审核备注放行】**：当配方尚有数据缺失（`INCOMPLETE`）或未完全达标时，点击「直接交付给顾客」或「标为本份就绪」**仍保留必须手填审核备注（`reviewNote`）才能放行的规则**；`stage-and-deliver` 接口接收可选 `reviewNote`（未达标/缺数据时必填），前端在存在未达标项时弹出简洁的审核备注输入框，填写确认后即可一键完成交付（详见第 8 节）。

---

## 4. 沿用现有 UI 风格的 3 处局部界面改造

> 严格保持现有后台 Element Plus 视觉规范与五栏基本格局，不改配色与外框语言，只做痛点手术：

### 4.1 改造一：`RecipeAgentDrawer.vue` 改成右侧并排停靠 + 富文本排版

1. **停靠布局（不再遮挡爱犬与评估面板）**：
   - 在 `Editor.vue` 中，当 `designMode === 'ORDER'`（或统一支持停靠模式，默认定制线启用并排停靠）时，把原本盖在屏幕右侧的浮层 `<el-drawer>` 替换为 `editor-body` 最右侧的一栏 `pane-agent`（接入现有 `paneResize.ts` 体系，支持拖拽调宽、一键折叠/展开成悬浮窄条图标）。
   - 为避免 5 栏 + AI 栏在普通显示器上过窄，4K 屏下 6 栏各自舒展；较小屏幕下允许左侧 `IngredientLibrary` 临时折叠成窄条，确保「配方明细 + 营养评估 + 爱犬信息 + AI 对话」核心信息同框不遮挡。
2. **对话排版升级（安全 Markdown 富文本）**：
   - 前端引入轻量安全的 Markdown 渲染器（如 `markdown-it` + 严格禁用原始 HTML 标签，或零第三方依赖的安全白名单渲染器），支持**二级/三级小标题、加粗、有序/无序列表、紧凑细线表格与引用高亮块**；
   - 调整 `prompt.ts` 与相关 Skills 的回复格式要求：AI 输出方案对比、食材结构、补剂清单时使用干净的 Markdown 表格与分点总结，控制篇幅、先给结论再列要点；
   - 原来笨重的独立「方案卡 / 选材卡 / 补剂卡」降级为**内嵌在 AI 消息底部的轻量动作条**（如 `[确认并继续]`、`[写入所选补剂]`、`[去修改方案]`），不再锁死后续任何修改。

### 4.2 改造二：`DogInsightPanel.vue` 信息补全 + `AssessmentPanel.vue` 临床叠加展示

1. **`DogInsightPanel.vue` 补全 6 块已存漏显信息**：
   - 沿用现有面板风格与分区样式，顶部置顶新增**「当前营养管理方案」只读摘要块**（展示来源、核心约束要点，带「去对话修改」快捷按钮，点击自动聚焦 AI 输入框）；
   - 在「本单需求 / 档案」区块补齐：
     - **体重目标与健康管理意向**（减重/维持/增重、`needsHealthManagement`）；
     - **本单临床病症与既往病史**（`customRecipeOrder.medicalConditions` + `dog.medicalHistory`）；
     - **过敏分级标签**（基于 `dog.allergyDetail` 区分「确诊 · 严避」红标与「可疑 · 建议避」黄标）；
     - **喜好与挑食食材**（`preferredIngredients` / `dislikedIngredients` / `pickyFoods`）；
     - **就诊与体检记录扩展**：从仅取 1 条扩展为展示最近 5 条时间线（默认展示最近 1 条、折叠展开其余，便于老板看复查趋势）。
2. **`AssessmentPanel.vue` 叠加显示临床约束**：
   - 当草稿关联了当前营养方案中的临床数值约束时，对应营养素行显示小标签「临床加严」，并在标准范围旁展示「通用标准 → 本单要求」对照，红绿状态实时以叠加后口径判定。

### 4.3 改造三：定制单专属收尾面板 & 连贯式制作步骤

1. **精简 `LaunchReadinessDrawer.vue`（仅 `ORDER` 分支）**：
   - 将原本与产品线混用的「上线检查」在 `ORDER` 模式下精简重命名为**「收尾与交付」**抽屉：
     - 隐藏 `CATALOG` 专用的系列资料提醒、内部英文校验码（`blocker.code`）、多人分工权限提示；
     - 顶部提供醒目的**「✨ 一键 AI 补齐收尾资料」**按钮，实时展示 4 项就绪进度；
     - 按清晰顺序单屏呈现：**① 食谱名称（≤12 字 + AI 候选）→ ② 封面图 → ③ 制作步骤（连贯清单）→ ④ 设计思路（自由编辑 + 顾客视角预览）**；
     - **统一保存机制**：名称、封面、步骤、设计思路任意修改支持**一键统一保存**（或失去焦点自动静默保存），彻底消除「某一步没点保存就锁死交付按钮」的冲突体验；
     - 底部放置「直接交付给顾客」（单份）或「本单就绪 / 交付整单」（多份）。
2. **改造 `ProductionStepsEditor.vue` 为连贯清单视图**：
   - 放弃“每一步一个厚重独立卡片”的渲染形式，改为类似烹饪配方文档的**连贯编号清单**：
     - 视觉上仅保留紧凑的编号（`1.` `2.` `3.`）、可点击直接编辑的单行/自适应多行文本、悬停才出现的上移/下移/删除小图标；
     - 若步骤内容包含预煮/生制/混合分段关键词或备注前缀，以清晰浅色分割线自然分出视觉节奏，一眼扫完全流程结构。

---

## 5. 数据模型与接口清单

### 5.1 Prisma 数据模型变更

1. `RecipeDesignAgentSession` 新增字段：
   - `designStage RecipeAgentDesignStage? @map("design_stage")`（枚举 `FOOD | SUPPLEMENT`，`ORDER` 模式新会话默认写 `FOOD`，存量 `NULL` 运行时按 `FOOD` 兼容处理）；
   - `planSourceDraftId String? @map("plan_source_draft_id")`（记录跨单或同单沿用方案的来源草稿 ID，便于追溯）；
   - `dogContextSnapshot Json? @map("dog_context_snapshot")`（记录每次确认方案时的犬只权重、体况、健康与过敏摘要，供未来老狗回购时精确比对变化）。
2. 新增表 `IngredientNutritionProfileHistory`（`ingredient_nutrition_profile_history`）：
   - `id String @id @default(uuid())`
   - `ingredientId String @unique @map("ingredient_id")`
   - `nutritionFoodId String @map("nutrition_food_id")`
   - `source String @default("MANUAL") @map("source") @db.VarChar(40)`
   - `updatedBy String? @map("updated_by")`
   - `usedAt DateTime @default(now()) @map("used_at")`
   - `createdAt DateTime @default(now()) @map("created_at")`
   - `updatedAt DateTime @updatedAt @map("updated_at")`
   - 关联 `Ingredient` 与 `NutritionFood`（`onDelete: Cascade`），结构与 `IngredientNutritionPreparationHistory` 对称。

### 5.2 后端接口新增与扩展

| 接口 | 改动类型 | 说明 |
|---|---|---|
| `POST /api/v1/recipe-designer/assess-items` | 扩展入参 | 支持可选 `draftId`；定制草稿自动叠加已确认 `AgentNutritionPlan` 临床约束并返回 `overriddenByPlan` 与原基线 |
| `assessDraft` / `evaluateDraftLaunchReadiness` / `buildPrivateSnapshotNutritionData` | 扩展口径 | 定制草稿同步叠加 `buildPlanTargetOverrides` 临床约束，使交付检查与顾客端交付营养报告和编辑器口径一致 |
| `GET /api/v1/recipe-designer/drafts/:id/dog-insight` | 扩展返回 | 在 `latestMedicalRecord` / `latestCheckupRecord` 基础上补返 `medicalRecords` / `checkupRecords`（最近 5 条趋势）及当前会话方案摘要 |
| `POST /api/v1/recipe-designer/naming`（现有命名接口） | 扩展入参 | 支持传 `designMode` / `draftId`，`ORDER` 模式切换为「≤12 字 + 主蛋白与主碳水」定制命名口径 |
| `POST /api/v1/recipe-designer/drafts/:id/autofill-order-wrapup` | 新增 | 一键 AI 补齐定制单收尾资料（名称 + 严格按最终配方的步骤 + 设计思路，可选封面图） |
| `POST /api/v1/recipe-designer/orders/:orderId/designs/:designId/stage-and-deliver` | 新增 | 单份定制单原子完成「标为就绪 + 直接交付并通知顾客」；存在未达标/缺数据时校验必填 `reviewNote` |
| `GET /api/v1/recipe-designer/drafts/:draftId/agent/session` | 扩展返回 | 返回 `designStage`、`lastConfirmedOrderPlan`（跨单可沿用历史方案及变化摘要） |
| `POST /api/v1/recipe-designer/drafts/:draftId/agent/plan/inherit-history` | 新增 | 一键沿用该犬跨单历史最近一次已确认方案 |
| `RecipeDesignerController` 明细更新 / 新增 | 扩展逻辑 | 人工新增或切换某原料的 `nutritionFoodId` 时自动 upsert `IngredientNutritionProfileHistory` |

### 5.3 Agent 工具与 Skills 调整

1. **工具变更**：
   - `ORDER` 模式下线 `preview_assessment`，替换为 `preview_macros`（只投影能量密度、总重、干物质及 4 项宏量）；`CATALOG` 模式保持现有 `preview_assessment` 不变；
   - 新增 `finish_food_stage`（校验食材宏量通过后进入补剂段）与 `reopen_food_stage`（允许应用户要求从补剂段切回食材段微调）；
   - 新增/开放收尾直改工具：`update_design_rationale`、`update_recipe_name`；
   - 改造 `write_production_steps` 工具入参为 `{ editInstruction?: string }`（不再由主 Agent 传递易受旧上下文污染的步骤数组），底层统一调用 `RecipeProductionStepsService`，**严格只基于当前草稿最新 `items` 与其真实 `preparationState`（生/熟）生成或按指令微调**；
   - `revise_plan` 在 `ORDER` 全阶段均可用，更新 `plan` 后保留 `planConfirmedAt` 不锁死且不中断当前对话轮次。
2. **Skills 更新**：
   - 更新 `recipe-plan/SKILL.md`：加入跨单回购变化比对指令、严禁 NRC 覆盖 FEDIAF 铁律、Markdown 表格排版规范；
   - 整合 `recipe-ingredients/SKILL.md`（合并选材与补剂知识）+ 新增 `recipe-food-stage/SKILL.md`、`recipe-supplement-stage/SKILL.md`：内置「导入参考方优化 vs 空编辑器按 11 类框架搭料」、生熟历史档案优先规则、只补不凑原则；
   - 更新 `recipe-production/SKILL.md`：强调只按最新配方 `items` 里的实际生/熟状态分组写步骤。

---

## 6. 兼容性、风险与分期落地计划

### 6.1 兼容性与风险控制

- **存量会话兼容**：数据库不回填历史会话；`designStage = null` 的存量会话运行时默认按 `FOOD` 处理，避免停在半途的旧草稿因无 `edit_recipe` 工具卡死。
- **产品线隔离**：所有定制命名新口径、极简收尾面板、直接交付与非锁死流程均严格按 `designMode === 'ORDER'` 分支隔离，产品线（`CATALOG`）现有发布与合规逻辑零回归。
- **单人与权限兼容**：前端界面去掉多余的「员工/管理员」提示噪音，但后端 `AdminGuard` 权限守卫保持不变，确保系统安全基线不降级。

### 6.2 分期落地里程碑

| 里程碑 | 交付内容 | 可独立验收点 |
|---|---|---|
| **M1 · AI 流程与两段式底层** | `designStage`、`preview_macros`、`finish_food_stage` / `reopen_food_stage`、去锁死 `revise_plan`、回购历史方案比对、禁止 NRC 覆盖 FEDIAF、Skill 升级与 Markdown 回复规范 | 对话不锁死可随时回改；食材段不凑微量不死循环；回购可直接沿用上次方案 |
| **M2 · 生熟记忆与评估叠加** | `IngredientNutritionProfileHistory` 表与自动记忆写入、`find_food`/`edit_recipe` 记忆优先、`assess-items` / `assessDraft` / `evaluateDraftLaunchReadiness` / 交付营养报告全链路叠加临床方案、`AssessmentPanel` 与 `DogInsightPanel` 补齐 | 加食材自动带出上次生/熟档案；临床约束在编辑器、交付检查与顾客报告全链路同步生效；爱犬 6 项漏展补齐 |
| **M3 · 并排停靠对话与定制命名** | `RecipeAgentDrawer` 改为右侧并排停靠（可折叠调宽）+ 安全 Markdown 富文本渲染；`ORDER` 模式「≤12 字 + 主蛋白主碳水」命名口径 | 开 AI 对话不再挡住爱犬与营养评估；聊天排版清晰可读；定制名贴合生产标签口径 |
| **M4 · 收尾与直接交付** | 「一键 AI 补齐收尾资料」接口与按钮、对话直改名称/步骤/思路工具、`ProductionStepsEditor` 连贯清单改造、定制收尾面板极简化与单份/整单直接交付（保留未达标手填 `reviewNote`） | 制作步骤 100% 匹配最新配方生熟；设计思路生成后随时可改；单份一点直接交付（未达标需填备注） |

---

## 7. 留给实施阶段（Builder）自主决定的空间（含默认决定）

以下细节在本设计中已给出推荐默认决定，如实施时无特殊阻塞可直接按此执行，无需反复打断老板：

1. **「一键 AI 补齐收尾资料」默认是否连带生成封面图**：**默认不强绑封面生图**（封面图生成耗时较长且常需挑图），一键补齐默认负责「名称 + 制作步骤 + 设计思路」，封面图保留面板内的独立「AI 生成封面」按钮（后续如需也可加一个默认不勾选的选项）。
2. **生/熟档案记忆的粒度**：**默认按全局 `ingredientId` 记忆最近一次使用的档案**（与现有预处理历史按原料+档案记忆一致）；若某犬特殊破例切换，直接更新最近选用记忆，不做复杂的多级按犬记忆。
3. **11 类框架中「食用盐」在 `food-category-map.ts` 的映射**：复用或从 `SEASONING` 中按名称关键字（盐/海盐/食盐）显式划出「食用盐」检查项，不新增数据库枚举。
4. **Markdown 富文本渲染选型**：由前端工程师在 `admin-web` 选用成熟轻量的无 XSS 方案（如 `markdown-it` 禁用 `html: true` 或内置安全表格/标题解析器）。
5. **编辑器并排停靠时的窄屏兜底**：在 4K 屏下全栏并排舒展；若窗口宽度小于阈值（如 `< 1440px`），允许原料库列或 AI 列一键折叠切换，保证核心编辑与评估列可用。

---

## 8. 已确认的关键业务口径记录（2026-12-06）

以下 2 处口径已由老板最终确认，作为实施计划的唯一准绳：

1. **临床约束全链路同步生效**：定制单（`ORDER`）确认的临床约束（如粗脂肪上限、肾病蛋白/磷调整等）不仅在编辑器评估面板生效，也**同步生效于交付前最终检查以及发给顾客看的交付营养报告**，确保前后端与顾客视角完全一致。
2. **未达标/缺数据时保留手填审核备注**：如果最终配方存在缺数据（`INCOMPLETE`）或未完全达标项，在收尾面板点「标为本份就绪」或「直接交付给顾客」时，**仍需手填一句审核备注（`reviewNote`）才能放行交付**，保留人工临床兜底责任。
