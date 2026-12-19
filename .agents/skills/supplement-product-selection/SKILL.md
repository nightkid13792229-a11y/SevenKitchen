---
name: supplement-product-selection
description: >-
  Use when selecting a dog supplement by chemical form / source on iHerb China, or running SevenKitchen's
  end-to-end supplement selection and admin-web onboarding workflow (例如「给狗补铜用哪种形态」「帮我看看 iHerb 上螯合铜哪个划算」
  「找一款人用低剂量藻油给狗狗做鲜食」「找一款专门用于生产的藻油」「帮我把这款补剂建档入库并归入等价组」).
  Covers DIY vs production selection criteria, local knowledge-base form verification, live cn.iherb.com
  product-page Supplement Facts & Other Ingredients auditing, scripted per-1000-unit pricing, automated
  front/label image downloading & visual verification, admin-web AI supplement draft onboarding,
  purpose-switch configuration (DIY / production / retail), equivalence group assignment & approval,
  and post-write verification.
---

# 补剂选品与后台自动建档闭环

## 这个 Skill 干什么

覆盖从「选哪一瓶」到「正式建档入库并归入等价组生效」的完整闭环：

1. **定形态**——结论必须来自本地营养知识库原文，没有原文就说「没查到」，不许凭常识补；
2. **分场景选品与比价**——区分「家庭 DIY 推荐」「工厂生产专用」「商城预分装售卖」三类目标，在 iHerb 中国站实读商品详情页的真实营养表、配料表与价格，按「每 1000 单位有效成分多少钱」分组排序；
3. **自动抓图 + 后台建档 + 等价组落地**——用户拍板后，直接抓取并肉眼核验高清正面图与背面营养表图，通过 SevenKitchen 管理后台「AI 新增补剂」完成建档、三类用途开关配置、等价组归组与审核、以及写入后全链路核验。

## 五条铁律

1. **没有原文就没有结论。** 每条「推荐 / 可用 / 不推荐」后面必须跟「文档名 + 页码（电子书写章节）+ 英文原句」；查不到就写「知识库没查到」，不要用经验代替。
2. **价格、含量与配料只从真实商品页读。** 读不到或表格排版有歧义就写「没读到 / 需看实拍标签图」，不估、不换算汇率、不拿标题营销数字当标签值。
3. **单价必须列出算式。** 用脚本算，不心算：`每 1000 单位 = (到手价 ÷ 份数) ÷ 每份有效含量 × 1000`。不同形态/有效成分谱（如 EPA+DHA 藻油 vs 纯 DHA 藻油）必须**分组比价，绝不混排**。
4. **狗狗安全配料必须逐项排雷。** 进入推荐前必读详情页 `Other Ingredients`，避开木糖醇/人工甜味剂、甜菊糖、柑橘/柠檬/甜橙精油、肠溶衣以及多余复方维生素（如额外 D3/K2）；若胶囊壳含少量山梨醇，需明确区分「工厂剪破挤油弃壳（可用）」与「整粒喂食/商城预分装（慎选）」。
5. **严禁直接写数据库。** 所有建档与等价组操作必须走管理后台官方流程（`https://sevenkitchen.cloud/ingredients/supplement-drafts` 与 `/supplement-shop/equivalence-groups`），留存正面图、标签图与选品依据。

---

## 第 0 步：确认「补什么」与「用在什么场景」

先明确两件事：

### 1) 目标营养素（中文名 + 规范字段 + 英文检索词）

| 中文 | 规范字段 | 英文检索词 |
|---|---|---|
| 铜 / 铁 / 锌 / 钙 / 镁 / 硒 / 碘 / 锰 | `minerals.copper` 等 | copper / iron / zinc… |
| 维生素 B12 | `vitamins.vitaminB12` | vitamin b12、methylcobalamin |
| 维生素 D | `vitamins.vitaminD` | vitamin d3 |
| 鱼油 / 藻油 / Omega-3 | `fattyAcids.epa`、`fattyAcids.dha`（合计 `derived.epaDha`） | omega 3 fish oil、algae oil、vegan omega 3 epa dha |
| 益生菌 | 无固定字段 | probiotic |

**复合配方（一瓶十几种营养素）不走单价比价流程**——直接说「这是复方，按整瓶买，看标签」。

### 2) 使用场景（决定选品侧重与后续开关）

| 场景 | 选品核心标准 | 剂型要求 |
|---|---|---|
| **家庭 DIY 推荐** | 优先人用单方、**剂量偏低或带刻度滴管**（方便小体型犬控量）、配料干净无调味/无甜味剂 | 液体滴管、低剂量软胶囊/片剂均可（系统 DIY 自购池已放行液体） |
| **工厂生产专用** | 优先**每 1000 单位成本最低**、**单粒高含量**（减少厨房剪胶囊人工）、**月销 1,000+ 货源稳**、无调味、有效成分比例贴合现有主力原料（如 EPA:DHA 2:1） | 优先高浓度软胶囊或易称量粉剂；若剪破挤油弃壳，可接受胶囊壳含少量山梨醇 |
| **兼顾补剂商城预分装** | 成本合理、货源稳、**内容物与胶囊壳全部安全**（零山梨醇、零调味）、标签带清晰保质期 | **必须非液体**（预分装商城不支持液体分装） |

---

## 第 1 步：定形态（查本地营养知识库原文）

知识库位于仓库根 `/Users/zhaochen/Documents/SevenKitchen/docs/knowledge-base/source-layer/`，在仓库根运行脚本检索（不要自己翻文件）：

```bash
python3 .agents/skills/supplement-product-selection/scripts/kb_search.py \
  "copper oxide" "copper bioavailability" "organic copper" --limit 6
```

**怎么用原文下结论：**

- 原文**明确否定**（should not be used / negligible bioavailability / 不宜）→ 判「不推荐」；
- 原文把它当**可用来源**描述 → 判「可用」；
- 原文**明确说优于别的形态** → 判「推荐」；
- 只是「不稳定」「数据有限」「需额外配伍维生素 E 抗氧化」这类**注意点** → 判「没结论 / 注意点」，把原文放在理由里，别升级成不推荐；
- **档位口径**：矿物质常分「有机络合 / 无机盐 / 氧化物」；其它类别按原文实际说法（如海洋来源 EPA+DHA vs 陆生植物 ALA、裂壶藻 *Schizochytrium sp.*、甲钴胺/氰钴胺、菌株）。**只到形态，不点品牌**；
- 换同义词（chelate / organic / proteinate / oxide / salt / bioavailability / triglyceride / ethyl ester / Schizochytrium）仍查不到 → 明确写「知识库没查到依据」，绝不编造。

---

## 第 2 步：市场候选与详情页实读（iHerb 中国站）

1. **关键词初筛**（搜英文词，脚本已内置 `r.jina.ai` 代理和商品 ID 去重；不要直连 `cn.iherb.com`，会 403）：

```bash
python3 .agents/skills/supplement-product-selection/scripts/ih_search.py "vegan omega 3 epa dha" --limit 15
```

2. **候选详情页逐一实读（关键步骤，不能只看标题！）**  
   对筛选出的前 6～12 个核心候选，直接通过 `curl -sL https://r.jina.ai/<商品页URL>` 拉取商品详情页，核实以下 5 项真实字段：
   - **真实库存与销量**：确认商品主体区块为 `In stock`（不要误读推荐位里的 `In stock`），记录近 30 天销量（如 `1,000+ sold in 30 days`）与页面人民币实时标价；
   - **真实 `Supplement Facts`**：`Serving Size`（每份几粒/几克/几毫升）、`Servings Per Container`（整瓶几份）、每份各有效成分准确毫克/微克/IU 数值；
   - **真实 `Other Ingredients`**：逐项排查柑橘/柠檬/甜橙精油、天然/人工香料、甜菊糖/木糖醇、山梨醇、肠溶衣、多余维生素；
   - **储存与保质信息**：如开盖冷藏、阴凉干燥处保存、效期；
   - **商品识别码**：提取 `Product code`（如 `NOR-01670`、`DRB-00618`）与 `UPC`，连同裸链接一并给用户，方便在 iHerb App 里直接搜编号定位、避开中英文搜不准或买错同品牌款。

---

## 第 3 步：脚本算单价、分组排序与推荐输出

基础标题快速算价可用内置脚本：

```bash
python3 .agents/skills/supplement-product-selection/scripts/ih_search.py "copper" --limit 12 \
  | python3 .agents/skills/supplement-product-selection/scripts/unit_price.py
```

当商品标题未写全有效成分或每份多粒/按毫升计（如 EPA+DHA 合计、每份 2 粒/2 mL）时，**必须以第 2 步实读的 `Supplement Facts` 为准，用 Python 脚本计算并输出完整算式**，禁止心算。

**计量口径：**

| 类别 | 按什么算 |
|---|---|
| 矿物质 | **元素量**（elemental amount），不是化合物总量 |
| 鱼油 / 藻油 | 含 EPA+DHA 款按 **EPA + DHA 合计**；纯 DHA 款**单独分组**按 DHA 算 |
| 维生素 A / D / E | 按 IU |
| 益生菌 | 每 10 亿 CFU |

**选品报告模板（5 段）：**
1. **形态结论**（严格带「文档名 + 页码/章节 + 英文原句」，没查到如实写明）
2. **市场上能买到的形态**（表格归纳形态、商品数、举例、鲜食适配特点）
3. **分组比价表**（到手价、规格与每份量、单粒/每 mL 含量、每 1000 单位单价与算式、配料排雷与鲜食/生产注意点）
4. **选品结论**（紧扣用户场景给 1～3 个清晰推荐，附直达链接与 App 商品代码；**不给每日剂量、不给疗程**；注明「以页面实时价为准」；若涉及跨来源合并等价组，提前讲清比例差异与双向互换/过敏原边界）
5. **待确认项**（请用户拍板选中哪款、用途角色、是否归入/改名等价组，确认后直接进入第 4～6 步自动建档）

---

## 第 4 步：用户拍板后 → 自动下载并肉眼核验高清证据图

用户确认要建档的商品后，**不要让用户手动存图传图**，由 Agent 直接完成：

1. 从该商品的 `r.jina.ai` 详情页抓取商品图片 URL（iHerb Cloudinary 链接可替换为 `/l/` 大图），批量下载到当前会话临时目录 `<Artifact Directory Path>/scratch/<sku>-images/`（**切勿写入项目工作区**）；
2. **必须用 `read_file` 亲自肉眼查看下载的图片**，从中选出最清晰完整的 2 张：
   - **正面瓶身图**（清楚看到品牌、品名、规格；同时用作 DIY 商品主图）；
   - **背面 `Supplement Facts` 标签图**（清楚看到 `Serving Size`、有效成分数值、配料表、储存条件与条形码），并与之前读出的文字数据交叉核对一致；
3. 将 2 张图以**单段文件名**（如 `front.jpg`、`label.jpg` 或 `<prefix>_front.jpg`、`<prefix>_label.jpg`）复制到 `<Artifact Directory Path>/browser_sandbox/uploads/`，供浏览器子代理直接上传。

---

## 第 5 步：管理后台自动建档、开关配置与等价组归组

委托 `browser` 子代理操作生产管理后台 `https://sevenkitchen.cloud`（若页面跳转登录页则立刻暂停请用户登录，保持原标签页续接，绝不猜密码）：

### 5.1 前置核对与等价组维护
- **对齐添加时机**：先到 `https://sevenkitchen.cloud/ingredients` 搜索库内现有同类生产补剂（如现有鱼油），核对它的「添加时机」（`随餐` vs `制作中`），新档案保持同口径；
- **修改等价组（如需要）**：若用户要求改组名或补充组定义说明，先去 `https://sevenkitchen.cloud/supplement-shop/equivalence-groups` 编辑保存（改名后组会暂时退回草稿，等第 5.4 步写入新补剂时勾选「本次一并审核通过」会同事务重新审过）。

### 5.2 在「补剂标准建档」填写草稿（`https://sevenkitchen.cloud/ingredients/supplement-drafts`）
1. 新建补剂草稿 → 在「证据与来源」上传正面图、标签图，填写 iHerb 商品链接与知识库选品依据；
2. 点击 **「AI 起草 / 识别标签」**，让系统自动读取标签并匹配饲料目录的「标签分类」与「目录规范名」（例如 `饲料添加剂` → `二十碳五烯酸（EPA）`、`二十二碳六烯酸（DHA）`）；
3. 起草完成后，**逐项核对并按核定值覆盖**：
   - **商品与基本信息**：原料名称只写物质名（不带「胶囊/液体/滴剂」等剂型词），用「品牌 + 产品规格」区分同物质；基准单位与展示单位必须 1:1（`PCS ↔ 粒/片`、`ML ↔ ml`、`G ↔ g`）；`每份多少` 严格按标签 `Serving Size` 填（胶囊整数，粉/液体可小数）；采购单位、换算倍数（1 瓶 = 多少粒/ml/g）、当前参考价、生产损耗率（默认 `1.05`）；
   - **营养档案**：按标签**每份**数值录入，确认系统自动折算成每 1 个基准单位（如 2 mL 含 EPA 285 / DHA 575 → 每 1 mL 为 142.5 / 287.5；2 粒含 EPA 800 / DHA 400 → 每 1 粒为 400 / 200），并确认默认目标营养素已勾齐；
   - **标签与合规**：核对标签分类、目录规范名与添加时机；
   - **保质期与储存**：油类补剂务必把「内容物是否油性」设为 **油性**；按标签原话填储存条件（如 `开盖后需冷藏保存`、`阴凉干燥处保存`）。

### 5.3 三类用途开关标准矩阵

| 目标角色 | 生产/采购 | DIY 推荐 | 补剂商城上架 | 配套要求 |
|---|---|---|---|---|
| **仅家庭 DIY 推荐** | 关闭 | **开启** | 关闭（不上架原因选「待定」） | 必填 DIY 购买平台（`iHerb`），填购买链接并上传正面图作 DIY 商品图；液体/固体均可 |
| **仅工厂生产专用** | **开启** | 关闭 | 关闭（不上架原因选「待定」） | 核对采购单位、换算倍数、采购价与生产损耗率 |
| **兼顾商城预分装** | 按需 | 按需 | **开启** | 必须非液体、内容物与胶囊壳均安全、填齐原厂保质期（月）并通过上架体检 |

### 5.4 等价组归组与风险边界
- **同口径原则**：组 = 营养素 × 形态/来源/有效成分谱。例如 `Omega-3 · 鱼油/藻油`（`OMEGA3_FISH_OIL`）**只收同时含 EPA+DHA 的来源**，纯 DHA 藻油严禁并入；
- **跨来源合并前的必告边界**：把不同来源（如鱼油与藻油）放同一组前，必须向用户讲清：① 有效成分比例差异（如 EPA:DHA 2:1 vs 1:2）；② 等价组为**双向互换**且当前补剂推荐池不自动按狗狗过敏原过滤（默认鱼油切藻油安全，但专做无鱼低敏食谱时需单独防护）；
- **组内优先级**：常规主力默认款排前（如 `0`），DIY 替代款（如低剂量滴管）或生产专用备选款排在后面（如 `1`、`2`），避免误顶掉普通食谱的默认展示；
- **一并审核**：写入时勾选 **「本次一并审核通过」**，确保同事务把组审到 `APPROVED`。

---

## 第 6 步：落库后全链路核验（缺一不可）

提交写入落库后，必须逐项核验完毕才算结束：

1. **写入后核验报告**：确认直接字段核验全通过（如 `55/55`）、功能核验全通过（`7/7`，含营养档案 `VERIFIED`、DIY 推荐 / 生产采购开关生效、等价替换可用、无重复）；
2. **等价组页面复核**（`https://sevenkitchen.cloud/supplement-shop/equivalence-groups`）：确认目标组状态为 **`已通过`（APPROVED）**，核对生产池、预分装池以及全部成员的名称、规格、单位、有效成分浓度、用途标签和排序；
3. **总开关复核**（`https://sevenkitchen.cloud/settings/pricing?tab=supplement`）：确认 **「启用补剂等价组候选」** 处于开启状态（只查看，不改动其他定价配置）；
4. **验证截图**：阅读浏览器子代理返回的最新截图，亲眼核对页面状态无误后，用非技术人员易懂的业务语言向用户汇报完成结果。

---

## 边界与常见坑

- **不给剂量、不给疗程**（「每天吃几粒/滴几毫升」「吃多久」一律交回配方计算或兽医/营养师）。
- **不保证最低价**：只用页面实时标价，注明「以页面价为准」。
- **不替人选药**：知识库给不出形态优劣结论时，把选择权交回用户，别用「通常更好」硬收口。
- **同一形态多种叫法**：（如甘氨酸铜 / 双甘氨酸铜 / 甘氨酸螯合铜）合并成一条并写「也叫：…」。

| 常见坑 | 处理方式 |
|---|---|
| 直连 iHerb 403 | 统一走 `r.jina.ai` 代理 |
| 同品牌鱼油与藻油长相几乎一样（如 Nordic Naturals Baby's DHA 60 mL 鳕鱼油 vs 30 mL 素食藻油） | 必核对 `Vegetarian` / `Schizochytrium` 字样，并给用户附 `Product code` 与 `UPC` |
| 标题写「1,000 mg」实为藻油总重而非 EPA+DHA | 必须读详情页 `Supplement Facts`，按真实 EPA/DHA 或元素量算单价 |
| 液体补剂开补剂商城上架 | 预分装商城不支持液体，液体只用于 DIY 自购推荐（关商城上架、选「待定」） |
| 改等价组名或加新成员后组退回草稿 | 建档提交时勾选「本次一并审核通过」，落库后回等价组页复核状态为 `已通过` |
| 知识库是英文的 | 检索用英文；给用户看的结论用中文业务语言，引用保留英文原句 |
