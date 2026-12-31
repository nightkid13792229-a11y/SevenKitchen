---
name: diy-affiliate-links
description: >-
  SevenKitchen DIY 推荐补剂联盟推广链接全生命周期技能：涵盖京东联盟永久链接转换、
  淘宝联盟（阿里妈妈）选品取淘口令、iHerb 官方兜底链接配置、严格店铺白名单与规格核对、
  浏览器温和防风控检索节奏、官方巡检接口核验及通过原料审核工作台提交提案。
  Triggers on: 配置DIY推荐链接、更新京口令/淘口令、京东联盟转长期链接、排查下架或失效推广链接、
  核对DIY补剂规格与佣金升级、diy affiliate links, jd union permanent link, alimama diy supplement.
---

# 七号厨房 · DIY 补剂联盟推广链接操作手册

用于新增、升级、替换、核验小程序 DIY 制作单中的补剂推荐购买链接（`Ingredient.properties.purchase_link`）。所有落库修改必须通过 `ingredient-lifecycle` 技能走官方「原料审核工作台」提案队列，严禁直写数据库或自行审批通过。

---

## 1. 平台优先级、店铺白名单与规格铁律

1. **平台优先级**：**京东联盟（长期链接，每日自动巡检） > 阿里妈妈/淘宝联盟（约 30 天淘口令） > iHerb 官方直链**。
2. **京东联盟严格店铺白名单**（注意：即使勾选 `isZY` 自营筛选，结果仍会混入非自营 POP 店，必须同时核对红色「自营」标与店铺名）：
   - **京东自营旗舰店**：必须**同时具备红色「自营」标签 AND 店铺名含「自营旗舰店」**（如 `京东健康海外自营旗舰店`、`诺奥（NOW）海外京东自营旗舰店`、`西知堂传统滋补京东自营旗舰店`；排除无红标的 `诺奥海外旗舰店` 等 POP 店）。
   - **iHerb 京东官方旗舰店**：`iHerb海外官方旗舰店`、`iHerb海外旗舰店`、`iHerb健康海外旗舰店`、`iHerb营养海外旗舰店`。
   - **亚马逊官方旗舰店**：`亚马逊官方旗舰店`、`亚马逊美国海外官方旗舰店`。
   - 其余第三方 POP / 买手 / 代购 / 拼购店一律排除。
3. **淘宝联盟（阿里妈妈）选品规则**：
   - 优先选择 **天猫国际自营 / `iHerb海外旗舰店` / 品牌海外官方旗舰店 / 天猫国际直营 / 阿里健康大药房**。
   - 普通个人/代购店（尤其佣金 < 1% 或标题未标清粒数/克数的）默认不选用，宁可保留 iHerb 官方直链并如实向管理员说明。
   - 推广位统一复用既有推广位 **`赛文的食堂DIY推荐商品`**，不要随意新建推广位。
4. **规格 100% 精准一致铁律**：
   - 必须逐项核对：**品牌 + 有效成分与化学形态 + 剂型（粉剂/胶囊/片剂/滴剂）+ 单粒/单勺含量 + 整瓶粒数/克数**。
   - 高频易错点警惕：同品牌不同浓度（如亚铁 18mg vs 36mg、鱼油普通版 180EPA+120DHA vs Ultra 500EPA+250DHA）、纯单方 vs 复配款（如纯胆碱 300mg vs 胆碱+肌醇 500mg）、不同剂型/瓶装规格（如海带 325mcg 胶囊 vs 150mcg 片剂、D3 180粒 vs 360粒、鱼肝油 250粒 vs 1000mg 90粒）。
   - 多家白名单店铺均有完全同规格商品时，优先选**佣金率更高且到手价更合理**的店铺（例如 iHerb 旗舰店 9%～10% 通常优于部分自营店 1%～4%）。

---

## 2. 京东永久推广链接零成本两步法（严禁再接京品库等第三方）

- **已验证基础设施**：
  - 京东联盟账号（联盟 ID `13792229`）已审核通过免费网站媒体 **`个人营养健康日志分享`**（`siteId=4112371726`，域名 `https://sevenkitchen.cloud`，根验证文件为 `admin-web/public/jd_root.txt` — 注意京东爬虫请求的是 `/jd_root.txt` 而非 `/root.txt`）。
  - 生产后端直接调用官方免费接口 `jd.union.open.promotion.common.get`（日配额 30 万次），**不要传 `positionId=3107134766`**（其归属旧导购媒体，与网站 `siteId` 冲突）。
  - 账号当前为 `V0` 等级，商品搜索 API 配额为 0（升至 `V1` 后才支持全自动 API 搜品）；此前实测第三方平台「京品库」无法自助开 key 且接口域名不可用，**不再尝试**。
- **两步永久转链流程**（京东 API 拒绝直接传原始 `item.jd.com/<sku>.html`，报 `2001707`）：
  1. 在京东联盟 Web 端「**万能转链**」（`https://union.jd.com/proManager/custompromotion`）将本批所有命中的 `item.jd.com/<sku>.html` **一次性批量粘贴转链**，获取一一对应的 `https://u.jd.com/...` 短链；
  2. 调用生产官方接口 `POST /api/v1/admin/affiliate/jd/convert`（`{ "materialUrl": "https://u.jd.com/..." }`），换取永久有效 `clickUrl`（`https://union-click.jd.com/jdc?...`）并写入 `properties.purchase_link`：
     - 京东结构：`{ platform: "JD", url: clickUrl, sourceUrl, jdClickUrl: clickUrl, convertedAt, healthStatus: "OK", healthMessage: null, lastCheckedAt }`
     - 淘宝结构：`{ platform: "TAOBAO", url: "<完整淘口令文案>", updatedAt: "<ISO时间>" }`
     - iHerb 结构：`{ platform: "IHERB", url: "https://cn.iherb.com/pr/..." }`（生产接口对公返回时自动按 `IHERB_AFFILIATE_QUERY` 追加返佣参数）。

---

## 3. 浏览器温和防风控检索纪律

1. **控制批次与节奏**：京东联盟连续搜索约 8 次易触发安全验证/403 限流。每小批严格控制在 **≤ 7～8 次搜索**，每次搜索间隔 **8～10 秒**，每款仅搜 1 次精准关键词，不连续追搜；跨批操作前先停顿 ≥ 12 秒，且统一在批末一次性跑「万能转链」（转链本身不触发搜索风控）。阿里妈妈每次搜索间隔 **6～8 秒**。
2. **遇验证/登录立即停手**：一旦出现登录页、滑块、点选、语音验证或 403 频繁提示，**立刻停止并原样汇报已完成进度与已命中 SKU**，绝不触碰或尝试绕过验证，待用户在可见浏览器中手动完成后再恢复。

---

## 4. 官方巡检与入库闭环接口速查

> 生产 API 基地址：`https://api.sevenkitchen.cloud/api/v1`（认证沿用 `ingredient-lifecycle` 规则）。

| 接口 | 用途 |
| :--- | :--- |
| `GET /admin/affiliate/status` | 查看全部 DIY 补剂当前平台分布、永久链接标记与最新健康状态 |
| `POST /admin/affiliate/jd/convert` | 将 `u.jd.com` / `union-click.jd.com` 转为永久 `clickUrl`（并实时校验在架推广状态） |
| `POST /admin/affiliate/jd/check-health` | 手动触发全量京东 DIY 链接即时巡检（系统每天 `09:30 Asia/Shanghai` 亦自动巡检） |

**入库与收尾固定动作**：
1. 更新 `properties.purchase_link` 时必须先读取 `GET /admin/ingredients/:id/full-profile`，**完整保留原 `properties` 下的其他字段**。
2. 严格按 `ingredient-lifecycle` 执行两步送审（`DRAFT` → `POST /preview` 核实 `blockers` 为空并如实列出 `warnings` 与 `recipeImpactCount` → `POST /submit`），提供 `https://sevenkitchen.cloud/ingredients/proposals?batchKey=...` 供管理员人工通过。
3. 管理员审批通过后，调用 `POST /admin/affiliate/jd/check-health` 与 `GET /admin/affiliate/status` 复验全量状态正常。
