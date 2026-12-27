# 04 · 新原料建档、补剂全闭环选品与采购商品建品

本手册覆盖全部「新增或换款建档」需求，按业务形态分 **4 条清晰建档线** 执行（换款建采购商品 / 营养补剂 / 全新普通食材 / 全新随单包材）。配合底座 [00-tablet-api-and-wecom.md](00-tablet-api-and-wecom.md) 及本技能 `scripts/` 使用。

> **全局建档铁律**：
> 1. 凡涉及**新建标准原料**（线 B / C / D），必须先查重并输出完整核对清单请用户确认，**严禁未经确认擅自落库**；
> 2. 任何新原料落库并补齐后置设置后，**必须调用 `GET /admin/ingredients/health-audit?keyword=<原料名>` 跑一次「原料健康体检」**，确认零红灯（`ERROR`）再汇报完成；若仍有告警或待人工补录项，必须如实汇报，不得隐瞒。

---

## 线 A：已有标准原料，仅换品牌 / 规格 / 渠道（新建采购商品 SKU）

适用场景：日采或线上补货时，标准原料（如 `小麦胚芽油`、`羊里脊`、`鸡大胸`）已在库内，只是买了新品牌或新包装规格。

1. 先查现有采购商品避免重复建品：`GET /staff/purchasing/ingredients/:ingredientId/procurement-skus`；
2. 查表单可选项与单位口径：`GET /staff/purchasing/procurement-sku-form-options?ingredientId=...`；
3. 调用 `POST /staff/purchasing/ingredients/:ingredientId/procurement-skus` 创建采购商品，准确填写 `packaging`（包装规格）、`purchaseUnit`（采购单位）、`purchaseToBaseRatio`（换算倍数，如 1 瓶 = 500 ml）、`purchaseChannel`（渠道）、`currentPurchasePrice`（参考实价），日采场景顺带传 `orderImportId` 自动绑定。

---

## 线 B：营养补剂选品、排雷比价、后台建档与等价组闭环

覆盖从「选哪一瓶」到「正式建档入库、归入等价组并设好安全库存」的完整闭环。

### B0. 五条铁律

1. **没有原文就没有结论**：每条「推荐 / 可用 / 不推荐」必须附「文档名 + 页码（电子书写章节）+ 英文原句」；查不到就写「知识库没查到」，绝不凭经验补。
2. **价格、含量与配料只从真实商品页读**：读不到或有歧义就写「没读到 / 需看实拍标签图」，不估、不换算汇率、不拿标题营销数字当标签值。
3. **单价必须脚本算并列算式**：`每 1000 单位 = (到手价 ÷ 份数) ÷ 每份有效含量 × 1000`。不同形态/成分谱（如 EPA+DHA 藻油 vs 纯 DHA 藻油）**分组比价，绝不混排**；复合配方不走单价比价，按整瓶看标签。
4. **狗狗安全配料逐项排雷**：必读详情页 `Other Ingredients`，避开木糖醇/人工甜味剂、甜菊糖、柑橘/柠檬/甜橙精油、**葡萄籽油（grapeseed oil）**、肠溶衣及多余复方维生素（如额外 D3/K2）；若胶囊壳含少量山梨醇，明确区分「工厂剪破挤油弃壳（可用）」与「整粒喂食/商城预分装（慎选）」；面向易敏体质犬时，主动对比油脂基底来源（如葵花籽来源 vs 大豆来源生育酚）供用户权衡。
5. **严禁直接写库，也不再走旧浏览器 AI 草稿页**：全部标准原料新增/编辑/等价组提案统一走官方 `IngredientProposal` 基座（见 [ingredient-lifecycle](../../ingredient-lifecycle/SKILL.md)），留存正面图、标签图与选品依据，交管理员在 Web「原料审核工作台」审核通过。

### B1. 确认目标营养素与使用场景

| 场景 | 选品核心标准 | 剂型要求 |
| :--- | :--- | :--- |
| **家庭 DIY 推荐** | 优先人用单方、**剂量偏低或带刻度滴管**（方便小犬控量）、配料干净无调味/无甜味剂 | 液体滴管、低剂量软胶囊/片剂均可（DIY 自购池已放行液体） |
| **工厂生产专用** | 优先每 1000 单位成本低、货源稳（月销 1,000+）、无调味、有效成分比例贴合现有主力原料 | 常规优先高浓度软胶囊或易称量粉剂；**需低剂量精准投放的脂溶性维生素（如维生素 D3 滴剂、液体维生素 E）可选用液体滴剂用于生产**，并与补剂商城预分装胶囊双轨并行 |
| **兼顾补剂商城预分装** | 成本合理、货源稳、**内容物与胶囊壳全部安全**（零山梨醇、零调味）、标签带清晰保质期 | **必须非液体**（预分装商城不支持液体分装） |

### B2. 定形态（查本地营养知识库原文）

在仓库根运行检索脚本（不要自己翻大文件）：

```bash
python3 .agents/skills/procurement-and-inventory/scripts/kb_search.py \
  "copper oxide" "copper bioavailability" "organic copper" --limit 6
```

- 原文明确否定 → 判「不推荐」；描述为可用来源 → 判「可用」；明确优于其他形态 → 判「推荐」；仅为注意点（不稳定/数据有限/需配伍抗氧化）→ 判「注意点」，不升级为不推荐；只到形态不点品牌。

### B3. iHerb 候选检索、详情页实读与平板直邮核验

1. **关键词初筛**（英文词，内置 `r.jina.ai` 代理；不要直连 `cn.iherb.com`，会 403）：
   ```bash
   python3 .agents/skills/procurement-and-inventory/scripts/ih_search.py "vegan omega 3 epa dha" --limit 15
   ```
2. **前 6～12 个核心候选逐一实读详情页**（`curl -sL https://r.jina.ai/<商品页URL>`），核实 6 项真实字段：
   - 真实库存（主体区块 `In stock`，非推荐位）、近 30 天销量与人民币实时价；
   - 真实 `Supplement Facts`（`Serving Size`、`Servings Per Container`、每份准确含量）；
   - 真实 `Other Ingredients` 逐项排雷；
   - 储存与保质信息；
   - 商品识别码 `Product code` 与 `UPC`（防买错同品牌形似款）；
   - **中国区可直邮核验**：网页端 `In stock` 不代表能发中国大陆！核心候选定案前，通过平板 iHerb App 深度链接直达商品页核实**无顺丰跨境直邮（SF PCR）禁运拦截**。
3. **脚本算单价与 5 段式选品报告**：
   - 基础快算可用 `ih_search.py ... | python3 .agents/skills/procurement-and-inventory/scripts/unit_price.py`；多粒/毫升/合计成分必须以实读 `Supplement Facts` 为准用 Python 脚本计算并列算式（矿物质按元素量、鱼油/藻油 EPA+DHA 合计与纯 DHA 分组算、维 A/D/E 按 IU、益生菌按每 10 亿 CFU）。
   - 输出 5 段报告：形态结论（带原文引用）→ 市场形态概览 → 分组比价表 → 选品结论（不给每日剂量、不给疗程、注明以页面实时价为准）→ 待用户拍板确认项。

### B4. 用户拍板后 → 自动抓高清证据图并肉眼核验

1. 从详情页提取商品图 URL（Cloudinary 链接替换为 `/l/` 大图），下载到当前会话临时目录 `<Artifact Directory Path>/scratch/<sku>-images/`（**切勿写入项目工作区**）。
   - **防 403 避坑**：不要用 Python `urllib.request.urlretrieve`（会报 HTTP 403），统一用 `curl -sL -A "Mozilla/5.0" -o <文件> "<URL>"` 下载。
2. 必须用 `read_file` 亲自肉眼查看下载图，选出最清晰完整的 2 张（正面瓶身图 + 背面 `Supplement Facts` 标签图）并与文字数据交叉核对一致。
3. 核验通过后，**直接调用官方无头传图接口** `POST /api/v1/admin/ingredient-proposals/upload-image`（`multipart/form-data`，字段名 `file`）获取 `url` / `key`，填入提案的 `evidence.frontImageUrl` / `evidence.labelImageUrl`（不再需要委派浏览器上传旧草稿页）。

### B5. 用户拍板后 → 交接给 `ingredient-lifecycle` 提交统一提案

> 旧浏览器 `/ingredients/supplement-drafts` AI 起草页已于 2026-12-26 下线。

按 [ingredient-lifecycle](../../ingredient-lifecycle/SKILL.md) 规范，通过官方接口 `POST /api/v1/admin/ingredient-proposals`（必填 `title`，并传 `action: "CREATE"`, `ingredientType: "SUPPLEMENT"`, `source: "EXTERNAL_AGENT"`, `submitForReview: true`）一次性带上 `payload`（主档、单位口径 `PCS↔粒/片/滴` / `ML↔ml` / `G↔g`、`physicalForm` 枚举、按每 1 基准单位折算的 `nutritionProfileOps`、原厂保质期与储存条件、三开关矩阵、安全库存、`properties.label_category` + `properties.label_names`、`allergenTagOps`、`equivalenceGroupId` / `equivalencePriority`）以及 `evidence`（**`servingUnitsPerDose`** 须 > 0 才会持久化整条标签证据记录、高清正面图/标签图 URL、`labelText`、`productUrl`、`productName`）。

**三类用途开关标准矩阵**：

| 目标角色 | 生产/采购 | DIY 推荐 | 补剂商城上架 | 配套要求 |
| :--- | :---: | :---: | :---: | :--- |
| **仅家庭 DIY 推荐** | 关闭 | **开启** | 关闭（原因选「待定」） | 填 DIY 平台（`iHerb`）、链接与正面主图；液体/固体均可 |
| **仅工厂生产专用** | **开启** | 关闭 | 关闭（原因选「待定」） | 核对采购单位、换算倍数、采购价与损耗率；生产用低剂量滴剂可开启 |
| **生产 + DIY 兼用（如液体滴剂）** | **开启** | **开启** | 关闭（原因选「待定」） | 计量与安全库存统一按「滴」，配齐 DIY 链接与主图 |
| **仅补剂商城 / 兼顾预分装** | 按需（纯商城款关闭） | 按需 | **开启** | 必须非液体、内容物与胶囊壳全安全、填齐原厂保质期（月）并通过上架体检 |

- **等价组归组与优先级排定原则**：
  - 组 = 同核心营养素及允许排产互换的等价组（鱼油与藻油、鸡蛋壳粉与碳酸钙/柠檬酸钙分别保持同组，排产切换时自动做狗狗过敏原校验；洋车前子壳粉与菊粉独立分设两组）；
  - **新建补剂提案时必须同步排定组内优先级（`equivalencePriority`，`0` 最前）**：
    - **换代清尾货（老款还有余量要先用完）**：保持老款排在前面、新款排在老款之后，两边都开启生产排单；老款消耗至微量阈值（粒/片 `≤ 1`、粉剂 `≤ 2g`、滴剂 `≤ 10 滴`）且无在途时，系统会自动关闭老款生产排单，新款无缝接棒成为生产第 1；
    - **立刻启用新款（老款已清空或停用）**：直接将新款排在首位，并关闭老款生产排单；
    - **纯商城零售 / 纯 DIY 推荐款**：仅按商城/DIY 排序，不开启生产排单，不影响工厂排产切换。
- **提交后交付审核链接**：将 `preview` 校验结果与 `https://sevenkitchen.cloud/ingredients/proposals?id=<proposalId>` 发给用户，等待管理员人工审核通过。

### B6. 管理员审核通过后闭环衔接

1. 提案通过时后端会单事务正式落库并自动执行写入后回查（营养档案直接置为 `VERIFIED`、等价组同步生效）；
2. 若需确认体检结果，可调用 `GET /admin/ingredients/health-audit?keyword=<原料名>` 复核零红灯；
3. 开启了补剂商城上架且属特殊剂型/规格的，提醒核对「补剂商城 → 补剂包材」规则是否匹配；
4. 如需随后采购，直接衔接手册 `03` 加入平板 iHerb 购物车并登记在途；生产端排产会按等价组与优先级自动完成新老款切换与尾货清零，**不再要求批量改写历史在售公开食谱**（保留原食谱供 DIY 用户参考）。

---

## 线 C：全新普通食材标准原料建档

适用场景：库内尚无该标准食材档案（如新增肉类、鱼类、蔬菜、谷物、菌菇等）。**严禁走老入口建出没有营养档案或没有采购商品的“空壳食材”**。

1. **查重与核对清单（先请用户确认再落库）**：
   - 先查询现有原料清单（`GET /admin/ingredients` 或 `GET /admin/inventory`）确认确无同名/同物档案（特别留意**鲜货与干货切勿混建在同一条原料下**，含水量与营养密度差异极大）；
   - 向用户输出完整建档核对清单并等待确认，清单必含：
     - **基础与单位**：标准原料名、基准单位（通常 `G` / `ML`）与展示单位；
     - **营养档案来源**：权威数据源及生/熟状态（**生/熟双态优先配齐**，避免仅录单态导致后续食谱提示不完整；食材**无需**录入原厂保质期）；
     - **采购商品（按开关触发）**：仅当 `procurementEnabled = true` 时才强制要求至少 1 条采购商品（名称、包装规格、采购单位、换算倍数、渠道与参考单价）；关闭采购开关时允许 0 条（审核工作台会给提醒但不阻断）；
     - **合规标签**：标签类型（`饲料原料` / `饲料添加剂`）与官方目录规范名；
     - **过敏原标签**：凡属禽肉、畜肉、鱼虾贝、蛋奶、谷物、豆类、坚果等潜在致敏食材，必须同步列出拟标注的过敏原标签；
     - **库存与安全库存默认口径**：除饮用水等特殊不盘点项外，**新建食材统一默认「需要入库（`inventoryTracked = true`）」**——商超当日达稳定可买的统一设安全库存为 **`0`**（有剩自动抵扣、扔弃由车间在完工页顺手登记「废料」，极易坏叶菜日后可由员工在小程序库存/盘点页一键切为「无需入库」）；必须走线上快递备货的按「物流天数 + 2～3 天缓冲」设初始安全库存；
     - **DIY 推荐商品（按需）**：如希望在家庭 DIY 制作单展示购买链接与主图，一并确认。
2. **提交统一提案（旧 `/admin/ingredient-creation/foods/*` 已下线）**：用户确认清单后，按 [ingredient-lifecycle](../../ingredient-lifecycle/SKILL.md) 先以 `submitForReview: false` 调用 `POST /api/v1/admin/ingredient-proposals`（必填 `title`，传 `action: "CREATE"`, `ingredientType: "FOOD"`, `source: "EXTERNAL_AGENT"`），一次性把主档（注意食材 `CREATE` 禁止填大于 0 的 `currentPricePerPurchaseUnit`）、生/熟 `nutritionProfileOps`、`procurementSkuOps`、`procurementEnabled`、`inventoryTracked`、`safetyStock`、`properties.edible_yield_rate`、`properties.label_category` + `properties.label_names`、`allergenTagOps` 及可选 `recommendedProductOps` 写入草稿，调 `/preview` 确认 **0 硬阻断**后再调 `/submit` 送审，并给出 Web 审核直达链接 `https://sevenkitchen.cloud/ingredients/proposals?id=<proposalId>`。
3. **审核通过与体检收口**：管理员在审核工作台点击通过后单事务落库并自动回查（无需再做二次补齐）。如需复核可调用 `GET /admin/ingredients/health-audit?keyword=<原料名>`。

---

## 线 D：全新包材标准原料建档（仅限随单消耗品）

适用场景：新增随鲜食或补剂订单消耗的包装耗材（泡沫箱、冰袋、保温袋、真空袋、自封袋、热敏标签纸、干燥剂、补剂铝箔袋等）。

> **资产边界红线**：仅**随单消耗品包材**进原料库；**设备、厨具、密封盒、周转箱等固定资产一律不进原料库**，直接走手册 `06` 非原料日常运营采购与财务记账。

1. **查重与核对清单（先请用户确认再落库）**：
   - 先查现有包材档案避免重复建档；
   - 向用户输出核对清单并确认：标准包材名、品牌与规格、采购渠道、采购单位、换算倍数、参考单价、**单件自重（克，`weightG`，必填）**、泡沫箱等外箱类**最大承重/容量（克，`maxCapacityG`，必填）**、以及按线上快递周期拟定的初始安全库存；**消耗品类型默认固定为「消耗品（`is_consumable = true`）」**，不再询问用户是否固定资产。
2. **提交统一提案与挂载提醒**：
   - 用户确认后，按 [ingredient-lifecycle](../../ingredient-lifecycle/SKILL.md) 先以 `submitForReview: false` 调用 `POST /api/v1/admin/ingredient-proposals`（必填 `title`，传 `action: "CREATE"`, `ingredientType: "PACKAGING"`, `source: "EXTERNAL_AGENT"`），`payload` 带上 `procurementEnabled: true`、`inventoryTracked: true`、`properties: { is_consumable: true }`、`safetyStock`、`weightG`（外箱必带 `maxCapacityG`）及采购信息，调 `/preview` 确认 **0 硬阻断**后再调 `/submit` 送审，并将 `https://sevenkitchen.cloud/ingredients/proposals?id=<proposalId>` 交管理员审核通过；
   - **必核自动扣减挂载**：提醒并协助用户在审核通过后将新包材挂载到「全局配置 → 包材自动扣减」对应槽位或「补剂商城 → 补剂包材规则」（未挂载则发货时不会自动扣减库存）。
