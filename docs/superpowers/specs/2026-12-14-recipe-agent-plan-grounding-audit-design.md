# 设计方案 3：营养方案防幻觉诚实透明与非阻断独立审稿机制

- **日期**：2026-12-14
- **状态**：已停用 / 随内置食谱 Agent 退场规划归档（2026-12-20），不再施工（见 `docs/superpowers/specs/2026-12-20-web-agent-slimming-design.md`）
- **负责模块**：`backend`（方案核验模块、独立审稿批注服务、方案阶段 Skill）+ `admin-web`（右侧方案抽屉与依据弹窗徽章/批注展示）
- **并行协作位置**：4 份并行改造方案之一；建议在 `方案 1` 与 `方案 4` 合并后合并（或按本规格共享契约独立开发后按 `方案 1 → 方案 4 → 方案 3` 合并）
- **关联规格**：
  - 方案 1：`docs/superpowers/specs/2026-12-14-recipe-agent-academic-web-fulltext-design.md`（提供 `AcademicReadStatus` 与 `collectAcademicUrlStatusMap`）
  - 方案 4：`docs/superpowers/specs/2026-12-14-recipe-agent-medication-c-end-isolation-design.md`（负责 `medication.ts` 与 C 端出口，本方案不改清洗逻辑）

---

## 1. 背景与红队审查核心结论（为什么必须“去紧箍咒”）

在 2026-12-13 LuLu 案（`CR202612131875`）中，表面上模型出现了两处失实：① 引用了实际只读到人机验证页的 `PMC11768938`；② 在营养师未发言指定时写了“营养师在本单对话中确定按中度限脂设计”。

**但红队审查还原了极其关键的深层事实**：
1. 模型在原始入参里其实**老老实实交代了 `20% DM` 是临床折中值**，是旧禁药规则把含“处方”的后半句静默删掉才让它显得像伪装文献；
2. 模型之所以编造“营养师在对话中指定”，是因为现有 `backend/skills/recipe-plan/SKILL.md:56-60` 只给了“狗主人提的”和“营养师对话里指定的”二选一模板，没给“由 AI 结合档案与文献综合拟定（待营养师确认）”的合法选项；
3. **防幻觉 ≠ 禁止临床推理**：兽医教材和论文多给商业干粮口径或定性建议，将其合理转译为高肉鲜食的可执行区间，正是 AI 营养师最有价值的专业能力。如果叠加脆弱的字符串精确比对、固定免责套话文字狱、以及拥有退回否决权的审稿 Agent，会把诚实摘录（含 `...` 省略号、PDF 断行连字符、页图表格、单位换算、多轮沿用）大面积误杀，把模型逼成“不敢设数值、动不动就弹提问甩锅给营养师”的保守官僚。

因此，本方案严格遵循仓库既有原则（`citation-audit.ts:4-6`）并升级为：**「2 条极少但绝不误杀的硬底线 + 结构化诚实来源徽章 + 非阻断式独立审稿批注」**。

---

## 2. 目标 / 非目标 / 反目标

### 2.1 目标（Goals）
- **G1 守住 2 条铁板硬底线（零误杀）**：
  1. 绝不允许引用实测读取失败（`FAILED`）的学术链接作为方案依据；
  2. 全会话里营养师从未发过具体指令时，绝不允许凭空写“营养师在对话中明确指定/确认……”（同时从 Skill 根源补齐第三种合法确立主体，消除编话动机）。
- **G2 用“结构化透明徽章”替代“文字狱硬拦截”**：
  - 让模型坦荡声明每条约束的数值来源层级（文献原值 / 文献换算 / 临床综合建议值 / 营养师或主人指定），后端自动叠加上学术阅读深度（已读全文 / 仅读摘要）与宽容规范化后的原文摘录核对标记，**不拦截模型合理推理，只把真相清晰亮给营养师**。
- **G3 非阻断式独立审稿 Agent（Advisory + Fail-Open）**：
  - 在方案提交给营养师展示时，由独立审稿调用基于精炼上下文快速生成 0–3 条风险批注直接挂在方案卡下方供营养师参考；**不拥有打回否决权、不阻断流程、接口超时自动放行**，兼顾专业把关、低延迟与零官僚化。
- **G4 打通 `admin-web` 后台界面可视化**：
  - 让来源分级徽章、学术阅读完整度、原文待核对提示和独立审稿批注真正呈现在右侧 `RecipeAgentDrawer.vue`（及约束依据弹窗）里，营养师一眼可判。

### 2.2 非目标（Non-Goals）
- 不改动 `academic-web-search.service.ts` 抓取通道（由方案 1 负责）。
- 不改动 `medication.ts` 与 C 端合规校验（由方案 4 负责）。
- 不改动知识库目录表与检索算法（由方案 2 负责）。
- 本期不给独立审稿 Agent 赋予“自动打回重跑”权力（需待上线积累真实批注准确率与误报率统计后再评估是否针对极少数铁板硬伤升级）。

### 2.3 反目标（Anti-Goals）
- **禁止**因为 `sourceQuote` 含有省略号 `...`/`……`、PDF 断行连字符（`hepa-\ntobiliary`）、页图表格内容、或跨轮/沿用方案未在当前 `run()` 重读旧书页而拦截正常方案。
- **禁止**用正则比对数值是否在原文出现并强迫模型写死固定免责句式。
- **禁止**让独立审稿 Agent 以“缺少血脂/肝功体检单”为由打回方案逼模型反复弹 `ask` 追问营养师。
- **禁止**把审计只读元数据混入 `inherit-plan.ts` 的 `planConstraintsFingerprint`，防止误判方案被改动而剥离 `inheritedFrom`。

---

## 3. 详细设计与共享契约

### 3.1 第一层：仅保留 2 条绝不误杀的硬底线

新建独立核验模块：`backend/src/application/recipe-designer/agent/plan-grounding-guard.ts`（尽量减少对既有 `propose-plan.ts` 的侵入，避免与方案 4 冲突）。

#### 硬底线 A：禁止引用实测读取失败的学术链接
- 消费方案 1 在 `citation-audit.ts` 提供的 `collectAcademicUrlStatusMap(sessionMessages)`（扫描**全会话** `academic_web_search` 与 `academic_web_read` 消息，且双向绑定 `url` 与 `resolvedUrl`）。
- 仅当某条约束/非数值约束标注 `sourceType === 'ACADEMIC_WEB'` 且其 `sourceUrl` 在状态映射中明确为 **`FAILED`** 时，抛出 `AgentToolError('UNVERIFIED_ACADEMIC_URL', ...)` 退回模型更换可信来源或改标无文献依据。
- 若状态为 `FULL_TEXT`、`ABSTRACT_ONLY` 或未尝试阅读的 `SEARCH_ONLY`：均**不阻断**，而是由后端自动写入只读元数据 `academicReadStatus` 供前端展示徽章（例如 `仅基于摘要` / `仅基于搜索预览，未读全文`）。
- 同步修复 `catalog-starter.ts:309`（`SPECIAL` 模式）漏走 `assertVerifiedAcademicUrls` 的一致性问题。

#### 硬底线 B：禁止凭空替营养师编造对话指令（全会话核验 + 根源修 Skill）
1. **根源修 `backend/skills/recipe-plan/SKILL.md`（必改）**：
   - 在“每条约束的双板块依据”第 1 条 `establishmentBasis` 中，明确新增第三种标准合法写法：
     - **由 AI 结合档案与文献综合拟定（待确认）**：例如 `本单订单备注「LuLu 有胆泥淤积」且无高脂血症/肝功异常记录，结合偏瘦体况（BCS 3/9），本方案初步拟定中度限脂方向，待营养师确认。`
   - 明确写清：只有在营养师确实在对话中发过具体要求时，才可写“营养师在本单对话中明确指定……”。
2. **精准硬校验规则**：
   - 扫描**整场会话**（而非仅当前一轮）所有 `role === 'USER'` 消息；
   - 仅当方案某条 `establishmentBasis` 明确声称“营养师在本单对话中(明确)?(指定|要求|确定|确认|提出)”**且**排除以下合法例外后仍不成立时，才拦截退回：
     - **豁免 1（历史沿用）**：句中写明“沿用历史订单 ...（该单由营养师在对话中指定……）”；
     - **豁免 2（用户确实给过实质指令）**：全会话中存在任何一条 USER 消息，在去掉纯触发寒暄词（如“确定一下营养方案”“开始设计”“继续”“确认方案，开始配比”“按方案配比”等）后仍有实质业务指令，或存在通过 `ask` 选择器提交的回答记录；
   - 拦截报错清晰指导模型改用“结合爱犬档案与本单备注综合拟定，待营养师确认”，**绝不诱导模型删掉合理约束**（同时修订 `recipe-agent.service.ts:3188` 中过时的 `pendingProposeRepair` 提示，去掉“无法确定的约束删掉或写待确认”这种与校验打架的旧文案）。

### 3.2 第二层：结构化诚实来源分级 + 宽容原文摘录软核对（绝不阻断，只亮徽章）

#### 1. 结构化数值来源分级枚举（替代数字正则与固定免责套话）
在 `AgentPlanConstraint`（`propose-plan.ts` Schema 与类型定义）新增可选枚举字段：
- `valueSourceGrade?: 'SOURCE_EXACT' | 'SOURCE_DERIVED' | 'CLINICAL_JUDGMENT' | 'USER_SPECIFIED'`
  - `SOURCE_EXACT`：文献/知识库原文直接给出的数值（如 SACN5 表 68-8 铜 ≤5 mg/kg DM）
  - `SOURCE_DERIVED`：基于文献数值经单位/口径换算或从文献区间内选取的值
  - `CLINICAL_JUDGMENT`：文献仅给方向或无明确鲜食数值，由 AI 结合高肉鲜食与爱犬体况拟定的临床建议折中值（待营养师确认）
  - `USER_SPECIFIED`：狗主人或营养师直接指定的数值
- 在 `propose_plan` 工具说明中清晰引导模型按实勾选，**允许留空向后兼容历史方案**，不以填错阻断。

#### 2. 宽容规范化 `sourceQuote` 软核对（绝不误杀）
在 `plan-grounding-guard.ts` 中实现 `auditPlanGrounding(plan, sessionContext)`：
- **证据池覆盖全会话**：合并全会话所有 `kb_read` 页文本 + `academic_web_read` 正文 + `academic_web_search` 摘要片段 + 历史已确认/沿用方案的原有摘录。
- **文本规范化预处理**：
  1. 修复 PDF 行尾断词连字符（`([A-Za-z])-\s*\n\s*([A-Za-z])` → `$1$2`）；
  2. 统一空白、大小写、中英文引号与破折号；
  3. 按省略号（`...` / `……` / `[...]`）将 `sourceQuote` 拆分成若干连续子句，要求每个有效子句（长度 ≥ 15 字符）在规范化后的证据池中命中，或采用高召回的 token 重合率（如核心词命中率 ≥ 80%）；
  4. **页图表格豁免**：若对应 `kb_read` 页面含页图（`imagePath` / `imageMime` 非空，表明为扫描件或复杂表格），且模型引用了该页锚点，标记为 `IMAGE_PAGE_SKIPPED`（不标异常）。
- **产出非阻断审计结果**（存入 `session.citationAudit` 扩展结构，**不污染 `plan.constraints` 原始内容**，从而天然避免破坏 `inherit-plan.ts` 的 `planConstraintsFingerprint`！）：
  ```ts
  export interface PlanItemGroundingFlag {
    section: 'constraint' | 'nonNutrient';
    key: string;
    label: string;
    valueSourceGrade?: 'SOURCE_EXACT' | 'SOURCE_DERIVED' | 'CLINICAL_JUDGMENT' | 'USER_SPECIFIED';
    academicReadStatus?: 'FULL_TEXT' | 'ABSTRACT_ONLY' | 'SEARCH_ONLY' | 'FAILED';
    quoteStatus: 'VERIFIED' | 'UNVERIFIED' | 'IMAGE_PAGE_SKIPPED' | 'NOT_APPLICABLE';
  }
  ```
  - 当 `quoteStatus === 'UNVERIFIED'` 时，**绝不打回阻断**，前端展示醒目黄色软徽章：`原文摘录待核对`。

### 3.3 第三层：非阻断式独立审稿 Agent（Advisory + Fail-Open）

新建独立服务：`backend/src/application/recipe-designer/agent/plan-advisory-reviewer.service.ts`

1. **触发点**：仅在 `propose_plan`（及可选 `revise_plan`）完成归一化、通过两条硬底线后、将方案呈现给营养师前执行 **1 次**。
2. **极简精炼输入（防 Token 爆炸与高延迟）**：
   - **绝不把整篇 50,000 字论文或全部历史对话塞进去**！
   - 只传入 4 份精炼摘要（总输入控制在 **3,000–6,000 tokens** 以内，单次耗时目标 **3–8 秒**）：
     1. 狗狗档案与订单关键信息摘要（品种/月龄/体重/BCS/病史/体检/订单备注）；
     2. 全会话营养师发过的 USER 文本列表；
     3. 待提交方案卡（`summary` / `rationale` / `constraints` / `nonNutrient`）；
     4. 每条约束对应引用的**局部原文窗口**（而非全书全文）+ 方案 1 提供的 `academicReadStatus`。
3. **审稿定位（严格非阻断 + 禁止官僚化）**：
   - 审稿提示词明确限定：只输出 **0–3 条**高价值、具体可操作的风险批注（若方案稳健则输出空数组 `[]`，**绝不为了找茬硬凑条数**）；
   - 重点排查 4 类真风险：① 对象错配（猫套狗、幼犬套成年犬限额、商业干粮维持值当高肉鲜食硬上限）；② 结论与所引原文方向矛盾；③ 数值与爱犬体况/病史存在明显张力（如偏瘦犬限脂需关注热量与适口性）；④ 缺关键化验时的客观风险提醒（如“本单缺血脂记录，若合并高血脂可再下调脂肪”——**仅作提示给营养师参考，绝不责怪主 Agent 没反问**）；
   - **强制 Fail-Open**：复用当前业务线模型配置（可单独配置专用 purpose，未配时回退主设计模型），超时阈值设为 **15 秒**；任何 API 错误、超时、JSON 解析失败均静默降级为 `{ status: 'SKIPPED', notes: [] }`，**绝不阻塞主方案提交**。
4. **持久化位置**：写入 `session.citationAudit.advisoryReview`（复用现有 `Json?` 列，无需新增数据库 migration！）：
   ```ts
   export interface PlanAdvisoryReview {
     status: 'PASSED' | 'HAS_NOTES' | 'SKIPPED';
     reviewedAt: string;
     latencyMs: number;
     notes: Array<{
       severity: 'WARN' | 'INFO';
       targetKey?: string;
       message: string;
     }>;
   }
   ```

### 3.4 `admin-web` 后台方案抽屉可视化（让营养师真正看见）

在 `admin-web/src/views/RecipeDesigner/components/RecipeAgentDrawer.vue`（以及 `DogInsightPanel.vue` / `CatalogSeriesInsightPanel.vue` 中展示方案约束依据弹窗的位置）：
1. 读取后端会话接口已返回的 `session.citationAudit`（确认 `getSession` 返回中已透出 `citationAudit`）：
2. 在方案卡每条约束上按需展示轻量徽章：
   - 来源分级：`文献原值`（绿）/ `文献换算`（蓝）/ `临床建议值·待确认`（橙）/ `人工指定`（灰）
   - 学术阅读深度（仅 `ACADEMIC_WEB` 时）：`已读全文`（绿）/ `仅读摘要`（黄）/ `仅搜索预览`（黄）
   - 原文摘录软提示（仅 `quoteStatus === 'UNVERIFIED'` 时）：`摘录待核对`（黄）
3. 在方案卡底部（确认按钮上方）展示独立的「**AI 复核提醒**」浅色折叠/高亮卡片（仅当 `advisoryReview.notes.length > 0` 时显示；0 条提醒时不占版面，保持清爽）。

### 3.5 `inherit-plan.ts` 指纹保护

核查 `backend/src/application/recipe-designer/agent/inherit-plan.ts:71-79`：
- 审计结果与阅读深度徽章统一放在 `session.citationAudit` 中，**不往 `plan.constraints` 写动态审计字段**；
- `valueSourceGrade` 属于约束本身的合法结构化属性，随约束一同继承不影响一致性；但仍需补充单测验证同单沿用方案不会被误判为“来源已变动”。

---

## 4. 修改文件清单与隔离边界

**本方案尽量把新逻辑收敛在新文件里，严禁触碰 `medication.ts`、`dose-redaction.ts` 与 `academic-web-search.service.ts`**：
1. `backend/src/application/recipe-designer/agent/plan-grounding-guard.ts`（新增：2 条硬底线 + 全会话证据池构建 + 宽容 `sourceQuote` 软核对）
2. `backend/src/application/recipe-designer/agent/plan-advisory-reviewer.service.ts`（新增：非阻断独立审稿 Agent，15s 超时 fail-open）
3. `backend/src/application/recipe-designer/agent/propose-plan.ts`（仅增量添加可选字段 `valueSourceGrade` 定义与工具 Schema 说明；**不碰**方案 4 负责的 `stripMedicationSentences` / `isMedicationItem` 调用）
4. `backend/src/application/recipe-designer/agent/citation-audit.ts`（扩展 `CitationAudit` 类型定义以承载 `itemFlags` 与 `advisoryReview`；消费方案 1 的 `collectAcademicUrlStatusMap`）
5. `backend/src/application/recipe-designer/agent/recipe-agent.service.ts`（在 `propose_plan` / `revise_plan` 执行点接入 2 条硬底线、软核对与非阻断审稿，并清理 line 3188 冲突的旧 `pendingProposeRepair` 提示）
6. `backend/src/application/recipe-designer/agent/catalog-starter.ts`（补齐 `SPECIAL` 模式的学术 URL 核验）
7. `backend/skills/recipe-plan/SKILL.md`（补齐“AI 结合档案与文献综合拟定（待确认）”第三种设立依据模板，修正“缺化验先反问”表述，强调仅在真分歧时提问）
8. `admin-web/src/views/RecipeDesigner/components/RecipeAgentDrawer.vue`（及关联依据展示组件：渲染来源分级、阅读深度、待核对徽章与审稿批注）
9. 对应后端单元测试（`backend/tests/application/recipe-designer/plan-grounding-guard.spec.ts`、`plan-advisory-reviewer.spec.ts`）与前端组件回归测试

---

## 5. 单元测试与审查验收清单

执行完成后，审查者将逐条核验以下项目：
1. **两条硬底线精准命中、零误杀**：
   - 引用 `FAILED` 学术链接 → 被硬拦截并给出清晰换源指引；
   - 全会话只有“确定一下营养方案”却写“营养师在本单对话中确定……” → 被硬拦截；
   - 合法豁免测试全部放行：历史沿用订单句式、`ask` 回答后、前序轮次营养师发过具体要求、以及新模板“结合爱犬档案与备注综合拟定，待营养师确认”。
2. **软核对与松绑实证（直接拿 LuLu 案原始数据回放测试！）**：
   - LuLu 案含省略号 `...` 的 `SACN5-68` p22 `sourceQuote` → 判定为 `VERIFIED`，绝不拦截；
   - 含 PDF 断行连字符（`hepa-\ntobiliary` / `availabili-\nty`）的真实 `kb_read` 页文本 → 正常匹配 `VERIFIED`；
   - 含页图表格的页面 → 标 `IMAGE_PAGE_SKIPPED`，绝不误杀；
   - 多轮对话 / `revise_plan` 沿用前轮读过的书页 → 全会话证据池命中，不误杀；
   - 模型写 `valueSourceGrade: 'CLINICAL_JUDGMENT'` 并给 `fat <= 20% DM` → 顺利放行，前端清晰渲染橙色徽章「临床建议值·待确认」。
3. **非阻断独立审稿 Agent 验收**：
   - 正常稳健方案 → 返回 `PASSED`（0 条提醒），额外延迟 < 8 秒；
   - 构造“把猫的标准套给狗”或“干粮 15% 蛋白硬套高肉鲜食”反例 → 审稿准确输出 `WARN` 批注并展示在前端方案卡下方；
   - 模拟审稿接口超时/500 报错 → 静默降级 `SKIPPED`，主方案 100% 正常提交不报错。
4. **前端构建与指纹回归**：`cd admin-web && npm run build` 通过，`cd backend && npx tsc --noEmit` 与既有测试（含 `agent-inherit-plan.spec.ts`）全绿。
