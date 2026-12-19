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
| `recipe-editor-content-fill` | SevenKitchen 后台食谱编辑页按草稿补齐内容 |
| `supplement-product-selection` | 补剂选品与自动建档闭环：分场景定形态（知识库）+ iHerb 实读比价排雷 + 自动抓图 + 后台建档、开关配置与等价组审核 |
| `sf-express-shipping` | 顺丰发货闭环：待发统计、发货助手确认、小程序下单与官方接口回填扣包材 |
| `daily-auto-procurement` | 每日自动采购与报销闭环：日采清单、四商超实时比价加购、称重退差核单、自动建品入库与提交报销 |

已移除：

- `adding-standard-ingredients`：新增标准原料的半自动流程，2026-11-03 确认不再使用后删除。
  如以后需要恢复，从 git 历史里找回该目录。

## 约束

- 不要再新增 `.claude/skills/` 或项目根目录 `skills/`；项目专属技能统一放在本目录。
- 技能目录只放 `SKILL.md`、`references/`、`assets/`、`scripts/` 等实际内容；
  不再放 Claude / Codex 专用的 `agents/openai.yaml` 之类元数据。
- 技能内的相对路径以仓库根为基准写清楚，避免移动目录后失效。
- **`backend/skills/` 是即将退场的后端内置 DeepSeek 对话 Agent 运行时提示词（见 `backend/skills/README.md` 与 `docs/superpowers/specs/2026-12-20-web-agent-slimming-design.md`），不属于外部 Agent 技能，严禁读取或将其规则套用于 Antigravity / Codex / OpenCode / DSH 任务。**
