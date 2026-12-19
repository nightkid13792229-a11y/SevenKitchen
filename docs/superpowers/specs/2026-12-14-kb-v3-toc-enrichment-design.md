# 设计方案 2：本地知识库章节小标题与表格目录补齐

- **日期**：2026-12-14
- **状态**：暂缓（视外部 Agent 是否需要后端真页码查库再决定是否重启，见 `docs/superpowers/specs/2026-12-20-web-agent-slimming-design.md`）
- **负责模块**：`backend`（知识库构建与目录刷新脚本、只读目录服务）+ `docs/knowledge-base/`（工具脚本与构建规则）；不改数据库 schema，不碰 `admin-web` / `miniapp`
- **并行协作位置**：4 份并行改造方案中**完全零文件冲突**的一项，可随时独立开发、独立合并上线
- **关联规格**：
  - 方案 1：`docs/superpowers/specs/2026-12-14-recipe-agent-academic-web-fulltext-design.md`
  - 方案 3：`docs/superpowers/specs/2026-12-14-recipe-agent-plan-grounding-audit-design.md`
  - 方案 4：`docs/superpowers/specs/2026-12-14-recipe-agent-medication-c-end-isolation-design.md`

---

## 1. 背景与痛点（基于生产库 `kb_toc` 实查证据）

在 2026-12-13 LuLu 案复盘中发现，Agent 调 `kb_catalog(documentId="sacn5-chapters-SACN5-68")` 查看第 68 章目录时，返回的是 38 条毫无意义的原始页码文件名（`d036114_1155.pdf` ~ `d036114_1192.pdf`），导致 Agent 看不清全章小节分布，读完 p16–17 后跳去读 p22–23，漏掉了中间讲胆汁淤积与铜/铁/锌/维生素 E 的 p18–21。

进一步扫描生产库全部 159 份权威资料的 `kb_toc` 表，现状如下：

| 集合 | 文档数 | 当前 `kb_toc` 总条数 | 文件名式伪目录数 | 现状问题 |
|---|---:|---:|---:|---|
| `SACN5` | 69 | 122 | **55** | 55 条为 `d036114_xxxx.pdf` 伪目录；其余约 60 章每章仅 1 条总标题，无小节与表号 |
| `ACVIM` | 25 | 25 | 0 | 每份仅 1 条总标题，无内部小节导航 |
| `AAHA` | 10 | 10 | 0 | 每份仅 1 条总标题 |
| `IRIS` | 5 | 5 | 0 | 每份仅 1 条总标题 |
| `MERCK` | 5 | 5 | 0 | 每份仅 1 条总标题 |
| `FEDIAF` | 1 | 1 | 0 | 98 页营养圣经仅 1 条总标题，无表格位置 |
| `NRC` | 1 | 1 | 0 | 数百页大部头仅 1 条总标题 |
| `WSAVA` | 40 | 392 | 0 | 局部文档有目录但质量不均，部分含噪声 |

**红队审查重点预警的 2 个隐性大坑**：
1. **不能基于 `source-layer/*.json` 推算页码**：实查 `source-layer` 中 NRC（`pages=None`）、Merck（`pages=0`）、ACVIM（25 份合计 `pages=5`）均无真实页码，它们是在 `docs/knowledge-base/tools/build-page-layer.py` 按 3,000 字切伪页后写入数据库 `kb_page` 表的。**唯一页码真源必须是数据库 `kb_page`（或对应的 `page-layer` 产物）中的真实 `page_no` 与 `text`**。
2. **大文档目录过细会撑爆上下文**：`knowledge-catalog.service.ts:46-65` 会一次性把 `kb_toc` 全部返回给模型且无截断；若把 WSAVA 174 页指南或 NRC 全书抽出几百上千条细碎目录（或混入页眉、作者机构名），一次 `kb_catalog` 会塞进上万 token 垃圾文本，严重挤占模型推理空间。

---

## 2. 目标 / 非目标 / 反目标

### 2.1 目标（Goals）
- **G1 伪目录清零**：全库 159 份文档中 `*.pdf` 文件名式伪目录从 55 条降至 **0 条**。
- **G2 精准导航小节与核心表**：为全库文档（第一批优先 SACN 5 全 69 章、FEDIAF、ACVIM 25 份、IRIS 5 份、NRC 2006；第二批 AAHA、WSAVA、MERCK）构建清晰、干净的“一级/二级小节 + 核心表格/知识框 + 准确页码”目录。
- **G3 严格控量防爆上下文**：按文档页数硬控单文档目录条目数上限与去噪规则，让模型一次调用既能看清全章结构、又绝不浪费上下文。
- **G4 零破坏原地刷新 + 防未来重导覆盖**：提供幂等、支持 `--dry-run` 的纯 `kb_toc` 刷新脚本（不动 `kb_page`、`kb_block`、锚点与页图），同时把目录清洗/抽取规则同步沉淀进 `docs/knowledge-base/tools/build-page-layer.py` 或精修清单（入 git），防止日后全量重导把成果洗回旧状态。

### 2.2 非目标（Non-Goals）
- 不修改 `kb_page` 切页方式、页码编号或正文文本，确保历史会话引用锚点（`documentId/pN`）100% 不失效。
- 不修改 `kb_find` / `kb_read` 的检索打分逻辑或 Agent 提示词逻辑。
- 不做数据库 schema migration（沿用现有 `kb_toc` 表结构：`id / source_id / title / level / page_from / page_to / order_index`）。

### 2.3 反目标（Anti-Goals）
- **禁止**把页眉页脚（如 `Small Animal Clinical Nutrition 1156`、`1157 Hepatobiliary Disease`）、作者姓名/机构/邮编、名言警句、纯参考文献明细写进 `kb_toc`。
- **禁止**对单份超长文档（NRC、FEDIAF、WSAVA 长指南）产出超过 80 条的臃肿目录。
- **禁止**给 `Table X-X` / `Box X-X` 独立表格目录项套用 `pageTo = 下一小节页码 - 1` 的错误计算（表格目录的 `pageTo` 应等于表格实际所在结束页，通常与 `pageFrom` 相同或 +1）。

---

## 3. 详细设计

### 3.1 抽取真源与分级目录规范

以数据库 `kb_page` 表（`source_id`, `page_no`, `text`）及 `kb_block` 表（`kind = 'table'`, `caption`）为唯一页码真源，设计确定性规则 + 集合定制解析器：

1. **通用去噪黑名单**（进入目录前必须剔除）：
   - 任何以 `.pdf` / `.xml` / `.txt` 结尾的原始文件名；
   - 书眉/页眉模式（如 `^Small Animal Clinical Nutrition\b`、`^\d{3,4}\s+[A-Z]`、`^Chapter\s+\d+\s*$`）；
   - 作者、机构、邮箱、DOI、版权行、名言引语（带引号且末尾带人名）；
   - 纯数字、单字/过短无意义碎片（<3 字符）或过长正文整段（>120 字符）；
   - 参考文献明细项（`References` 一节本身可保留 1 条 `level: 1`，其下方逐条文献不入目录）。

2. **分集合精准抽取策略**：
   - **SACN 5（69 章，每章 10–40 页）**：
     - `level: 1`：标准章内一级板块（`CLINICAL IMPORTANCE`、`PATIENT ASSESSMENT`、`Key Nutritional Factors`、`FEEDING PLAN`、`REASSESSMENT`、`REFERENCES`、`CASE XX-N` 等）；
     - `level: 2`：`Key Nutritional Factors` 与 `Other Nutritional Factors` 下的具体营养素小节（`Energy` / `Fat` / `Protein and Amino Acids` / `Potassium` / `Sodium and Chloride` / `Copper` / `Zinc` / `Iron` / `Antioxidant Vitamins` / `Fiber` / `Vitamins` 等），以及 `Table XX-N`（特别是含 `Key nutritional factors`、`Recommended levels`、`Risk factors`、`Causes` 的核心表）和 `Box XX-N`；
     - **单章条数控制**：**10–35 条**（硬上限 40 条）。
   - **FEDIAF 2025（~98 页）**：
     - `level: 1`：章节主标题（Introduction / Nutritional Guidelines / Dog Tables / Cat Tables / Appendices 等）；
     - `level: 2`：所有核心营养标准表（如 `Table III-3a` / `Table III-3b` / `Table III-4` 等，精确到真实 `page_no`）；
     - **条数上限**：**≤ 60 条**。
   - **NRC 2006（数百页）**：
     - `level: 1`：各章标题（能量、碳水与纤维、脂肪、蛋白与氨基酸、矿物质、维生素、营养需求汇总表等）；
     - `level: 2`：各章核心“Nutrient Requirements / Recommended Allowance”总结节与汇总表；
     - **条数上限**：**≤ 80 条**。
   - **ACVIM 共识（25 份）、IRIS 指南（5 份）、AAHA（10 份）、MERCK（5 份）、WSAVA（40 份）**：
     - 保留清晰的一级标题（诊断、分期、营养/膳食管理、治疗原则、监测）与核心表题；
     - 清洗 WSAVA 长指南中作者名/页眉噪声；
     - **条数上限**：中短文档（≤30 页）**≤ 30 条**；长文档（>30 页）**≤ 60 条**。

3. **页码范围（`pageFrom` / `pageTo`）精确规则**：
   - 章节/小节类目录：`pageFrom` 为标题首次出现页；`pageTo` 为下一个同级或更高级标题出现页（若在同一页则为同页，否则为下一标题页或前 1 页，确保 `pageFrom <= pageTo <= source.pageCount`）；
   - 表格/知识框类目录（`Table` / `Box`）：`pageFrom` 为表题出现页，`pageTo` 为该表实际结束页（默认为 `pageFrom`，若紧邻下一页出现 `continued` 或同类续表则延至续页），绝不跨十余页。

### 3.2 安全入库脚本与防覆盖机制

1. **新增目录刷新脚本**：`backend/scripts/knowledge-v3/rebuild-kb-toc.ts`
   - 支持 `--dry-run`（输出每份文档“旧条数 → 新条数”、示例目录与异常警告，不写库）；
   - 支持 `--collection SACN5` / `--only sacn5-chapters-SACN5-68` 分批验证；
   - 写入时单文档事务：`DELETE FROM kb_toc WHERE source_id = $1` → `createMany` 新目录；**绝不触碰 `kb_source` / `kb_page` / `kb_block`**；
   - 校验每条目录的 `pageFrom >= 1 && pageFrom <= pageTo && pageTo <= source.pageCount`，且 `title` 长度 2–120 字符、不含 `.pdf`。
2. **输出可读精修清单 & 同步防重导覆写**：
   - 将审核定稿的精修目录数据或确定性抽取规则同步沉淀到 `docs/knowledge-base/tools/build-page-layer.py`（或同目录精修配置文件，纳入 git），并补充 `docs/knowledge-base/tools/test-build-page-layer.py` 单测，保证未来全量跑 `import-page-layer.ts` 不会把 `kb_toc` 洗回 `d036114_xxxx.pdf`。
3. **只读保护（`knowledge-catalog.service.ts`）**：
   - 在 `KnowledgeCatalogService.get(documentId)` 增加安全防护：若某个文档因异常数据出现超长目录（>100 条），优先保留 `level <= 2` 并截断至上限附带提示，彻底杜绝未来单次 `kb_catalog` 撑爆上下文的风险。

---

## 4. 修改文件清单与隔离边界

**本方案只涉及知识库目录构建、刷新与只读目录服务，完全不碰 `recipe-designer/agent/` 任何文件**：
1. `backend/scripts/knowledge-v3/rebuild-kb-toc.ts`（新增：基于 DB `kb_page`/`kb_block` 抽取并原地刷新 `kb_toc`，支持 `--dry-run`、`--collection`、`--only`）
2. `backend/src/application/knowledge-v3/knowledge-catalog.service.ts`（只读返回增加单文档目录条数安全上限保护）
3. `docs/knowledge-base/tools/build-page-layer.py`（同步目录清洗/去噪与 `Table`/`Box` 页码范围规则，防止未来重导回滚）
4. `docs/knowledge-base/tools/test-build-page-layer.py` 与 `backend/tests/application/knowledge-v3/catalog.service.spec.ts`（补充单测）
5. （可选）精修目录核查报告或配置文件放在 `docs/knowledge-base/`

---

## 5. 抽样校对与审查验收清单

执行完成后（先在 `--dry-run` 输出样本自检，再刷库验证），审查者将逐条核验：
1. **伪目录彻底清零**：生产库 `SELECT COUNT(*) FROM kb_toc WHERE title ~ '\.pdf$'` 为 **0**。
2. **无脏噪声且条数合理**：
   - 无 `Small Animal Clinical Nutrition \d+` 页眉目录；
   - 任意单文档 `kb_toc` 条数 ≤ 80（超长文档 NRC / FEDIAF / WSAVA 均在 60–80 条以内，SACN5 单章在 10–35 条左右）；
   - 所有目录 `1 <= page_from <= page_to <= kb_source.page_count` 零越界。
3. **重点章节实测验收**：
   - `SACN5-68`（肝胆疾病）：调用 `kb_catalog("sacn5-chapters-SACN5-68")` 必须一眼清晰看到 `Energy`（p16）、`Table 68-8`（p16）、`Protein and Amino Acids`（p16–17）、`Copper`（p19）、`Zinc`（p20）、`Iron`（p20）、`Antioxidant Vitamins E and C`（p21）、`Fiber`（p22）、`FEEDING PLAN`（p23）；
   - 同步抽检 `SACN5-28`（高脂血症）、`SACN5-37`（肾病）、`SACN5-67`（胰腺炎）、`FEDIAF 2025`、`ACVIM 2019 犬慢性肝炎`、`IRIS 犬治疗指南`、`NRC 2006`。
4. **零退化**：`kb_find`、`kb_read` 与既有 `knowledge-v3` 单测全部通过，页码和 `anchor` 无任何变动。
