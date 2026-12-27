# 00 · 公共底座：平板操控避坑、官方接口速查与微信采购助手

所有子手册（`01`～`05`）共用本底座；如遇平板、接口或推送变更，只改这一份文件即可全局生效。

---

## 1. 本机配置、Python 环境与记忆文件（仓库外）

路径：`~/.sevenkitchen-auto-buy/`（权限 `0700`）：
- `venv/bin/python`：**唯一含 `uiautomator2` 的 Python 环境**（系统 `python3` 没有 `uiautomator2`，操控平板必须调用 `/Users/zhaochen/.sevenkitchen-auto-buy/venv/bin/python`）。
- `config.json`（权限 `0600`）：保存 `sevenkitchen`（后台地址与管理端账号）、`wecom`（采购助手配置）、`tablet`（设备号、锁屏码、切回应用）。**只读使用，严禁写入仓库或打印到终端/对话。**
- `memory.json`：AI 自行沉淀每次实测的免运门槛、早间补货规律、优质单品、常复购店铺与踩坑观察（作为参考而非死规则）。
- `procurement-tracker.py` & `procurement-tracker.json`（权限 `0600`）：**采购全流程跟进台账**。所有未结案的商超日采（`DAILY_FRESH`）、线上补货（`REPLENISHMENT`）、在途/待取/待拆箱包裹（`PARCEL`）及老板临时待办（`ADHOC`）均通过 `python3 ~/.sevenkitchen-auto-buy/procurement-tracker.py`（`list --open` / `upsert` / `close` / `ignore`）统一原子读写，驱动 `08:15～17:45` 每 30 分钟自动跟进闭环（`18:00～次日 08:00` 静默免打扰）。
- `pad_ctl.py`：平板基础控制脚本（与发货助手共用；内置锁屏检测与 `ensure_unlocked()` / `pad_ctl.py unlock` 单次安全自动解锁、拟人化随机停顿、自然划屏、登录/验证页熔断与阿里系 15 分钟操作频控保护；`conn()` 默认自动亮屏并解锁，所有平板点击/划屏/输入统一优先调用其 `safe_tap` / `safe_swipe` / `safe_back` / `safe_text`）；`patrol_logs/`：每日巡检与双周安全库存复盘留档目录。

### 设备与常用 App 包名

- 平板：USB 直连 `vivo Pad5 Pro`（设备号统一从 `~/.sevenkitchen-auto-buy/config.json` 的 `tablet.serial` 或 `pad_ctl.py` 读取，不硬编码进仓库）。
- 商超当日达：山姆 `cn.samsclub.app`｜盒马 `com.wudaokou.hippo`｜沃尔玛 `cn.walmart.app`｜永辉 `cn.yonghui.hyd`
- 线上备货与补剂：淘宝 `com.taobao.taobao`｜拼多多 `com.xunmeng.pinduoduo`｜iHerb `com.iherb.cn`
- 收尾切回：米家 `com.xiaomi.smarthome`

---

## 2. 平板与购物 App 实战避坑

1. **OriginOS 文字输入铁律（防 ATX 安装弹窗）**：
   - **严禁**使用 `d.xpath(...).set_text(...)`、`d.send_keys()`、`d.clear_text()`——均会在 OriginOS 上触发不需要的 ATX APK 安装弹窗；
   - 统一使用原生 `d(resourceId=...).set_text(...)` 或 `d(className="android.widget.EditText").set_text(...)`；必要时改用 `d.set_clipboard("...")` + `adb shell input keyevent 279` 粘贴。
2. **防顶部通知横幅劫持**：操作顶部搜索栏前校验当前前台包名（曾遇抖音开播横幅劫持点击跳出购物 App）。
3. **登录态失效分级处理与立即熔断**：
   - **拼多多等购物 App 被其他设备顶下线**（页面直接给出「登录」按钮）：用户已明确授权，可直接点击「登录」恢复登录态；
   - **需要扫码/密码/短信验证码/刷脸的登录或验证页**（如淘宝/盒马 `UserLoginActivity`、`VerifyActivity`、`Captcha`）：**立即熔断停手**（`pad_ctl.py` 会抛出 `LoginRequiredError`），绝不反复点击重试顶撞风控，也严禁绕过或猜测凭据；暂停该平台查询并如实告知用户本人处理。
4. **阿里系（淘宝/盒马）防风控与拟人化节奏硬纪律**：
   - **全程慢节奏、拟人化操作**：统一调用 `pad_ctl.py` 的 `safe_tap` / `safe_swipe` / `safe_back` / `safe_text`（默认 2.2～4.2 秒随机停顿、±6px 自然点击偏移、≥0.55 秒自然划屏），**严禁短时间高频机械连点或 `0.25s` 瞬滑连刷详情图**；
   - **严禁外部指令强拉淘宝页面**：禁止用 `am start -a android.intent.action.VIEW -d taobao://...` 等外部跳转强拉淘宝搜索或商品页（会被系统拦截并增加风控异常），全程只从 App 正常界面点击进入（仅 iHerb 保留商品页深度链接直达）；
   - **列表页先初筛、单次少进详情页**：在搜索结果列表页先凭主图、价格、销量和无盐/无添加标识肉眼筛掉明显不合适项，**单次只点进最靠谱的 2～3 个详情页**核实细节（`pad_ctl.py` 已内置 15 分钟内进入超过 4 个详情页自动告警降速）。
5. **盒马实操要点**：
   - 搜索框固定用 `com.wudaokou.hippo:id/input_bar_edittext`，避免通用 `EditText` 误撞购物车数量弹窗；
   - 购物车调整数量（>1）：点击数量框后用内置弹窗 `et_input` + `tv_confirm` 一次设定，避免连点加号误触进详情页；
   - 取消勾选原购物车商品：优先双击底部「全选」再逐个勾选本次采购商品，绝不删除原商品；
   - 订单入口：「我的」页最右侧竖排标签 **「全部订单」**（横屏平板约 `x≈2000, y≈1560`）。
6. **淘宝实操要点**：
   - **严禁通过点击「加入购物车」来查看规格/SKU**（单规格商品会直接触发一键加购污染购物车！核对规格只能看页面「款式」栏、`共 X 款` 入口或参数/详情页）；
   - 规格弹窗常带「领券购买 / 确认」组合按钮，正式加购时务必精确匹配规格页确定按钮，确认进入购物车而非立刻下单页；
   - 选品与复购优先从**「我的淘宝 → 全部订单」或「收藏夹」**直达已验证的好店与款式，尽量减少反复搜索翻页。
7. **拼多多实操要点**：
   - 不放购物车，统一加入**收藏菜单**；
   - **收藏时必须点选具体的规格/款式（SKU）**，不能只收藏商品主页。
8. **iHerb 精准直达商品页**：
   - 不要在 App 里盲搜易混中英文名，直接用深度链接精准拉起商品页：
     `adb -s <设备号> shell am start -a android.intent.action.VIEW -d "<iHerb商品URL>" com.iherb.cn`
   - 用于核实中国区实时库存、到手价以及是否存在**顺丰跨境直邮（SF PCR）禁运拦截**。

---

## 3. 七号厨房官方生产接口速查

统一前缀：`https://api.sevenkitchen.cloud/api/v1`；鉴权：`POST /auth/admin-login` 取 `data.token`（Bearer Token）。

### 3.1 库存、安全库存、出库与盘点

| 用途 | 接口 | 要点 |
| :--- | :--- | :--- |
| 库存总览与安全库存 | `GET /admin/inventory`、`GET /staff/inventory/overview`、`GET /staff/inventory/home` | 查现存量、安全库存、在途量、库存状态 |
| 可补货原料状态 | `GET /staff/purchasing/stock-ingredients`（或 `/admin/purchasing/stock-ingredients`） | 查 `stockStatus`（`NEEDS_REPLENISHMENT` / `SUFFICIENT`） |
| 库存流水 | `GET /staff/inventory/ledger?ingredientId=<id>&limit=200` | 单次上限 200 条；复盘消耗时**必须按单原料逐个查询**避免全局截断 |
| 报损 / 领用 / 退货负向扣减 | `POST /staff/inventory/adjustments` | **仅支持负向扣减**（正数会自动取负），`category` 仅允许 `INTERNAL_USE` / `EXPIRED` / `DAMAGED` / `OTHER`；**正向盘盈必须走盘点 `stocktakes`** |
| 内部领用 / 耗材批量出库 | `GET /staff/inventory/quick-use-catalog`、`POST /staff/inventory/internal-use/batch` | 厨房日常领用与非订单包材出库 |
| 周期盘点 | `POST /staff/inventory/stocktakes` → `PATCH /staff/inventory/stocktakes/:id/lines` → `POST /staff/inventory/stocktakes/:id/submit` | 发起、录入实盘并提交 |
| 更新原料与安全库存 | `PUT /admin/ingredients/:id` | 改安全库存、价格、名称、三开关等 |
| 快捷切换追踪/用途开关 | `PATCH /staff/inventory/ingredients/:ingredientId/procurement-enabled`（及 `inventory-tracked`、`retail-enabled`） | 单项开关切换 |

### 3.2 商超当日达日采与报销

| 用途 | 接口 | 要点 |
| :--- | :--- | :--- |
| 预览当日采购需求 | `GET /admin/purchasing/preview?startDate=YYYY-MM-DD&endDate=YYYY-MM-DD` | 轻量预检当日是否有生产日采需求 |
| 日采清单管理 | `GET/POST /admin/purchasing/lists`、`GET/DELETE /admin/purchasing/lists/:id` | 订单变动时先删旧清单再重建 |
| 上传订单长图与识别 | `POST /staff/purchasing/upload-order-screenshot` → `POST /staff/purchasing/lists/:id/order-imports` | 自动开始 `PENDING` 清单、识别并扣减行级称重退差、拦截单位冲突 |
| 调整与确认导入草稿 | `PUT /staff/purchasing/order-imports/:id/lines/:lineId`、`PATCH /staff/purchasing/order-imports/:id`、`POST /staff/purchasing/order-imports/confirm` | 核对每行净额后生成正式采购记录 |
| 一键无需采购 & 自动入库 | `POST /admin/purchasing/lists/:id/items/batch-no-purchase` → `POST /admin/purchasing/lists/:id/complete` | 清理未采项并触发自动入库 |
| 报销凭证与提交 | `POST /staff/purchasing/upload-receipt-photo` → `POST /staff/purchasing/reimbursements` | 传入 `voucherAmount`、`weightRefundAmount`、`platformShippingFee`、`platformPackagingFee`；**严禁调用已停用的 `agent-review`** |
| 日采报销自动审批（已授权边界） | `POST /admin/purchasing/reimbursements/:id/review`（`decision: "APPROVE"`） | **仅限**本助手亲自核过商超订单原图与称重退差、净额与实付完全一致、无未说明差额、且单笔实报金额 **≤ ¥500** 的商超日采报销单；员工手工线下报销、存在未说明差额或单笔 **> ¥500** 的一律保留「待审核」由老板确认 |

### 3.3 多渠道补货在途、到货入库与退单

| 用途 | 接口 | 要点 |
| :--- | :--- | :--- |
| 查在途补货单 | `GET /staff/purchasing/replenishment?arrival=IN_TRANSIT&pageSize=50` | 拉全部在途包裹 |
| 新建在途补货单（一包裹一单） | `POST /staff/purchasing/replenishment/drafts` → `POST /staff/purchasing/replenishment/drafts/:id/manual-import` → `PATCH /staff/purchasing/order-imports/:id` → `POST /staff/purchasing/order-imports/:id/lines` → `POST /staff/purchasing/replenishment/:id/save` | **全面支持 `FOOD` / `SUPPLEMENT` / `PACKAGING`**；`FOOD` 须绑定有效采购商品，单层补剂/包材可直接按采购单位或基准/展示单位入行 |
| 修正实收（少发/破损） | `GET /staff/purchasing/replenishment/:id` → `PATCH /staff/purchasing/replenishment/:id` | 先查出明细 `itemId`，再传 `items: [{ itemId, quantity, unitPrice, unit? }]` 及运费/包装费/实付总额（不支持顶层备注字段）；修正后再入库 |
| 确认拆箱入库 | `POST /staff/purchasing/replenishment/:id/arrive` | 仅在用户拆箱确认后调用 |
| 撤销入库 / 作废在途单 | `POST /staff/purchasing/replenishment/:id/unarrive`、`POST /staff/purchasing/replenishment/:id/void` | 用于在途取消/拒收或刚入库整单退货 |

### 3.4 新原料建档、采购商品建品与等价组

| 用途 | 接口 / 后台入口 | 要点 |
| :--- | :--- | :--- |
| 已有原料新建采购商品 | `GET /staff/purchasing/ingredients/:ingredientId/procurement-skus`、`GET /staff/purchasing/procurement-sku-form-options?ingredientId=...`、`POST /staff/purchasing/ingredients/:ingredientId/procurement-skus` | 换品牌/规格/渠道时自动建品 |
| 三类标准原料新增/编辑提案（统一入口） | `POST /admin/ingredient-proposals/upload-image` + `POST /admin/ingredient-proposals`（人工审核入口：`https://sevenkitchen.cloud/ingredients/proposals`） | 旧 `/ingredients/supplement-drafts` AI 草稿与 `/admin/ingredient-creation/foods/*` 已于 2026-12-26 下线；详见 `.agents/skills/ingredient-lifecycle/SKILL.md` |
| 原料健康体检（全局收口） | `GET /admin/ingredients/health-audit?keyword=<原料名>` | 审核通过落库后自动回查，也可随时按关键词巡检安全库存、过敏原、合规目录名、包材自重与挂载等 |
| 补剂批量替换 | `GET/POST /admin/ingredients/:id/batch-replace/*` | 切换新主力补剂时先预览受影响食谱再执行 |

### 3.5 财务记账、固定费用与支出类别（仅 ADMIN）

| 用途 | 接口 | 要点 |
| :--- | :--- | :--- |
| 财务首页 / 月报汇总 | `GET /admin/finance/dashboard?month=YYYY-MM` | 核对收支总额、按类别支出分布与调整前后一致性 |
| 收支明细查询 | `GET /admin/finance/entries?month=YYYY-MM&direction=EXPENSE&pageSize=100` | 查手工条目、报销、固定费用与采购支出明细（含 `sourceId`） |
| 记一笔 / 改一笔 / 作废 | `POST /admin/finance/manual-entries`、`PATCH /admin/finance/manual-entries/:id`、`POST /admin/finance/manual-entries/:id/void` | 记一次性非原料支出（设备、厨具、水电、宽带、单次软件会员等）；账户取 `MERCHANT` / `PERSONAL_WECHAT` / `PERSONAL_ALIPAY` / `PERSONAL_BANK` / `CASH` |
| 支出类别字典与治理 | `GET /admin/finance/categories?includeInactive=true`、`POST /admin/finance/categories`、`PATCH /admin/finance/categories/:id`、`POST /admin/finance/categories/:id/merge`、`POST /admin/finance/categories/:id/deactivate` | 系统类别仅可改名；清理重叠类别优先用 `merge`（历史记录迁移且报销映射自动跟随目标类别） |
| 固定费用模板与账单 | `GET/POST /admin/finance/templates`、`PATCH /admin/finance/templates/:id`、`POST /admin/finance/templates/:id/deactivate`、`GET /admin/finance/bills?month=YYYY-MM`、`POST /admin/finance/bills/:id/pay` | 周期性费用（房租、工资、年付软件/服务器等）按服务期月数均摊；改模板只影响后续新生成账单 |

---

## 4. 「七号厨房采购助手」微信双向通道

- **首选官方后端接口（已走生产服务器白名单出口）**：
  - 推送文本：`POST /admin/purchasing-assistant/send`（传 `content`，可选 `touser`）；
  - 本机心跳与拉取收件箱：`POST /admin/purchasing-assistant/worker/poll`（传 `workerId`、`hostName`）；
  - 处理完回执与释放互斥锁：`POST /admin/purchasing-assistant/worker/messages/:id/complete`（传 `workerId`、`status`、`replySummary`、`sendWecomReply: true`）；
  - 企业微信接收消息回调 URL：`https://api.sevenkitchen.cloud/api/v1/purchasing-assistant/wecom/callback`（后端使用 `WECOM_PURCHASING_*` 环境变量验签解密）。
- **兜底 SSH 中继**：若后端尚未配齐 `WECOM_PURCHASING_*` 环境变量，可回退经 `1.14.3.2`（`~/.ssh/claude_deploy`）标准输入管道调用企业微信 `gettoken` + `message/send`；严禁把密钥拼进命令行或回显输出。
- 汇报文案遵守非技术业务语言规范：讲清结论、金额、包裹/原料名和需要用户拍板或操作的动作，不堆接口名和代码字段。
