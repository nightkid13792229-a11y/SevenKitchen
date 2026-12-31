# 项目技能（跨 Agent 统一目录）

本项目专属技能统一放在 `.agents/skills/<name>/SKILL.md`，每个技能一个目录。

以下工具均会自动发现 `<project>/.agents/skills/`：

- **Antigravity**（Gemini / Claude）
- **OpenCode**
- **DSH**

## 当前技能

| 技能 | 用途 |
|---|---|
| `production-ssh` | 生产服务器 SSH 操作规范 |
| `sevenkitchen-refactor` | SevenKitchen 模块重构纪律 |
| `recipe-design` | 外部 Agent 食谱设计全闭环（总纲 + 5 本按需子手册 + 2 个无依赖 Python 脚本）：通用/橱窗食谱规划到上架（磨合期 5 停点）、定制订单食谱健康分析到交付（磨合期 4 停点）、已上架/已交付食谱调整下架重发、营养知识库离线检索与封面图上传 |
| `ingredient-lifecycle` | 外部 Agent 原料生命周期通用技能（`FOOD` / `SUPPLEMENT` / `PACKAGING`）：安全红线、三类原料与全链路关联速查、官方基座工具箱（健康巡检 / 完整档案 / 过敏原 / 合规目录 / 营养源检索与合并 / 无头传图 / 统一提案提交）与审核摘要格式 |
| `procurement-and-inventory` | 库存、采购与补剂选品全闭环（按需加载 6 本子手册）：安全库存预警与动态复盘、出库与盘点、四商超当日达日采与报销、淘宝/拼多多/iHerb 多渠道备货记在途、补剂选品排雷比价、给已有原料新建采购 SKU、在途物流追踪、拆箱验收入库与退换货（新建/编辑标准原料提案交由 `ingredient-lifecycle`） |
| `sf-express-shipping` | 顺丰发货闭环：待发统计、发货助手确认、小程序下单与官方接口回填扣包材 |
| `customer-funnel-diagnosis` | 小程序顾客全触点转化漏斗与卡点定期诊断：自动拉取线上 10 大核心漏斗、卡点/报错/传图异常、企微客服闭环、三通道通知送达与异常访客时间线，对照代码查病因、复盘上周改版并写入后台优化台账 |
| `diy-affiliate-links` | DIY 补剂联盟推广链接全生命周期：京东/淘宝/iHerb 优先级与白名单选品、京东官方免费 API 永久转链两步法、浏览器防风控节奏、巡检核验与通过原料审核工作台提交提案 |

已移除 / 已合并：

- `recipe-editor-content-fill`：2026-12-25 退场，由全新的 `recipe-design` 外部 Agent 技能包统一接管（通用食谱、定制食谱与全生命周期调整）。

- `daily-auto-procurement`、`supplement-product-selection`：2026-12-22 统一合并重构进 `procurement-and-inventory`（总纲 + 按需加载子手册 + 3 个营养检索算价脚本）。

- `adding-standard-ingredients`：新增标准原料的半自动流程，2026-11-03 确认不再使用后删除。
  如以后需要恢复，从 git 历史里找回该目录。

## 约束

- 不要再新增 `.claude/skills/` 或项目根目录 `skills/`；项目专属技能统一放在本目录。
- 技能目录只放 `SKILL.md`、`references/`、`assets/`、`scripts/` 等实际内容；
  不再放 Claude / Codex 专用的 `agents/openai.yaml` 之类元数据。
- 技能内的相对路径以仓库根为基准写清楚，避免移动目录后失效。
- **原 `backend/skills/`（后端内置 DeepSeek 对话 Agent 运行时提示词）、食谱单点 AI 生成服务以及 Web 端旧原料 AI 页面与服务均已退场清理**（见 `docs/superpowers/specs/2026-12-20-web-agent-slimming-design.md`、`docs/superpowers/specs/2026-12-25-recipe-design-external-agent-refactor.md` 与 `docs/superpowers/specs/2026-12-25-unified-ingredient-workbench-design.md`）。食谱设计由 `recipe-design` 技能驱动，标准原料新增/编辑/巡检与提案提交由 `ingredient-lifecycle` 技能驱动，统一在 Web「原料审核工作台」人工审核落库。
