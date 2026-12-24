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
| `procurement-and-inventory` | 库存、采购与原料建档全闭环（按需加载 6 本子手册）：安全库存预警与动态复盘、出库与盘点、四商超当日达日采与报销、淘宝/拼多多/iHerb 多渠道备货记在途、新原料建档与补剂选品建档等价组、在途物流追踪、拆箱验收入库与退换货 |
| `sf-express-shipping` | 顺丰发货闭环：待发统计、发货助手确认、小程序下单与官方接口回填扣包材 |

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
- **原 `backend/skills/`（后端内置 DeepSeek 对话 Agent 运行时提示词）与食谱单点 AI 生成服务均已退场清理**（见 `docs/superpowers/specs/2026-12-20-web-agent-slimming-design.md` 与 `docs/superpowers/specs/2026-12-25-recipe-design-external-agent-refactor.md`）。食谱设计统一由本目录的 `recipe-design` 技能驱动外部 Agent 执行。
