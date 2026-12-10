# 体重管理与饮食协同（含健康阶段二体重收口）分阶段实施方案

> 依据定稿规范：
> 1. `weight-synergy-full-audit.md` 第八节「老板拍板定稿规范」第 1–9 条（冲突处以此为准）
> 2. `weight-synergy-mockup.html` 高保真交互与零 Emoji / 手绘线性图标规范
> 3. `health-phase2-design.md` 体重记录基础优化与疫苗轻量收口
> 4. `docs/DATABASE_NAMING_CONVENTIONS.md` & `backend/prisma/schema.prisma`

---

## 阶段总览

- **Phase 1：全站热量对齐、计划发动机升级与体重记录编辑重算（后端为核心）**
  - Prisma Schema 与数据库迁移（`weight_goal_plan` / `diy_sheet` / 提醒日志）
  - 领域层：`weight-goal-plan.ts` 支持 BCS 4-5 定向、任意档位 + ±5% 微调、精准方向文案、增重达标回落维持量、减重维持防反弹
  - 服务层：`WeightGoalPlanService`（主开关 `isApplied`、待确认称重决策、自由调热量、提醒配置与微信配额）+ `WeightRecordService`（编辑体重记录、删改重算计划、同步档案）
  - 饮食对齐：`DogsController.calcForRecipe`、`DogService.calcForRecipe`、`CustomRecipeDeliveryService.computeFeeding`、`DIYSheetStorageService`、`OrderService` 全链路接入生效中的体重计划热量与对比元数据
- **Phase 2：体重 Tab 重构、统一「控重喂食规划」与健康阶段二收口（小程序前端为主）**
  - 统一手绘线性 SVG 图标组件（零 Emoji）
  - 体重记录底座：`WeightManagementSection.vue` + `dog-profile-health/index.vue`（独立可取消新增/编辑弹窗、kg/斤并排与切换、语义涨跌色、>5 条折叠、趋势摘要、理想体型 4-5 双选卡、`记一条体重`、底部置灰删除）
  - 计划主卡：总开关（`待执行` ↔ `已覆盖档案` / `暂停`）、热量说明弹层、档位 + `±5%` 微调弹层、称重后【采用建议值 / 自选档位 / 保持原值】确认卡、底部称重提醒设置入口
  - 统一「控重喂食规划」`pages/calculate-portion/index.vue`：双入口复用（首页算饭量 / 体重页控重喂食规划）、深松绿能量总览卡 + 三色能量构成条、混合喂养 / 自有狗粮 / 赛文鲜食三模式、零食扣减与 >10% 提醒、自带狗粮营养成分表反算
  - 档案总览卡 `dog-profile-overview` 计划标识同步 + 疫苗 `RecordList.vue` `＋ 补记以前打过的针` 柔和紫胶囊按钮收口
- **Phase 3：下游默认带入 + 轻量提示条 + 一键撤回、定时提醒与健康记录联动**
  - DIY 配方详情与制作单 (`recipe-diy/index.vue`, `diy-sheet/index.vue`)：新建与打开历史制作单默认按当前生效计划热量折算，顶部轻量深绿提示条 +【撤回 / 撤回旧单】+【恢复计划】
  - 成品鲜食下单 (`recipe-order/index.vue`) 与 专属定制交付 (`custom-recipe/delivery.vue`)：默认使用计划热量、轻量提示条 +【撤回 / 撤回上次】+【恢复计划】、定制交付快照标记
  - 定时称重提醒引擎（进行中 7 天 / 维持期 15 天 / 第 7 周停更预警；按顾客设置小时整点触达站内消息 + 微信订阅消息；手机系统日历循环日程联动）
  - `HealthTimelineService`：将体重计划创建、调整、达标转维持、恢复等关键事件写入「健康记录」时间线
  - 回归验证、构建检查、审查并提交

---

## Phase 1 · 后端与数据模型详细清单

### Task 1.1 · Prisma Schema 与 Migration
- 检查 `backend/prisma/schema.prisma`：
  - `WeightGoalAdjustmentReason` 新增 `MANUAL_FINETUNE`、`MAINTENANCE_REBOUND`、`RESUMED`。
  - `WeightGoalPlan` 新增字段（严格 `@map` 下划线命名）：
    - `isApplied Boolean @default(false) @map("is_applied")`（注：既有线上激活/维持计划在迁移 SQL 中置为 `true`，新开计划按开关控制或显式传参，避免破坏存量生效计划）
    - `intensityKey String @default("STANDARD") @db.VarChar(24) @map("intensity_key")`
    - `pendingAdjustment Json? @map("pending_adjustment")`
    - `remindEnabled Boolean @default(false) @map("remind_enabled")`
    - `remindHour Int @default(9) @map("remind_hour")`
    - `remindWechatQuota Int @default(0) @map("remind_wechat_quota")`
    - `lastReminderSentAt DateTime? @map("last_reminder_sent_at")`
    - `prePauseWarnedAt DateTime? @map("pre_pause_warned_at")`
  - `WeightGoalReminderLog`（去重触达日志）：`id`, `customerId`, `dogId`, `planId`, `triggerType` (`ACTIVE_7D` | `MAINTENANCE_15D` | `PRE_PAUSE_7W`), `triggerKey` (`YYYY-MM-DD`), `inAppSent`, `wechatSent`, `wechatError`, `sentAt`, `@@unique([planId, triggerType, triggerKey])`, `@@map("weight_goal_reminder_log")`。
  - `DIYSheet` 新增 `planMeta Json? @map("plan_meta")` 存储生成该单时的热量口径（`energySource`, `planKcal`, `appliedDailyIntakeG`, `baselineDailyIntakeG`），便于打开旧制作单时识别变化并默认按计划重算、支持一键撤回旧单。
- 生成并校验 migration：`backend/prisma/migrations/20261210235500_weight_synergy_and_reminders/migration.sql`，随后执行 `npx prisma generate` 与 `npx prisma validate`。

### Task 1.2 · 领域层规则升级 (`backend/src/domain/dog/weight-goal-plan.ts`)
- `resolveSuggestedPlan` 已接受 `forcedDirection`：确保 `LOSS` / `GAIN` 均可对 BCS 4–5 给出合理初始目标与 `[floorKcal, ceilingKcal]`。
- 新增/调整纯函数：
  - `resolveCustomFinetuneKcal({ currentKcal, stepDirection, floorKcal, ceilingKcal })`：按 `±5%` 四舍五入并安全钳位到 `[floorKcal, ceilingKcal]`。
  - `resolveDirectKcal({ targetKcal, floorKcal, ceilingKcal })`：直接设定档位或自定义热量，安全钳位。
  - `evaluateWeighInOutcome(...)`：替代静态静默覆写逻辑，依据 `direction` + `status`（`ACTIVE` / `MAINTENANCE`）+ `rate` + 维持期目标体重：
    - 达标 (`isGoalReached`) → `GAIN` 回落至目标体重新维持热量 `targetWeightMaintenanceKcal`（不再 `+10%`！）；`LOSS` 上浮 `+10%` 并钳位。
    - `MAINTENANCE` 下若 `LOSS` 仍在掉重 (`rate < -0.1`) → 建议 `+10%`（`MAINTENANCE_UNDERSHOOT`）；若体重明显回升（`rate > 0.35` 且回升超标）→ 建议 `-10%`（`MAINTENANCE_REBOUND`）。
    - `ACTIVE` 下按进度速率精准生成原因与方向文案：
      - `LOSS`: 慢于 `0.5%/周` → `体重下降偏慢`（降 10%）；快于 `2%/周` → `体重下降偏快`（升 10%）；在区间 → `体重下降节奏理想`。
      - `GAIN`: 慢于 `0.5%/周` → `体重上升偏慢`（升 10%）；快于 `2%/周` → `体重上升偏快`（降 10%）；在区间 → `体重上升节奏理想`。
      - 触及上下限 → 明确标注已触安全底线/上限。
- 更新并通过 `backend/tests/domain/dog/weight-goal-plan.spec.ts`（TDD 先写失败用例，再改领域代码）。

### Task 1.3 · 计划服务与体重记录服务升级
- `WeightGoalPlanService`：
  - `createPlan` 支持 DTO 传入 `direction`（BCS 4–5 可显式建立 `LOSS` / `GAIN` 计划）和 `isApplied`（默认 `false` 待执行，亦可传入开启）；取消“仅 BCS<=3 或 >=6 才允许建计划”拦截。
  - `applyActivePlanOverride`：仅当 `status IN (ACTIVE, MAINTENANCE)` 且 `isApplied === true` 时覆盖全站热量。
  - 新增 `setApplied(customerId, dogId, applied: boolean)`：控制总开关（开启覆盖档案 / 暂停覆盖回归档案原热量，记录日志或状态变更）。
  - 修改 `updateIntensity`（解除“只能更温和”拦截，允许 `[floorKcal, ceilingKcal]` 内任意档位）+ 新增 `updateCustomKcal(customerId, dogId, dto)`（支持 `stepDeltaPct: 5 | -5` 或 `targetKcal`）。
  - 修改 `applyWeighIn`：不再直接覆写 `currentKcal`，而是评估生成 `pendingAdjustment`（含 `status: 'pending'`）写入计划并返回反馈；新增 `resolveWeighInDecision(customerId, dogId, dto)` 支持 `ACCEPT`（采用建议值，含达标转维持/维持调热量/加减 10% 并写调整记录）、`KEEP`（保持原值并标记已处理）、`MANUAL`（配合前端自选档位弹层保存后清除待确认）。
  - 新增 `recalibrateAfterWeightMutation(dogId)`：编辑或删除体重记录后重新计算最近两次有效体重与速率，若当前存在未确认建议则重算或清理过期建议。
  - 新增 `updateReminderSettings` / `recordWechatSubscribe`：保存 `remindEnabled`、`remindHour`（0–23）及微信订阅授权累加次数。
  - `WeightGoalPlanView` 补充 `isApplied`、`intensityKey`、`maintenanceKcal`、`pendingAdjustment`、`remindEnabled`、`remindHour`、`remindWechatQuota`、`weighInCycleDays`（进行中 `7` / 维持期 `15`）及最近体重记录摘要。
- `WeightRecordService` & `PrismaWeightRecordRepository` & `DogsController`：
  - 新增 `PUT /dogs/weight-records/:recordId`（支持改 `recordDate`、`weightKg`、`note`、`syncedToProfile`）。
  - `create` / `update` 若 `syncedToProfile === true`，在业务流/事务内同步 `dog.currentWeightKg` 与 `weightUpdatedAt`。
  - `create` / `update` / `remove` 均触发 `WeightGoalPlanService` 校准；`create` 与 `update` 返回体重记录与可选 `planFeedback`。

### Task 1.4 · 全站食谱与定制交付热量口径对齐
- `DogsController.calcForRecipe` & `DogService.calcForRecipe`：接入 `WeightGoalPlanService.applyActivePlanOverride`，返回 `baselineFinalFoodKcal`、`baselineDailyIntakeG`、`energySource` (`PLAN` | `ALGORITHM`)、`planKcal`、`planDirection`、`planStatus`。
- `DogsController.getDogEnergyCalculation` & `DogService.calcPreview`：同步返回 `baselineFinalFoodKcal`、`planDirection`、`planStatus`，供档案总览、控重喂食规划、DIY、下单使用。
- `CustomRecipeDeliveryService`：
  - 在构造函数**末尾**以 `@Optional() private readonly weightGoalPlanService?: WeightGoalPlanService` 注入。
  - `computeFeeding` 读取完整 `Dog` 与 `DogBreed`（如资料不足则回退 `cachedTargetFoodKcal`），先算基础 `calculateDogEnergy`，再过 `weightGoalPlanService.applyActivePlanOverride`，并将 `{ energySource, planKcal, baselineDailyIntakeG, planDirection, planStatus }` 写入 `SnapshotFeeding` 返回给前台。
- `DIYSheetStorageService` & DTO：读写 `planMeta`，保存/更新制作单时记录当前计划快照。
- 测试与类型检查：运行受影响全部后端 Jest 单测 + `npx tsc --noEmit`（不跑 `npm run build`）。

---

## Phase 2 · 小程序体重管理、控重喂食规划与阶段二收口

### Task 2.1 · API 层、工具函数与无 Emoji 线性图标
- 新增 `miniapp/src/components/common/SynergyIcon.vue`（基于 `weight-synergy-mockup.html` 手绘线性 SVG 转安全 Data URI `<image>`，统一覆盖体态/仪表/火焰/闪电/日历/微调/提醒/零食/食谱等全部图标，零 Emoji）。
- 更新 `miniapp/src/api/weight-goal-plan.ts` 与 `miniapp/src/api/dogs.ts`：补齐 `updateWeightRecord`、`setPlanApplied`、`updatePlanKcal`、`resolveWeighInDecision`、`updatePlanReminder`、`subscribePlanReminder`、`calcForRecipe` 扩展字段与 `overrideMode` 支持。
- 更新 `miniapp/src/utils/weight-management.ts`：方向感知的涨跌语义色彩判断（减重期下降绿/上升橙、增重期上升绿/下降红、维持期微偏提醒）、区间极值摘要、默认同步判断（记录日期 >= 最新记录日期开，补录老数据关）、kg/斤换算展示。

### Task 2.2 · 体重 Tab 与档案健康页 (`WeightManagementSection.vue`, `dog-profile-health/index.vue`, `weight-goal-plan/index.vue`)
- 理想体况 (BCS 4–5) 展示直接开卡：提供 `减重计划` / `增重计划` 卡片与 `开启减重/增重计划` 按钮（含体重/BCS 缺失明确引导）。
- 计划主卡严格对标效果图与第 8.2–8.4/8.7 条：
  - 顶部状态胶囊（`已覆盖档案` / `待执行` / `维持期` / `已暂停`）
  - 体重进度条 + 双单位换算 + 原热量 `→` 计划热量 + 【热量说明】弹层
  - 【调整目标 / 档位与微调】弹层（含档位选择 + `±5%` 步进与 `[安全下限, 上限]` 实时可视化）
  - 主总开关按钮（【执行减重/增重热量计划】 / 【正在执行 · 暂停】）
  - 底部提醒横条（【每 7/15 天称重提醒】→ 提醒设置弹层：`00:00–23:00` 整点选择、微信订阅授权、手机日历循环写入）
  - 下方仅保留【控重喂食规划】入口卡片，**不放任何 DIY / 成品下单跳转入口**
- 称重待确认卡片：当存在 `pendingAdjustment` 时展示方向精准评估文案与【采用建议值】、【自选档位】、【保持原值】操作，确认后即时刷新全卡热量。
- 体重记录底座（阶段二合并）：
  - 底部主按钮重命名为 `记一条体重`
  - 独立浮层式新增/编辑体重卡片：支持 `取消`、小数 `kg/斤` 切换、智能 `同步到档案` 开关、保存按钮、编辑态底部置灰 `删除这条记录`
  - 列表项展示 `kg` 主值 + `斤` 副值 + 方向语义百分比胶囊；超过 5 条自动折叠，底部提供【展开全部 X 条记录】
  - 趋势折线图青绿 `#0e6f78` + `近 10 次 · min ~ max kg` 区间摘要；空态仅保留清晰极简引导。
- `dog-profile-overview` 热量区同步展示体重计划生效标记与维持量对比。
- `components/vaccine/RecordList.vue` 补录入口收口为柔和紫色胶囊按钮 `＋ 补记以前打过的针`。

### Task 2.3 · 统一「控重喂食规划」(`pages/calculate-portion/index.vue`)
- 首页「算饭量」与体重页「控重喂食规划」共用同一页面（传入 `dogId` 与可选入口标识，自动预选当前狗狗并加载计划）。
- 顶部深松绿能量总览卡：展示 `减重/增重/维持计划生效` 或 `档案原热量` 标签、每日目标总千卡及与原热量差值 + **三色比例条（鲜食 / 狗粮 / 零食）**。
- 三模式 Tab：`混合喂养`（双滑块/输入按热量比例分配鲜食与狗粮，支持仅选鲜食、双食搭配）、`自有狗粮`、`赛文鲜食`。
- 零食占比选择：`不喂` / `少量 5%` / `10% 上限` / `手填`（超 `10%` 给出温和超限提醒）。
- 自有狗粮支持直接填写千卡或展开“营养成分表估算”按蛋白/脂肪/粗纤维/水分反算每 100g 热量。
- 底部输出清晰的每日与每餐克数（及鲜食参考量），全程无任何硬推下单按钮。

---

## Phase 3 · 下游协同、定时提醒调度、健康记录联动与总验收

### Task 3.1 · DIY 制作单与历史旧单协同 (`recipe-diy/index.vue`, `diy-sheet/index.vue`)
- 无论新建制作单（从 `recipe-diy` 进入 `diy-sheet`）还是打开保存过的历史制作单 (`?sheetId=...`)：
  - 若当前狗狗存在已生效体重计划 (`energySource === 'PLAN'`)，页面默认自动切换至生效计划热量（同步重算食材克重、每餐/每日总克重与补剂份数）。
  - 顶部显示轻量细条提示栏：对比原热量/旧单热量与计划热量及克数变化，提供一键【撤回】（或历史旧单的【撤回旧单】）切回基准热量，撤回后保留【恢复计划】快捷恢复。
  - 若打开历史旧单并采用新热量确认保存，同步更新制作单克重与 `planMeta`。

### Task 3.2 · 成品下单与定制交付协同 (`recipe-order/index.vue`, `custom-recipe/delivery.vue`)
- `recipe-order/index.vue`（含正常选购与复购带入）：当检测到 `energySource === 'PLAN'` 时默认带入计划热量折算套餐推荐档位与每日/每餐克数，顶部轻量细条展示档案热量与计划热量差异及【撤回】/【撤回上次】与【恢复计划】操作。
- `custom-recipe/delivery.vue`：读取交付快照中的 `feeding` 计划状态标记，展示简洁的计划口径/维持量对照提示。

### Task 3.3 · 定时称重提醒与健康记录事件联动
- 新增 `WeightGoalReminderService` 与定时调度（按 `CronExpression.EVERY_HOUR` 检查 `Asia/Shanghai` 当前小时 === `plan.remindHour`）：
  - `ACTIVE` 计划满 `7` 天未称重提醒；`MAINTENANCE` 计划满 `15` 天未称重提醒；距离上次称重接近 `7` 周提醒即将自动暂停（配合已有 8 周停更保护）。
  - 通过 `WeightGoalReminderLog` 去重，分别触发站内 `CustomerMessageService` 消息与微信订阅消息（有配额则消费并处理拒收清零）。
- `HealthTimelineService`：查询并聚合指定狗狗的 `WeightGoalPlan` 建立 / `WeightGoalPlanAdjustment` 调整 / 达标转维持 / 恢复事件至「健康记录」时间线与数量统计。

### Task 3.4 · 全链路回归验证与构建交付
- 更新 `backend/tests/` 与 `miniapp/src/` 受影响用例并补充 Phase 1–3 核心测试：
  - 后端：`weight-goal-plan.spec.ts`、`weight-goal-plan.service.spec.ts`、`weight-record.service.spec.ts`、`dogs.controller` 热量覆盖、`custom-recipe-delivery.service.spec.ts`、`health-timeline.service.spec.ts`、`weight-goal-reminder.service.spec.ts` + `npx tsc --noEmit`
  - 小程序：`weight-goal-plan.regression.spec.ts`、`weight-management.spec.ts`、`vaccine-feature.spec.ts`、新增 `weight-synergy.regression.spec.ts` + `cd miniapp && npm test` + `cd miniapp && npm run build:mp-weixin`
- 按仓库规则审查全分支 diff 并在工位内分批或完整提交，汇总真实验证结果并用纯业务语言汇报老板。
