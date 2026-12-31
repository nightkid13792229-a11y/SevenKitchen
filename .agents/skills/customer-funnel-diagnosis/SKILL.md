---
name: customer-funnel-diagnosis
description: >-
  SevenKitchen 小程序顾客全触点转化漏斗与卡点定期诊断技能：自动拉取线上正式版十大核心漏斗、
  卡点/报错/传图异常排行、企微客服闭环、三通道通知送达与召回数据以及异常访客操作时间线，
  对照前后端代码定位病因，复盘上周已上线改动效果，并向管理后台写入《周度体检报告与优化复盘台账》。
  Triggers on: 小程序转化分析、周度体验体检、查看小程序卡点、诊断顾客流失、生成转化周报、
  customer funnel diagnosis, weekly miniapp analytics audit.
---

# 七号厨房 · 小程序顾客全触点转化与卡点诊断技能

本技能用于每周一自动巡检或老板随时口头召唤，输出**白话版《小程序转化与卡点体检报告》**并沉淀至管理后台复盘台账。

---

## 1. 安全红线与三条铁律

1. **只开药方，绝不擅自改代码**：本技能只做数据拉取、时间线抽检、代码病因对照和提交优化建议报告；严禁在巡检过程中自行修改业务代码、提交代码或部署上线。所有优化必须等老板拍板确认后再另开任务工位实施。
2. **小样本保护铁律**：单周进入人数 `< 20`（`lowSample: true`）的漏斗，**严禁建议大改页面或商业策略**，只标明「样本较少·建议先观察」；但**确定性的程序报错、传图失败、登录闪断、微信组件报错**哪怕只影响 1 位顾客，也必须列入高优先级汇报。
3. **证据锚定 + Top 3~5 限量**：每份报告最多精选 **3~5 条**最高投入产出比建议（优先级：`P0 硬故障/付钱掉单 > P1 结算与绑手机临门卡点/高频客服疑问 > P2 表单或通知优化`）。每条建议必须同时附齐三项铁证：**① 漏斗与环比数字、② 至少 1~2 条真实异常访客时间线个案、③ 对应小程序或后端页面/规则定位**；严禁写“优化界面、提升体验”等空话。
4. **跨周防重复与隐私底线**：
   - 先读后台台账中状态为 `DISMISSED`（刻意不改）的 `dedupeKey`，绝不重复提老板已否决的事项；
   - 严禁在报告正文或对话中泄露顾客手机号、详细地址、聊天原文或任何账号密码/Token；
   - 给老板的管理后台链接一律使用 **`https://sevenkitchen.cloud/analytics/dog-profile`**（严禁裸 IP）。

---

## 2. 认证与官方接口清单

> 生产 API 基地址：**`https://api.sevenkitchen.cloud/api/v1`**。从 `~/.sevenkitchen-auto-buy/config.json`（权限 `0600`）读取 `sevenkitchen` 账号，调 `POST /auth/admin-login` 获取 `data.token` 作为 Bearer Token。

| 步序 | 方法与路径 | 用途 |
| :--- | :--- | :--- |
| 1 | `GET /admin/analytics/customer/overview?from=<本周起>&to=<本周止>&envVersion=release` | 拉取本周 10 大漏斗（即时+7日归因）、Top 卡点/报错/搜菜 0 结果、企微客服闭环（含高频 FAQ 主题）与三通道通知送达 |
| 2 | `GET /admin/analytics/customer/overview?from=<上周起>&to=<上周止>&envVersion=release` | 拉取上一周基准数据，做周环比对比 |
| 3 | `GET /admin/analytics/customer/optimization-items` | 读取过往优化台账（重点看 `SHIPPED` 待复盘项与 `DISMISSED` 禁重复项） |
| 4 | `GET /admin/analytics/customer/sessions?from=<本周起>&to=<本周止>&envVersion=release&limit=30` | 抽检异常访客会话列表（报错 / 受阻 / 找客服） |
| 5 | `GET /admin/analytics/customer/sessions/:sessionId/timeline` | 还原关键异常访客完整操作时间线与关联狗狗/订单 |
| 6 | `POST /admin/analytics/customer/reports` | 将最终周报及 Top 3~5 条结构化建议写入后台「诊断周报与优化复盘台账」 |
| 7 | `PATCH /admin/analytics/customer/optimization-items/:id` | 对上周 `SHIPPED` 项写回改后复盘结论 `verifiedOutcome`（`IMPROVED / UNCHANGED / REGRESSED / LOW_SAMPLE`） |

---

## 3. 标准诊断工作流

1. **计算时间窗（北京时间 UTC+8）**：本周 = 过去完整 7 天；上周 = 再往前 7 天。默认只查 `envVersion=release`（若正式版尚未发布新埋点、老板要求验体验版，才显式传 `envVersion=trial` 并注明）。
2. **先做「上周改版复盘」**：遍历 `optimization-items` 中状态为 `SHIPPED` 且尚未完成效果验收的条目，对照其 `shippedAt` 与 `baselineMetrics`，对比上线后同漏斗步骤的转化率变化，调用 `PATCH` 写回 `verifiedOutcome`，并在周报开头汇报“改完到底有没有真变好”。
3. **扫全盘找 Top 3~5 问题**：
   - 先看硬故障：`apiErrorCount`、`uploadErrorCount`、`authExpiredCount`、`wechat_pay_sync_delayed`、`wechat_confirm_receipt` 报错、链接失效；
   - 再看 10 大漏斗中样本充足（`!lowSample`）且周环比下滑或步进流失最高的环节；
   - 交叉比对**企微客服高频提问主题**与**高频点击客服页面**，识别页面文案盲区；
   - 检查**三通道通知送达**：订阅消息 `SKIPPED_UNSUBSCRIBED (43101)` 比例是否过高、站内信未读堆积是否严重。
4. **抽检时间线 + 查源码定位病因**：针对每个候选问题，调 `timeline` 看 2~3 位真实访客前后做了什么，再去仓库只读检查对应小程序页面或后端逻辑，给出精准可落地的改法。
5. **写回后台并汇报给老板**：调用 `POST /admin/analytics/customer/reports` 落库，随后用**纯业务语言（零技术术语、不贴代码）**输出简明周报：
   - ① 本周核心健康摘要与上周改版复盘；
   - ② 本周最值得改的 Top 3~5 项（现象 + 真实个案轨迹 + 建议改法，带序号方便老板直接说“改第 1、2 条”）；
   - ③ 样本较少暂观察的板块清单；
   - ④ 后台核查与拍板直达链接：`https://sevenkitchen.cloud/analytics/dog-profile`。
