# 设计方案 1：食谱设计 Agent 学术联网全文读取通道升级

- **日期**：2026-12-14
- **状态**：已停用 / 随内置食谱 Agent 退场规划归档（2026-12-20），不再施工（见 `docs/superpowers/specs/2026-12-20-web-agent-slimming-design.md`）
- **负责模块**：`backend`（不改数据库 schema、不碰 `admin-web` / `miniapp`）
- **并行协作位置**：4 份并行改造方案之一（建议合并顺序：`方案 2（随时）`；代码类按 **`方案 1 → 方案 4 → 方案 3`** 顺序合并）
- **关联规格**：
  - 方案 2：`docs/superpowers/specs/2026-12-14-kb-v3-toc-enrichment-design.md`
  - 方案 3：`docs/superpowers/specs/2026-12-14-recipe-agent-plan-grounding-audit-design.md`（消费本方案提供的 `readStatus` 与 URL 状态契约）
  - 方案 4：`docs/superpowers/specs/2026-12-14-recipe-agent-medication-c-end-isolation-design.md`

---

## 1. 背景与痛点（基于 LuLu 订单 `CR202612131875` 实证）

在 2026-12-13 的 LuLu（犬胆泥淤积）定制食谱会话中，Agent 在确认本地知识库未覆盖“犬胆泥淤积”后正确触发了学术联网兜底，并命中了 2025 年最新综述（`PMC11768938`）、2025 年 JAVMA 综述、2022 年东京大学犬胆泥实验及 4 例病例报告。但**4 次 `academic_web_read` 尝试全部实质失败（0 篇正文真正读入）**：

1. **PMC 网页版撞人机验证被误判为成功**：抓取 `https://pmc.ncbi.nlm.nih.gov/articles/PMC11768938/` 返回 174 字 `Checking your browser - reCAPTCHA`，因 `academic-web-search.service.ts:618` 仅判断 `parsedHtml.content.length >= 100`，直接把验证页当成 `ok: true` 返回给模型。
2. **未接通免费公开官方全文 API**：NCBI PMC（`eutils.ncbi.nlm.nih.gov/entrez/eutils/efetch.fcgi?db=pmc&id=PMC...&retmode=xml`）与 Europe PMC（`www.ebi.ac.uk/europepmc/webservices/rest/PMC.../fullTextXML`）均为完全免费、无需账号/密钥的官方公开全文接口；已在生产机 `1.14.3.2` 实测 3.1s / 5.2s 直接返回 HTTP 200 完整 JATS XML（>210 KB）。
3. **备用代理失效 + 白名单误拦出版商附件域名 + 无法读 PDF**：
   - `r.jina.ai` 在国内生产机已连接超时；
   - `mdpi.com/.../pdf` 302 跳转至 `mdpi-res.com`，被白名单误拦为“非可信学术来源”；
   - `fetchTextWithSafeRedirects` 使用 `response.text()` 且硬截 `MAX_FETCH_BYTES = 500_000`，无法解析 1–5 MB 二进制 PDF 论文。
4. **裸截断会切丢论文核心结论（红队审查重点预警）**：现有 `academic_web_read` 默认 `maxChars = 3000`、硬上限 `8000`，且直接 `rawContent.slice(0, maxChars)`。接通 PMC 全文后，正文常达 25,000–60,000 字，前 3000–8000 字几乎全是作者机构与 Introduction，真正有用的 Results / Tables / Dietary Management / Conclusion 都在后半段，裸 `slice` 会导致“看似读了全文，实则核心结论全被切掉”。
5. **“未读即核验”漏洞**：`citation-audit.ts:113-122` 将 `academic_web_search` 返回的未读 URL 直接放进 `verifiedAcademicUrls`，导致读失败的链接依然被当作已核验来源过审。

---

## 2. 目标 / 非目标 / 反目标

### 2.1 目标（Goals）
- **G1 免费开放全文直读**：PMC / Europe PMC 文献（及含 `PMCID` 的论文）优先通过官方免费 JATS XML 接口稳定读出结构化正文，不再撞网页反爬验证页。
- **G2 闭源期刊优雅降级**：对付费闭源期刊（如 JAVMA / Wiley / Elsevier），先通过免费公开开放索引（OpenAlex / Europe PMC search / Unpaywall 公开元数据）查找合法开放全文副本；无开放副本时降级拉取 PubMed / Europe PMC 完整正式摘要（`ABSTRACT_ONLY`），绝不返回验证页或假成功。
- **G3 结构化分段提取，绝不裸切掉结论**：对长文（JATS XML / PDF / HTML）跳过作者单位、致谢、参考文献，优先输出「标题 + 摘要 + 章节目录 + 核心结果/临床管理/表格/结论」，并支持按需按节或偏移量续读。
- **G4 修复白名单与 PDF 解析，去除失效代理**：放行主流权威出版商官方附件/CDN 域名（保留完整 SSRF 与非学术过滤防护）；支持二进制 PDF 下载（上限提至 10 MB）与纯文本抽取；移除生产机已超时的 `r.jina.ai` 依赖。
- **G5 输出清晰的阅读完整度契约**：向工具返回与会话核验层暴露精确状态 `readStatus: 'FULL_TEXT' | 'ABSTRACT_ONLY' | 'FAILED'`，同时防范 `recipe_design_agent_message` 会话存储体积爆炸。

### 2.2 非目标（Non-Goals）
- 不接入任何需要付费订阅账号、绕过付费墙或违规爬虫的抓取方式（严格遵守合法免费公开接口与开放获取边界）。
- 不修改营养方案防幻觉审核逻辑与前端展示组件（由方案 3 负责消费本方案的契约）。
- 不修改本地知识库（方案 2）与禁药合规清洗（方案 4）。

### 2.3 反目标（Anti-Goals）
- **禁止**对 PMC 全文执行裸 `content.slice(0, 3000)` 导致结论与表格丢失。
- **禁止**仅靠页面任意位置出现 `"Sign in"` / `"Subscribe"` / `"reCAPTCHA"` 单个关键词就判 `FAILED`（很多开放获取期刊页脚常驻登录按钮，会造成严重误杀）。
- **禁止**把整篇 50,000 字全文直接写入 `recipe_design_agent_message` 导致前端打开会话抽屉卡死或超时。

---

## 3. 详细设计与共享契约

### 3.1 共享接口契约（供方案 3 消费，务必严格一致）

在 `backend/src/application/recipe-designer/agent/academic-web-search.service.ts` 导出以下类型：

```ts
export type AcademicReadStatus = 'FULL_TEXT' | 'ABSTRACT_ONLY' | 'FAILED';

export interface AcademicSectionInfo {
  index: number;
  title: string;
  charLength: number;
}

export interface AcademicReadResult {
  url: string;
  /** 实际读取落点（如闭源页通过开放索引命中 PMC 免费副本时的副本 URL） */
  resolvedUrl?: string;
  host: string;
  title: string;
  /** 本次读取的实际深度状态 */
  readStatus: AcademicReadStatus;
  /** 读取通道标识，便于排障与审计，如 pmc_efetch | europepmc_xml | pubmed_efetch | open_pdf | html_article */
  sourceChannel?: string;
  /** 面向模型返回的结构化精炼正文（摘要 + 章节目录 + 核心节/表格/结论，受 maxChars 控量） */
  content: string;
  /** 当文档包含多节时返回章节目录，便于模型必要时用 sectionIndex 按需续读 */
  sections?: AcademicSectionInfo[];
  truncated: boolean;
  /** 若为 ABSTRACT_ONLY 或 FAILED，简明说明客观原因（如“闭源期刊无开放全文，已返回 PubMed 正式摘要”） */
  note?: string;
}
```

### 3.2 多通道读取优先级流水线（`AcademicWebSearchService.read`）

`read` 入参扩展为 `{ url: string; maxChars?: number; sectionIndex?: number }`（默认 `maxChars = 8000`，上限 `12000`，下限 `500`）：

1. **通道 1：PMC / Europe PMC 标识符直通免费官方 JATS XML**
   - 从 URL 提取 `PMCID`（匹配 `pmc.ncbi.nlm.nih.gov/articles/PMC(\d+)`、`ncbi.nlm.nih.gov/pmc/articles/PMC(\d+)`、`europepmc.org/article/PMC/PMC(\d+)` 等）。
   - 优先调用 NCBI 官方接口：`https://eutils.ncbi.nlm.nih.gov/entrez/eutils/efetch.fcgi?db=pmc&id=PMC{id}&retmode=xml`；失败或超时再回退 Europe PMC 官方接口：`https://www.ebi.ac.uk/europepmc/webservices/rest/PMC{id}/fullTextXML`。
   - 解析 JATS XML（见 3.3 节），成功产出主体章节则返回 `readStatus: 'FULL_TEXT'`；若该 PMC 记录仅含摘要（某些受版权限制的 PMC 记录 `efetch` 只回 `<abstract>` 无 `<body>`），则如实返回 `readStatus: 'ABSTRACT_ONLY'`。

2. **通道 2：PubMed URL 直通 NCBI 官方摘要 + 尝试反查关联 PMCID**
   - 匹配 `pubmed.ncbi.nlm.nih.gov/(\d+)` 或 `europepmc.org/article/MED/(\d+)`：
   - 调用 `efetch.fcgi?db=pubmed&id={pmid}&retmode=xml`，同时解析 `<ArticleId IdType="pmc">`；
   - 若存在关联 `PMCID`，自动升级走**通道 1** 取完整正文（`resolvedUrl` 记为 `https://pmc.ncbi.nlm.nih.gov/articles/{pmcid}/`）；
   - 否则返回结构化标题 + 期刊 + 完整正式摘要，`readStatus: 'ABSTRACT_ONLY'`。

3. **通道 3：DOI / 期刊页（如 JAVMA / Wiley / Springer / MDPI HTML）查开放副本或直读**
   - 若 URL 为合法学术白名单 PDF（如 `.pdf` 或 `Content-Type: application/pdf`）：走**独立二进制流下载**（上限放宽至 **10 MB**，复用 SSRF 与白名单重定向检查），调用轻量 PDF 文本抽取库（优先复用仓库已有 PDF 解析依赖，如 `pdf-parse` / `pdfjs-dist`，先检查 `backend/package.json` 避免重复引入）抽取文本并做结构化提取；
   - 若为普通 HTML 页面：直连抓取后剥离 `<script>/<style>/<nav>/<header>/<footer>` 等噪声并做**防拦截页双条件判别**（见 3.4 节）；
   - 若直连被拒（403/401/429/超时）或被判定为拦截/付费墙壳页：尝试从 URL 提取 DOI 或页面标题/标识，向 **Europe PMC REST Search**（`https://www.ebi.ac.uk/europepmc/webservices/rest/search?query=...&resultType=core&format=json`）或 **OpenAlex 公开 API**（免费无密钥）反查：
     - 查到对应 `pmcid` → 自动升级走**通道 1** 返回 `FULL_TEXT`；
     - 查不到开放全文但查到完整正式摘要（`abstractText`） → 返回 `ABSTRACT_ONLY`；
     - 仍无结果 → 抛出或明确返回失败（`TOOL_FAILED` / `readStatus: 'FAILED'`），**绝不返回验证页**。

4. **彻底移除国内已失效的 `r.jina.ai` 依赖**（或改为显式开关且默认关闭）。

### 3.3 JATS XML / 长文结构化摘要与按需续读（解决裸 `slice` 截丢结论）

对 PMC JATS XML 解析器设计：
1. 剔除 `<ref-list>`（参考文献）、`<ack>`（致谢）、`<fn-group>`、`<contrib-group>`（冗长作者机构列表）。
2. 提取 `<article-title>`、`<abstract>`、所有 `<body>` 内一级 `<sec>`（标题 + 清洗后的段落文本）及 `<table-wrap>`（表题 + 单元格文本）。
3. **默认拼装策略（未指定 `sectionIndex` 时，在 `maxChars` 预算内最大化信息密度）**：
   - 必含：① 标题与发表年份/期刊；② 完整 `<abstract>`；③ 全文 `sections` 章节目录清单（含各节索引、标题、字数）；
   - 剩余字符预算按优先级分配给：① 含 `conclusion|summary|clinical|nutrition|diet|fat|protein|management|recommendation|result` 等关键词的章节 + `<table-wrap>` 表格；② 再按序补齐其他正文节；
   - 若总长超出 `maxChars`，置 `truncated: true`，并在末尾提示模型可通过 `sectionIndex` 按需续读具体章节。
4. 若调用方传入 `sectionIndex`，则聚焦返回该章节（及关联表格）的完整文本。

### 3.4 防反爬/验证页“双条件判别”（避免误杀正常学术页）

仅当**同时满足**以下两条时，才判为反爬拦截/登录墙壳页（`FAILED`）：
1. 标题或正文命中典型拦截特征（如 `Checking your browser`、`reCAPTCHA`、`cf-browser-verification`、`Attention Required! | Cloudflare`、`Verify you are human`、`Access Denied`、`Enable cookies`、`Purchase access`、`Institutional Login`）；
2. **且**剥离导航/页脚/脚本后的有效正文长度 `< 500` 字符（或有效非空段落 `< 2` 段）。

若页面正文已超过 1500 字实质学术内容，即便页脚含 `"Sign in"` / `"Subscribe"` 也**绝不误杀**。

### 3.5 学术域名白名单与重定向安全加固

- 在 `ACADEMIC_WEB_ALLOWED_HOSTS` 中补充常见权威开放出版商的官方文件/资源宿主（严格核查均为纯学术出版域名，绝不放宽商业站）：
  - `mdpi-res.com`（MDPI 论文 PDF/静态资源跳转域）
  - `ebi.ac.uk`（Europe PMC REST API 域）
  - `eutils.ncbi.nlm.nih.gov`（NCBI E-utilities 官方域）
  - `api.openalex.org`（OpenAlex 开放学术元数据域）
  - `jstage.jst.go.jp`（日本科学学术平台 J-STAGE，含 JVMS 等兽医核心期刊）
- 保持原有私有 IP / 回环地址 / DNS 重绑定 SSRF 防护不变。

### 3.6 会话核验映射升级（修复“未读即核验”漏洞，但不做过度拦截）

在 `backend/src/application/recipe-designer/agent/citation-audit.ts` 中新增/升级导出辅助结构（**与方案 3 约定的共享边界**）：
- 保留原有 `collectVerifiedAcademicUrls` 向后兼容（不破坏既有单测）；
- 新增 `AcademicUrlStatusEntry` 与 `collectAcademicUrlStatusMap(messages)`：
  - 记录每个 URL 在会话中的状态：`SEARCH_ONLY`（仅搜索结果出现过未读） / `FULL_TEXT` / `ABSTRACT_ONLY` / `FAILED`；
  - 若 `academic_web_read` 发生了副本解析（`url` 与 `resolvedUrl` 不同），**两个 URL 双向绑定到同一有效状态**，避免方案 3 或既有校验发生 `UNVERIFIED_ACADEMIC_URL` 误杀；
  - 若某 URL 先在 `academic_web_search` 出现（`SEARCH_ONLY`），随后 `academic_web_read` 明确返回 `FAILED`（或工具报错 `ok: false`），其状态降级为 `FAILED`（若后续另一条途径读成功则可恢复为 `FULL_TEXT` / `ABSTRACT_ONLY`）。
- 工具层 `tools.ts` 中 `academic_web_read` 的 `summary` 清晰展示读取深度，如：`已读取完整正文（PMC 官方接口，8 节，返回 7,820 字）` / `已读取正式摘要（闭源期刊无开放全文）`；同时控制 `academic_web_read` 单次返回 `content` 不超过 `12,000` 字，防止撑爆 `recipe_design_agent_message` 表与前端加载。

---

## 4. 修改文件清单与隔离边界

**本方案只修改以下文件（绝不触碰 `medication.ts`、`propose-plan.ts` 清洗逻辑、`knowledge-v3`、`admin-web`）**：
1. `backend/src/application/recipe-designer/agent/academic-web-search.service.ts`（核心改造：PMC/EuropePMC JATS XML 通道、结构化提取、PDF 二进制通道、防拦截双条件判别、白名单扩充、移除 `r.jina.ai`）
2. `backend/src/application/recipe-designer/agent/tools.ts`（`academic_web_read` 工具参数增加可选 `sectionIndex`、摘要文案透出 `readStatus` 与章节数、错误态清晰反馈）
3. `backend/src/application/recipe-designer/agent/citation-audit.ts`（仅新增 `AcademicUrlStatusEntry` 与 `collectAcademicUrlStatusMap`，**不改动** `propose_plan` 业务拦截流程——拦截逻辑由方案 3 接入）
4. `backend/tests/application/recipe-designer/academic-web-search*.spec.ts`（新增/补全完整单元测试）

---

## 5. 单元测试与审查验收清单

执行完成后，审查者将逐条核验以下项目：
1. **单测全绿**：`cd backend && npx tsc --noEmit` 通过，学术检索/阅读单测覆盖：
   - PMC URL → NCBI JATS XML 解析，验证跳过 References、优先保留 Abstract + 章节目录 + Clinical Summary/Table/Conclusions，返回 `readStatus: 'FULL_TEXT'`；
   - NCBI 失败时自动回退 Europe PMC XML；
   - `sectionIndex` 按需续读指定章节；
   - 174 字 `Checking your browser - reCAPTCHA` 壳页被精准判为失败，而正文 >1500 字且页脚含 `"Sign in"` 的页面不被误杀；
   - `mdpi.com/.../pdf` 302 跳转 `mdpi-res.com` 放行并成功解析 PDF（>500KB 不截断）；
   - 闭源期刊（如 JAVMA）无免费全文时降级返回 `ABSTRACT_ONLY` 或明确失败，且 `url` 与 `resolvedUrl` 双向写入状态映射；
   - 营销/社区域名（小红书/知乎/商业粮）与内网私有 IP 依然 100% 拦截。
2. **线上真实链路冒烟验证**（在生产机或同源网络下用只读脚本验证 LuLu 案 4 个真实 URL）：
   - `https://pmc.ncbi.nlm.nih.gov/articles/PMC11768938/` → 成功返回 `FULL_TEXT`，正文内包含 Clinical Summary / Dietary Fat / Omega-3 / Methionine 等核心营养结论；
   - `https://europepmc.org/article/PMC/PMC11768938` → 成功返回 `FULL_TEXT`；
   - `https://www.mdpi.com/2076-2615/16/17/2771/pdf`（或开放 PDF）→ 不再报 `非可信学术来源（mdpi-res.com）`；
   - `https://avmajournals.avma.org/...` → 不返回空白或假成功，优雅降级为 `ABSTRACT_ONLY` 或明确失败。
