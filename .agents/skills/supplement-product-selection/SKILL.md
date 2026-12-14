---
name: supplement-product-selection
description: Use when the user asks which product form / chemical form of a nutrient to buy for their dog, or asks to find and price-compare a supplement on iHerb China (例如「给狗补铜用哪种形态」「帮我看看 iHerb 上螯合铜哪个划算」). Produces a form recommendation grounded in the local knowledge base plus a per-unit-nutrient price table from cn.iherb.com.
---

# 补剂选品：定形态 + iHerb 比价

## 这个 Skill 干什么

给一个营养素（铜、铁、B12、鱼油…），产出两样东西：

1. **该用哪种形态**——结论必须来自本地营养知识库的原文，没有原文就说"没查到"，不许凭常识补；
2. **买哪一瓶**——在 iHerb 中国站找真实商品，按「每 1000 单位有效成分多少钱」排序，给出推荐理由。

产出最后交给 Web 端建档（那边只负责录入、门禁、落地配置）。

## 三条铁律

1. **没有原文就没有结论。** 每条"推荐 / 不推荐"后面必须跟「文档名 + 页码 + 原句」；查不到就写「知识库没查到」，不要用经验代替。
2. **价格与含量只从页面上读。** 读不到就写「没读到」，不估、不换算汇率、不拿标题里的营销数字当标签值。
3. **单价必须列出算式。** 用脚本算，不心算：`每 1000 单位 = 每份价 ÷ 每份含量 × 1000`。

## 第 0 步：先确认补的是什么

问清楚（或从用户话里取）：**中文名 + 规范字段 + 英文名**。常用对照：

| 中文 | 规范字段 | 英文检索词 |
|---|---|---|
| 铜 / 铁 / 锌 / 钙 / 镁 / 硒 / 碘 / 锰 | `minerals.copper` 等 | copper / iron / zinc… |
| 维生素 B12 | `vitamins.vitaminB12` | vitamin b12、methylcobalamin |
| 维生素 D | `vitamins.vitaminD` | vitamin d3 |
| 鱼油 / Omega-3 | `fattyAcids.epa` | omega 3 fish oil |
| 益生菌 | 无固定字段 | probiotic |

**复合配方（一瓶十几种营养素）不走这个流程**——比不了单价，直接说"这是复方，按整瓶买，看标签"。

## 第 1 步：定形态（查原文）

知识库在 SevenKitchen 仓库里（默认 `/Users/zhaochen/Documents/SevenKitchen`）。在仓库根用脚本查，不要自己翻文件：

```bash
python3 .agents/skills/supplement-product-selection/scripts/kb_search.py \
  "copper oxide" "copper bioavailability" "organic copper" --limit 6
```

输出形如：

```
[1] FEDIAF-Nutritional-Guidelines_2025-ONLINE.pdf（fediaf-...）第 25 页
    Copper Owing to its low availability copper oxide should not be considered as a copper source…
```

**怎么用这些原文下结论：**

- 原文**明确否定**（should not be used / negligible bioavailability / 不宜）→ 判「不推荐」；
- 原文把它当**可用来源**描述 → 判「可用」；
- 原文**明确说优于别的形态** → 判「推荐」；
- 只是"不稳定""数据有限""吸收一般"这类**注意点** → 判「没结论」，把原文放在理由里，别升级成不推荐。

**档位口径**：矿物质常分「有机络合 / 无机盐 / 氧化物」；**其它类别按原文实际说法**，不要硬套（鱼油是甘油三酯型/乙酯型，B12 是甲钴胺/氰钴胺，益生菌是菌株）。**只到"什么形态"，不点具体品牌。**

**检索不到时**：换同义词再试一轮（chelate / organic / proteinate / oxide / salt / bioavailability）；仍为空就写「知识库没有这一类的形态依据」，不要编。

## 第 2 步：市场候选（iHerb 中国站）

```bash
python3 .agents/skills/supplement-product-selection/scripts/ih_search.py "copper" --limit 12
```

返回 JSON：商品名、链接、人民币价、每份价。**只认页面上真实出现的价格。**

要点：

- 直连 `cn.iherb.com` 会 403，脚本走 `r.jina.ai` 阅读代理，不要自己写别的抓法；
- 搜英文词（`copper`、`methylcobalamin`、`omega 3`），中文站对中文关键词的覆盖不稳定；
- 同名商品会有多个链接，按商品 id 去重（脚本已处理）；
- 标题里的形态词就是市场在卖的形态（`Bisglycinate`、`Glycinate`、`Albion`…），要如实写进候选表。

## 第 3 步：算单价、排序

把上一步的 JSON 直接管道给：

```bash
python3 .agents/skills/supplement-product-selection/scripts/ih_search.py "copper" --limit 12 \
  | python3 .agents/skills/supplement-product-selection/scripts/unit_price.py
```

得到一张 Markdown 表（到手价 / 规格 / 每份含量 / 每 1000 单位 / 说明）。

口径：

| 类别 | 按什么算 |
|---|---|
| 矿物质 | **元素量**（标签上的 elemental amount），不是化合物总量 |
| 鱼油 | EPA + DHA 合计 |
| 维生素 A/D/E | 按 IU |
| 益生菌 | 每 10 亿 CFU |

标注要求：

- 脚本默认「每份 = 1 粒」；若商品页写 `Serving Size 2`，用 `--serving-units 2` 重算，并在结论里写明；
- 标题没写含量/粒数 → 表里显示「—」，结论里写「标题没写含量，需看标签」；
- 不同形态混在一张表里时，**按形态分组**，不要混排比价。

## 第 4 步：按这个模板输出

````markdown
## 补铜：形态与选品

### 1. 形态结论
- **推荐：无机盐（硫酸铜）** —— 原文：SACN5_6.pdf 第 37 页「…」
- **不推荐：氧化物** —— 原文：FEDIAF 2025 第 25 页「Owing to its low availability copper oxide
  should not be considered as a copper source」
- **有机螯合：没查到依据**（知识库里没有对比犬用螯合铜的原文）
- 没覆盖到的：具体盐之间（硫酸铜 vs 碳酸铜）的吸收差异、犬日常补铜的形态选择原则

### 2. 市场上能买到的形态
| 形态 | 在卖的商品数 | 举例 |
|---|---|---|
| 甘氨酸/双甘氨酸铜 | 6 | NOW Foods Copper Glycinate |
| 螯合铜（Albion） | 2 | Swanson Albion Copper |
| 离子铜（液体） | 1 | Trace Ionic Copper |

### 3. 比价（按元素量，每 1000mg）
| 商品 | 到手价 | 规格 | 每份含量 | 每 1000mg | 说明 |
|---|---|---|---|---|---|
| Swanson Albion Copper | ¥80.76 | 300 片 | 2mg | ¥134.60 | 按每份 1 粒 |
| … | | | | | |

### 4. 结论
买 **Swanson Vitamins, Albion® Copper, 2mg × 300 片（¥80.76）**：
每 1000mg 元素铜 ¥134.60，是同形态里最便宜的；链接：<https://cn.iherb.com/pr/...>

### 5. 交给建档的信息
商品名、品牌、规格（300 片）、每份几粒（1）、采购价（¥80.76）、上面第 1 段的形态结论。
````

**第 5 段是给 Web 端「AI 添加原料 → 补剂 → 建档」用的**：进页面后，把形态结论和选中商品贴进「选品依据」，再传正面图与标签图，剩下的录入、门禁、落地配置在那边完成。

## 边界（别越界）

- **不给剂量、不给疗程**（"每天吃几粒""吃多久"一律交回人/兽医）。
- **不保证最低价**：iHerb 价格会变、有活动码，结论里注明"以页面价为准"。
- **不替人选药**：如果知识库给不出结论，就把选择权交回去，别用"通常更好"来收口。
- **复方不比单价**：一瓶十几种营养素的，只报整瓶价格。
- **同一形态的多种叫法**（甘氨酸铜 / 双甘氨酸铜 / 甘氨酸螯合铜）在结论里并成一条，写「也叫：…」。

## 常见坑

| 坑 | 处理 |
|---|---|
| 直连 iHerb 403 | 用 `r.jina.ai` 代理（脚本已内置） |
| 标题写"铜 3mg 120片"，但没写形态 | 只报价格，形态写「标题没写」 |
| 标签只存在图片里 | 说"含量需看标签图"，把判断留给 Web 端传图那一步 |
| 促销码、会员价混在一起 | 只用页面标价，注明以页面为准 |
| 知识库是英文的 | 检索用英文；给用户看的结论用中文，引用保留英文原句 |
