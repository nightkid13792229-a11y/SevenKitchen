# 设计方案 4：禁药与合规拦截“内外有别”分级治理

- **日期**：2026-12-14
- **状态**：已落地（C 端合规出口与 `medication.ts` 禁药红线保留生效；内置 Agent 提示词部分将随 `docs/superpowers/specs/2026-12-20-web-agent-slimming-design.md` Step 3 退场移除）
- **负责模块**：`backend`（后台内部清洗策略重构、剂量脱敏修复、提示词松绑、C 端合规出口全链路加固）；不碰 `miniapp` 页面布局、不改数据库 schema
- **并行协作位置**：4 份并行改造方案中**风险最低、建议最先合并**的代码任务（`方案 1 → 方案 4 → 方案 3`，或 `方案 4` 优先合入立刻止血静默删句问题）
- **关联规格**：
  - 方案 1：`docs/superpowers/specs/2026-12-14-recipe-agent-academic-web-fulltext-design.md`
  - 方案 2：`docs/superpowers/specs/2026-12-14-kb-v3-toc-enrichment-design.md`
  - 方案 3：`docs/superpowers/specs/2026-12-14-recipe-agent-plan-grounding-audit-design.md`

---

## 1. 背景与痛点（含 LuLu 案与红队全链路源码审计发现）

1. **后台内部粗暴删句，直接破坏方案完整度**：
   - 在 2026-12-13 LuLu 案（`CR202612131875`）中，模型在 `propose_plan` 诚实写下了“故取高肉鲜食常用耐受区间下缘 20% DM 作为上限，不做低脂**处方**级限制”与“不使用肝病**处方**级的限蛋白/限铜约束”。
   - 由于 `backend/src/application/recipe-designer/agent/medication.ts:5-14` 的 `stripMedicationSentences` 见 `处方/激素/用药/药物/口服/注射/抗生素/止痛药` 即静默砍掉整句话，导致 `rationale`、`notes`、`establishmentBasis`、`conclusionBasis` 四处全部被切成残缺半句（断在分号上），不仅破坏专业可读性，还会删掉“狗狗正在使用激素（导致血脂升高/胆泥）”等关键临床评估背景。
2. **后台现有剂量脱敏存在隐藏误杀（红队实查发现）**：
   - `backend/src/application/recipe-designer/agent/dose-redaction.ts:13-18` 的正则会无差别把正常营养素推荐量（如 `EPA+DHA 50–100 mg/kg 体重/天`、`L-肉碱 7–14 mg/kg`、`每日 400 IU 维生素 E`）替换成滑稽的 `按兽医处方`。
3. **后台放宽前，红队全链路排查揪出 3 处真实 C 端合规漏口（必须同步封堵）**：
   - **漏口 A（私密定制食谱接口透出后台依据）**：`backend/src/interfaces/controllers/recipes.controller.ts:1314-1358, 1849-1854` 仅在 `isPublicCatalog === true` 时剥离 `nutritionDetailedData.report` 里的 `planSource` 与 `planBasis`；小程序查看定制食谱（`isCustomRecipe === true`）时，这两个后台字段仍随 JSON 下发到了 C 端。
   - **漏口 B（C 端违禁词表缺少「激素/抗生素/口服/注射」等词）**：`recipe-design-rationale.service.ts:963-982` 会把后台 `plan` 喂给“设计思路”生成模型，但 `design-rationale-config.ts:44-62`（`DEFAULT_DESIGN_RATIONALE_FORBIDDEN_CLAIMS`）与 `recipe-copywriting-compliance.ts:23-80`（`FORBIDDEN_CLAIM_PATTERNS`）均**不含「激素」「类固醇」「抗生素」「止痛药」「口服」「注射」**，一旦后台放开讨论用药背景，极易漏进 C 端顾客文案。
   - **漏口 C（人工手改 C 端文案缺少合规校验 + 内部口径错配）**：`recipe-designer.service.ts` 的 `updateDraftPresentation` / `saveSeriesReleaseDraft` 与 `launch-readiness.ts` 对人工编辑的 C 端展示字段未做合规拦截；且 `draft-port.ts:1842` 的 `updateDesignRationale` 错用了产品线严苛词表 `scanForbiddenClaims`（连顾客自己的“过敏”“胰腺”都拦），与定制线设计思路口径分裂。

---

## 2. 目标 / 非目标 / 反目标

### 2.1 目标（Goals）
- **G1 彻底实现“内外有别”分级治理**：
  - **后台内部工作台（Agent 对话、营养方案卡、依据核查弹窗）**：面向专业营养师，完整保留正常专业表述（“处方粮 / 非处方级”“爱犬正在服用激素类药物背景”等），**彻底停止见词静默删整句**；
  - **面向小程序顾客的所有 C 端出口**：严格遵守《宠物饲料标签规定》，100% 封堵任何药物、处方、激素、治疗、预防疾病等违规宣传词与后台依据字段。
- **G2 后台仅保留两条精准红线**：
  1. 禁止把“药物治疗医嘱 / 服用某药物”写成营养方案的独立执行约束条目（`nonNutrient`）；
  2. 精准保留“药物给药剂量脱敏”，同时**修复对合法营养素推荐量的误杀**。
- **G3 同步封堵 3 处 C 端漏口与统一口径**：
  - 剥离私密定制食谱 C 端报告接口里的 `planSource`/`planBasis`；
  - 补全 C 端合规词表（纳入激素/类固醇/抗生素/止痛药/口服/注射等高风险医疗词）；
  - 为人工编辑/发布 C 端展示文案补齐合规把关，修复 `draft-port.ts:1842` 口径错配。
- **G4 同步松绑内部系统提示词**：让模型在后台可以坦荡讨论“非低脂处方级限制”和“用药病史对营养的影响”，仅遵守“不开药、不给药方剂量”。

### 2.2 非目标（Non-Goals）
- 不修改小程序（`miniapp/`）UI 界面。
- 不修改 `academic-web-search.service.ts`（方案 1）、`kb_toc`（方案 2）、`plan-grounding-guard.ts` / 独立审稿 Agent（方案 3）。
- 不削弱任何面向公开产品线（`CATALOG`）的农业农村部合规禁词防线。

### 2.3 反目标（Anti-Goals）
- **禁止**在后台 `propose_plan` / `revise_plan` 中继续静默删减句子导致半截断句。
- **禁止**把正常的营养素剂量（EPA/DHA、牛磺酸、左旋肉碱、维生素、矿物质、益生菌/洋车前子壳等）替换成“按兽医处方”。
- **禁止**在面向顾客的一对一定制“设计思路”中误拦顾客自己档案里的客观疾病名与过敏原（继续维持“禁疗效/禁药物宣称、允许客观复述档案病史与过敏原”的正确分工）。

---

## 3. 详细设计

### 3.1 后台内部清洗策略重构（`medication.ts` & `propose-plan.ts`）

1. **移除静默整句删减**：
   - 在 `backend/src/application/recipe-designer/agent/propose-plan.ts` 中，**移除**对 `summary`、`rationale`、`notes`、`constraints[].establishmentBasis`、`constraints[].conclusionBasis`、`nonNutrient[].establishmentBasis`、`nonNutrient[].conclusionBasis`、`selection.summary`、`selection.notes`、`selection.items[].reason` 的 `stripMedicationSentences` 静默删句调用；
   - `medication.ts` 中可将 `stripMedicationSentences` 标记废弃（或改为仅做安全透传 / 移出 `propose-plan.ts` 路径），彻底杜绝把“不做低脂处方级限制”“档案记录曾用激素”切半句。
2. **精准收窄 `isMedicationItem`（只拦“把开药当营养执行条目”）**：
   - `nonNutrient` 过滤逻辑改为**精准识别“药物给药/治疗指令条目”**，绝不误杀正常营养约束：
     - **拦截**：条款明显要求给予/调整药物的（如 `每日口服熊去氧胆酸`、`注射胰岛素`、`加用抗生素/泼尼松/止痛药`、`按疗程服药`、`联合用药方案`、`停用/减量某处方药`）；
     - **放行**：正常行业与营养定位术语（`非低脂处方级`、`不按商业处方粮低蛋白口径`、`因长期使用激素背景注意控脂`、`避免与某药物同餐影响吸收的食材安排`）。
3. **修复 `dose-redaction.ts` 对营养素推荐量的误杀**：
   - 在 `redactDrugDoses` 匹配到 `mg/kg`、`IU/天`、`ml/kg` 等剂量片段时，检查其前后上下文窗口（如前后 25 字符）：
     - 若紧邻合法营养素/功能性成分白名单词（如 `EPA`、`DHA`、`omega-3`、`ω-3`、`鱼油`、`牛磺酸`、`taurine`、`肉碱`、`carnitine`、`维生素`、`vitamin`、`维[A-EK]`、`钙`、`磷`、`锌`、`铁`、`铜`、`碘`、`硒`、`钾`、`钠`、`镁`、`锰`、`胆碱`、`纤维`、`洋车前子`、`益生菌`、`蛋白`、`脂肪`、`蛋氨酸`、`色氨酸`、`鲜食`、`食材`、`干物质`、`DM`、`kcal`、`千卡`），**放行不脱敏**；
     - 仅对未命中营养素白名单、或上下文含药物/给药动词（`服用`/`口服`/`注射`/`静滴`/`给药`/`药`/`mg/kg bid/tid/sid/q12h`）的片段执行脱敏替换。
4. **同步松绑内部提示词**：
   - `backend/src/application/recipe-designer/agent/prompt.ts:19` 与 `backend/skills/recipe-plan/SKILL.md:33, 101`：
     - 从一刀切的“不要提药物、用药、处方或剂量”改为：
       `不要开药、不要推荐具体药物治疗方案或给出药物给药剂量；但可以正常讨论“商业处方粮/非处方级”营养口径对比，也可以客观引用档案中狗狗正在使用的药物病史（如激素影响血脂）来辅助营养判断。`

### 3.2 全面封堵 3 处 C 端合规漏口

1. **封堵漏口 A（`backend/src/interfaces/controllers/recipes.controller.ts`）**：
   - 在 `mapNutritionDetailedData` 中，面向 C 端返回营养报告时（无论是公开产品线 `isPublicCatalog` 还是私密定制食谱 `isCustomRecipe`），**一律剥离 `report` 各行里的 `planSource` 与 `planBasis`**（仅在后台管理端接口保留），确保后台临床依据与文献/用药背景绝不经由 C 端 JSON 透出。
2. **封堵漏口 B（补全 C 端违禁词表 & 隔离设计思路输入）**：
   - 在 `backend/src/application/recipe-designer/design-rationale-config.ts` 的 `DEFAULT_DESIGN_RATIONALE_FORBIDDEN_CLAIMS` 中补充：`激素`、`类固醇`、`抗生素`、`止痛药`、`口服`、`注射`、`处方药`；
   - 在 `backend/src/application/recipe-designer/recipe-copywriting-compliance.ts` 的 `FORBIDDEN_CLAIM_PATTERNS` 中同步补充：`激素`、`类固醇`、`抗生素`、`止痛药`、`口服`、`注射`、`处方药`；
   - 在 `recipe-design-rationale.service.ts` 构建面向顾客的设计思路提示词时，明确提醒生成模型：后台 `plan` 中的“商业处方粮对比、用药病史（如激素）”属于内部营养师参考背景，**面向顾客撰写设计思路时严禁出现任何药物、处方、激素或医疗词汇**，必须转译为温和、合规的日常膳食表达。
3. **封堵漏口 C（人工编辑 C 端字段合规校验 + 修复口径错配）**：
   - 检查 `recipe-designer.service.ts` 中的 `updateDraftPresentation`、`saveSeriesReleaseDraft` 以及 `domain/recipe-designer/launch-readiness.ts`：
     - **公开产品线（`CATALOG`）**：保存或入仓检查 `name`、`sellingPoint`、`description`、`coverTitle` 时走 `scanForbiddenClaims`（与现有卖点生成口径一致）；
     - **一对一定制（`ORDER`）**：保存或交付前检查 `designRationale` 时走定制线专属的 `scanDesignRationaleClaims`（使用后台可配置的禁用词表，含新增的激素/抗生素等词，但**不误拦**顾客档案客观病史与过敏原）；
   - 修复 `backend/src/application/recipe-designer/agent/draft-port.ts:1842` 的 `updateDesignRationale`：从错误调用产品线 `scanForbiddenClaims` 改为调用定制线 `scanDesignRationaleClaims`（保持与 `recipe-design-rationale.service.ts` 口径 100% 一致）。

---

## 4. 修改文件清单与隔离边界

**本方案专注内部禁药清洗、剂量脱敏、提示词松绑与 C 端出口加固，绝不触碰 `academic-web-search.service.ts`、`knowledge-v3`、或方案 3 新增的 `plan-grounding-guard.ts` / `plan-advisory-reviewer.service.ts`**：
1. `backend/src/application/recipe-designer/agent/medication.ts`（精准收窄 `isMedicationItem`，废弃/停用粗暴整句删减）
2. `backend/src/application/recipe-designer/agent/propose-plan.ts`（仅移除 `stripMedicationSentences` 静默删句调用；**不动**方案 3 负责的 `valueSourceGrade` 字段）
3. `backend/src/application/recipe-designer/agent/dose-redaction.ts`（增加营养素/功能成分推荐量上下文豁免）
4. `backend/src/application/recipe-designer/agent/prompt.ts` & `backend/skills/recipe-plan/SKILL.md`（同步松绑内部禁提“处方/用药背景”的一刀切表述）
5. `backend/src/interfaces/controllers/recipes.controller.ts`（C 端营养报告接口一律剥离 `planSource` / `planBasis`）
6. `backend/src/application/recipe-designer/design-rationale-config.ts` & `recipe-copywriting-compliance.ts` & `recipe-design-rationale.service.ts`（补齐激素/类固醇/抗生素/止痛药/口服/注射词表并加固提示词隔离）
7. `backend/src/application/recipe-designer/agent/draft-port.ts`、`recipe-designer.service.ts`、`domain/recipe-designer/launch-readiness.ts`（补齐人工保存/交付前 C 端合规校验，修复 `draft-port.ts:1842` 口径错配）
8. 对应单测更新与新增：`backend/tests/application/recipe-designer/medication.spec.ts`、`dose-redaction.spec.ts`、`recipe-design-rationale*.spec.ts`、`recipes.controller*.spec.ts` 等

---

## 5. 单元测试与审查验收清单

执行完成后，审查者将逐条核验以下项目：
1. **后台专业表达零误杀**：
   - 回放 LuLu 案原始 `propose_plan` 入参（含“不做低脂处方级限制”“不使用肝病处方级的限蛋白/限铜约束”），验证 `summary`、`rationale`、`notes`、`establishmentBasis`、`conclusionBasis` **一字不少完整保留**；
   - 包含“档案显示犬只长期使用激素，需留意血脂风险”的后台方案完整保留；
   - 合法营养素剂量文本（`EPA+DHA 120 mg/kg^0.75/天`、`L-肉碱 7–14 mg/kg`、`每日 400 IU 维生素 E`）经过 `redactDrugDoses` 后**不被改写成“按兽医处方”**。
2. **后台两条精准红线依然生效**：
   - 若 `nonNutrient` 试图添加“每日口服熊去氧胆酸 15 mg/kg”或“注射胰岛素”作为执行条目 → 被精准剔除/拦截；
   - 若回答里出现真实药物给药剂量（如 `阿莫西林 20 mg/kg 每日两次`、`每日口服 10 mg 泼尼松`）→ 被精准脱敏。
3. **C 端出口 3 处漏口全部封死**：
   - C 端查询私密定制食谱营养报告（`GET /recipes/:id`）→ 返回 JSON 中不含 `planSource` 与 `planBasis`；
   - 含“激素”“处方”“抗生素”“口服”“注射”的文本在生成或人工保存 C 端 `designRationale`、`sellingPoint`、`description` 时全部被合规校验拦截；
   - 定制线 `designRationale` 中客观提及顾客档案里的“对牛肉过敏”“有胆泥淤积记录”（无疗效/药物宣称）正常放行，不被误拦。
4. **编译与回归测试全绿**：`cd backend && npx tsc --noEmit` 通过，所有受影响测试套件全绿。
