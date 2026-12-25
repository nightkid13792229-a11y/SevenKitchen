# API 契约与接口索引

> 状态：2026-11-03 重整。
> 本文只保留**跨接口约定**和**模块索引**；逐接口的请求/响应、字段、示例以 **Swagger** 为准。
> 旧版详细接口清单已归档到 `docs/_archive/legacy/05_API_Specs.pre-2026-11-03.md`，只作历史参考。

---

## 1. 接口文档在哪里

### 本地

```bash
cd backend
npm run start:dev:miniapp     # 默认 http://127.0.0.1:3011
```

- Swagger UI：`http://127.0.0.1:3011/api/docs`
- OpenAPI JSON：`http://127.0.0.1:3011/api/docs-json`

### 生产

生产是否开放 Swagger，以部署配置为准；不要假设线上一定可访问。
需要离线查看时，可以从本地 Swagger 导出：

```bash
curl -s http://127.0.0.1:3011/api/docs-json > /tmp/sevenkitchen-openapi.json
```

> **接口的唯一真源是 controller + DTO + Swagger 注解，不是本文。**
> 本文只负责“全局约定 + 去哪个前缀找哪类接口”。

---

## 2. 全局约定

### 2.1 Base URL 与版本

- Base path：`/api/v1`
- 所有对外接口必须带版本号，禁止无版本路径。
- 新增破坏性变更时，优先加新路径/新字段；不要直接改旧字段含义。

### 2.2 认证与身份

- 客户端类型：`CUSTOMER`（顾客端）、`STAFF`（员工端）、`ADMIN`（后台）。
- Swagger 里配置了 `JWT` 和 `X-Customer-Id` 两种鉴权入口；
  具体某个 controller 用哪个 guard，以代码为准。
- 需要登录的接口必须携带身份上下文；不要在 query/body 里自报 `userId` 代替鉴权。

### 2.3 统一响应结构

所有接口返回：

```json
{
  "code": 0,
  "message": "Success",
  "data": {}
}
```

- `code = 0` 表示成功。
- 非 0 表示业务错误或系统错误；异常由 `AllExceptionsFilter` 统一包装。
- `data` 可以为 `null`。
- 分页、筛选、排序参数以具体接口的 DTO / Swagger 为准，不要凭旧文档猜。

### 2.4 查询 vs 命令

- **GET**：只读，不改变状态，不触发领域事件。
- **POST / PUT / PATCH / DELETE**：命令，改变状态；必须走 Domain Service / 状态机校验。
- 任何接口都不允许直接拼 SQL 改业务表；结构变更只走 Prisma migration。

---

## 3. 模块索引

> 这张表只解决“去哪个前缀找”，不替代 Swagger。新加 controller 时补一行即可。

| 域 | 主要前缀 | 说明 |
|---|---|---|
| 认证 / 用户 / 基础 | `/auth`、`/users`、`/addresses`、`/messages`、`/feedback`、`/media`、`/favorites` | 登录、用户、地址、消息、反馈、媒体、收藏 |
| 狗狗档案 / 健康 | `/dogs`、`/shared-health`、`/shared-photos`、`/allergen-vocabulary` | 档案、健康记录、疫苗、过敏、体重目标、时间线、分享 |
| 食谱 / 营养 | `/recipes`、`/recipe-designer`、`/custom-recipe`、`/custom-recipe-config`、`/nutrition-foods` | 食谱、食谱设计器基座（含 `GET /recipe-designer/catalog/ingredient-stats` 与 `POST /recipe-designer/orders/:orderId/designs/:designId/stage-and-deliver`）、定制食谱、营养库。食谱单点 AI 生成/生图/提示词配置接口已于 2026-12-25 下线，改由外部 Agent 技能 `recipe-design` 编排 |
| 营养治理 / 标准 | `/admin/nutrition-governance`、`/admin/nutrition-standards`、`/admin/nutrition-calculation` | 营养标准与计算；`/admin/nutrition-governance` 仅保留 `sources/*`（USDA/CFCT 营养源导入）与 `agent-settings*`（公共 AI 提供商配置），旧 AI 候选审核与旧补剂 OCR 草稿接口已于 2026-12-26 下线 |
| 订单 / 支付 / 售后 | `/orders`、`/payments/wechat`、`/aftersales`、`/admin/orders`、`/admin/order-center` | 下单、支付、售后、订单中心 |
| 生产 / 采购 / 库存 / 物流 | `/staff/kitchen`、`/staff/production`、`/staff/purchasing`、`/staff/inventory`、`/staff/shipping`、`/shipping`、`/admin/purchasing`、`/admin/procurement-skus`、`/admin/shipping-templates` | 厨房、生产、采购、库存、发货 |
| 补剂 | `/supplements`、`/supplement-orders`、`/supplement-aftersales`、`/admin/supplement-shop`、`/admin/supplement-equivalence` | 补剂商品、订单、售后、等价组 |
| 原料 / 知识库 | `/knowledge-source`、`/admin/ingredient-proposals`、`/admin/ingredient-tools/nutrition-sources`、`/admin/ingredients/health-audit`、`/admin/ingredients/:id/full-profile`、`/admin/allergens`、`/admin/ingredient-catalog/*`、`/admin/ingredient-suggestions`、`/admin/ingredients` | 知识来源、统一原料提案审核与无头传图、营养源检索/合并工具、全库健康巡检、完整档案、过敏原字典、合规目录、建议与批量替换（旧 `/admin/ingredient-creation` 与 `/admin/ingredient-supplement-agent` 已于 2026-12-26 下线） |
| 员工工作台 / 客服 | `/staff/workbench`、`/staff/customer-service`、`/customer-service`、`/admin/customer-service` | 员工工作台、客服会话 |
| 运营 / 分析 / 配置 | `/admin`、`/admin/global-config`、`/global-config`、`/admin/platform-config`、`/platform-config`、`/admin/options`、`/admin/search-governance`、`/admin/finance`、`/analytics/*`、`/admin/analytics/*` | 后台配置、搜索治理、财务（仅管理员，入口在小程序）、分析 |
| 其他 | `/labels`、`/recommended-products`、`/admin/ai-covers`（上传/清理）、`/admin/tasting-pack`、`/tasting-packs`、`/admin/recipe-taxonomy`、`/admin/recipe-series` | 标签、推荐商品、封面手工上传与废弃预览清理（AI 生图已于 2026-12-25 下线）、试吃装、食谱分类/系列 |

### 3.1 财务接口（2026-11-19 重做，全部仅管理员）

财务只在小程序端使用（走 ADMIN 身份），**后台 admin-web 的财务页面与旧接口已下线**。
旧的 `overview / expense-analysis / contribution-analysis / alerts / expense-bills` 接口已删除，
不要按旧文档或旧前端代码调用。

| 方法 | 路径 | 说明 |
|---|---|---|
| GET | `/api/v1/admin/finance/dashboard` | 汇总（首页/月报：收入、支出、结余、分类汇总、线下待确认收款） |
| GET | `/api/v1/admin/finance/entries` | 收支明细；支持 `from` / `to` / `month` / `direction` / `category` / `payerType` / `page` / `pageSize` |
| POST | `/api/v1/admin/finance/manual-entries` | 记一笔（手工收入/支出） |
| PATCH | `/api/v1/admin/finance/manual-entries/:id` | 修改手工条目 |
| POST | `/api/v1/admin/finance/manual-entries/:id/void` | 作废手工条目 |
| GET | `/api/v1/admin/finance/templates` | 固定费用模板列表 |
| POST | `/api/v1/admin/finance/templates` | 新建固定费用模板 |
| PATCH | `/api/v1/admin/finance/templates/:id` | 修改模板 |
| POST | `/api/v1/admin/finance/templates/:id/deactivate` | 停用模板（只影响以后） |
| POST | `/api/v1/admin/finance/templates/:id/activate` | 重新启用模板（只影响以后） |
| GET | `/api/v1/admin/finance/bills?month=YYYY-MM` | 指定月份的固定费用账单（含已付/待付） |
| POST | `/api/v1/admin/finance/bills/:id/pay` | 标记已付（可改本次实付金额与付款方） |
| POST | `/api/v1/admin/finance/bills/generate` | 补生成指定月份账单（幂等） |
| POST | `/api/v1/admin/orders/:orderId/offline-refund` | 订单登记线下退款（计入收入减项） |
| GET | `/api/v1/admin/orders/:orderId/offline-refunds` | 该订单已登记的线下退款列表 |

- **全部标注「仅管理员」**：`STAFF` 调用一律 403；小程序里搭档账号看不到财务入口。
- 汇总与明细共用同一批取数逻辑，保证「收入 − 支出 = 结余」并能逐条对上明细。
- 起账日 `2026-11-01`，早于该日的区间会被裁剪或拒绝；金额单位一律为两位小数 `number`。
- 字段、请求体与响应示例以 Swagger（`admin-finance` 标签）为准。

---

## 4. 新增 / 修改接口的流程

1. **DTO 先写清楚**：用 `@ApiProperty` / `@ApiPropertyOptional` 标注字段、类型、是否必填、示例。
2. **Controller 补 Swagger 注解**：`@ApiTags`、`@ApiOperation`、`@ApiResponse`；废弃接口标 `deprecated: true`。
3. **鉴权与角色**：明确是 CUSTOMER / STAFF / ADMIN 哪一端，加对应 guard。
4. **状态变更走 Domain Service**：不要在 controller 里直接操作 Prisma 改多张表。
5. **跑测试**：至少跑该模块的测试；后端全量 `npm test`。
6. **不要手改“接口清单”**：Swagger 会自动生成；本文只在新增**新前缀/新域**时补索引。

---

## 5. 已知的历史包袱

- 旧版 `05_API_Specs` 里的逐接口字段说明大量基于 2025-12 的设计，已经和当前 controller/DTO 不一致；已归档，不要作为实现依据。
- 采购、知识库、补剂、疫苗、过敏等板块是后来加的，旧文档没有系统收录；现在统一以 Swagger 为准。
- 个别 controller 前缀有多个（例如 custom-recipe 同时挂顾客端和后台），以 `@Controller` 实际值为准。

---

## 6. 相关文档

- [核心架构](07_Core_Architecture.md)：模块分层、跨模块边界。
- [领域模型与算法](04_Domain_Model_and_Algorithms.md)：状态机、不变量、算法。
- [数据库命名规范](DATABASE_NAMING_CONVENTIONS.md)：字段真源与验证方法。
- [项目规则](../AGENTS.md)：角色、模块边界、部署授权。
