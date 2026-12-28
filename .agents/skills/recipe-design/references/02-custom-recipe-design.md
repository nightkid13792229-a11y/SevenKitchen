# 02 · 定制订单食谱全流程

适用于已付款/待设计的定制食谱订单（支持单份与多份订单）。**磨合期设 4 个停点**，每个停点汇报并经用户确认后再继续。

---

## 阶段 ① · 狗狗健康与需求分析（停点 1）

1. 读取订单与犬只全貌：
   - `orders-list --pretty`（定位待处理订单）
   - `order-detail <orderId> --pretty`（订单份数、顾客问卷、偏好、忌口、备注、附件）
   - `order-workspace <orderId> --pretty`（已有槽位、已就绪份数、订单状态）
   - `dog-insight <dogId> --pretty`（犬只基础档案、体况、健康记录、过敏明细、**`historyRecipes` 历史食谱**、**`sameOrderRecipes` 同单其他食谱**）
2. 按狗狗**品种**及健康记录，使用 `kb_search.py` 查证常见营养/代谢倾向（如胰腺炎、脂代谢、结石等）或临床指南（ACVIM / IRIS / AAHA / WSAVA / SACN5），并将微信/线下沟通中的口头忌口与多犬共吃限制合并纳入约束。
3. **停点 1**：向用户汇报：
   - 狗狗画像与健康要点（含过敏、病史、当前体重与目标）
   - 本单份数与顾客诉求（如换粮习惯、口感/食材偏好）
   - 已发现的信息缺口或矛盾点（如有，请用户先确认）

---

## 阶段 ② · 营养方案确认（停点 2）

1. 结合狗狗健康状况、生命阶段、体况目标与指南依据，制定本单每份食谱的营养目标与约束（热量、干基宏量、脂肪/磷/钠/纤维等临床约束、非营养要求）。
2. 如为多份订单，说明各份之间的搭配定位（如主蛋白轮换、功能侧重）。
3. **停点 2**：汇报营养方案与文献依据；确认后创建设计槽位：
   - 空白新建：`order-design-blank <orderId>`
   - 或先查模板 `recipe-templates --keyword <关键词>`，再参考模板新建：`order-design-from-template <orderId>`
   - 如需切换模板带来的生命阶段，调用 `order-design-stage-set <orderId> <designId>`（原地换阶段，原料不动）
   - 并通过 `clinical-plan-set <draftId>` 写入（`planSource: "EXTERNAL_AGENT"`，写法见 [00-api-and-tools.md](00-api-and-tools.md)）

---

## 阶段 ③ · 原料清单与去重（停点 3）

1. 使用 `ingredient-options` 筛选库内可用食材与补剂（严格排除过敏原与忌口），并在敲定补剂与主力肉类/油脂前同步核查 `GET /admin/inventory` 与 `GET /admin/ingredients?type=SUPPLEMENT`，确认生产采购启用状态（`procurementEnabled`）与实时现货库存。
2. **显式去重检查**：对照 `dog-insight` 返回的 **`sameOrderRecipes`**（同单已设计/其他槽位）与 **`historyRecipes`**（该犬历史已交付食谱），检查主蛋白、内脏/水产、碳水、蔬果是否过度重复。
3. 列出每份的原料框架、预处理方式、补剂候选与去重说明。
4. **停点 3**：请用户确认原料清单后再写入与精算。

---

## 阶段 ④ · 精调、收尾与交付（停点 4）

1. **配方精调**：
   - `items-sync <draftId>` → `solve-supplements <draftId>` → `assess <draftId>`
   - 反复调整直至营养指标与临床约束达标；若因临床限制存在合理偏差，记录清晰理由。
2. **外部 Agent 收尾**（参考 [04-nutrition-and-wrapup-guide.md](04-nutrition-and-wrapup-guide.md)）：
   - **食谱命名**：`series-rename <seriesId>`（**≤12 字、不带竖线 `|`**，面向顾客的自然短语）
   - **制作步骤**：`production-steps-set <draftId>`（无具体克重、区分生熟与胶囊剂型）
   - **设计思路**：`presentation-set <draftId>` 中的 `designRationale`（结合犬只档案与配方事实解释搭配逻辑，**严禁药物/治疗/处方等医疗用语**）
   - **封面图**：由外部 Agent 按「16:9 真实美食摄影 + **所有食材保持生鲜未烹调状态** + 严守忌口 + 视觉可区分」原则制作（多份订单中每份封面须通过独立新子 Agent 分别构思生成，确保同单各份在交付页一眼可区分），目视质检后经 `cover-upload <local-image-path>` 上传，再写入 `presentation-set` 的 `coverImageUrl`
3. **发布前校验**：按需调用 `nutrition-report-generate <draftId>` 刷新营养报告，并调用 `launch-readiness <draftId>` 检查 blocker/warning（常见阻断项：`PREPARATION_METHOD_REQUIRED`、`INGREDIENT_COST_MISSING`、`SUPPLEMENT_TARGETS_REQUIRED`、`DESIGN_RATIONALE_MISSING`、`COVER_IMAGE_REQUIRED`）。
4. **停点 4**：向用户展示食谱名、评估摘要、关键营养指标、设计思路、制作步骤、封面预览及 `launch-readiness` 结果（若存在需人工放行的非合规项，明确列出并请用户确认 `reviewNote`）。
5. 确认后执行入仓/交付：
   - 推荐：`order-stage-and-deliver <orderId> <designId>`（后端自动入仓；若本单全部份数齐备则直接交付，若多份仍缺份数则仅入仓；如需强制只入仓可传 `{"deliver": false}`）
   - 或分步：`order-stage-ready <orderId> <designId>`，待全部槽位 `READY` 后调用 `order-submit-designs <orderId>`（若人工在后台微调过草稿导致槽位 `stale: true`，提交前先重算 `assess`、刷新营养报告并重新 `order-stage-ready`）
   - 交付完成后向用户汇报最终交付状态与订单号。
