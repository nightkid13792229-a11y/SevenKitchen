# 01 · 库存预警、动态安全库存、出库与盘点

配合底座 [00-tablet-api-and-wecom.md](00-tablet-api-and-wecom.md) 使用。

---

## 1. 日常库存预警巡检（红灯 / 黄灯 / 商城专属款）

每日 09:30 定时巡检或用户随时要求查库存时执行：

1. 调用 `GET /staff/purchasing/stock-ingredients`、`GET /admin/inventory` 与 `GET /staff/purchasing/replenishment?arrival=IN_TRANSIT&pageSize=50`。
2. 将全部开启库存跟踪（`inventoryTracked = true`）的原料分成三类核查：
   - **红灯缺口（需立即评估补货）**：`stockStatus === NEEDS_REPLENISHMENT`（现存 + 在途低于安全库存），列出原料名、现存、在途、安全线、建议渠道（先判能否商超当日达，再判线上渠道）；
   - **黄灯预警（提前关注）**：非红灯但可用量 `<= 1.25 × 安全库存`，提前提醒以免赶上节假日或跨境物流拉长；
   - **补剂商城专属款**（`supplementRetailEnabled = true` 但 `procurementEnabled = false`，如维生素 D3 胶囊、Solgar 维生素 E 100 IU）：因为不参与日常鲜食生产排产，容易被忽略，巡检时必须单独核对余量并在低于安全线或接近见底时提醒补货。
3. **商超当日达免备库复查**：对安全库存为 `0` 的当日达生鲜（`inventoryTracked = false` 或如鸭胗、沃尔玛原味南瓜籽仁等已确认商超现买的原料），不报红灯缺口，交给手册 `02` 随日采处理。

---

## 2. 安全库存设定与双周动态复盘

### 初始设定口径

- **新建食材统一默认「需要入库」（除饮用水等特殊不盘点项外）**：不再在建档期反复纠结是否入库，留与弃交由生产员工动态把握——留冰箱的下次日采自动抵扣，扔掉的由车间在小程序完工页顺手登记「废料」出库；若某极易坏叶菜长期用完即扔，现场员工可直接在小程序库存/盘点页一键切为「无需入库」。
- **当日达商超稳定可买**（山姆/盒马/永辉/沃尔玛，价格品质不输线上）：需要入库但安全库存设 **`0`**（用光不报红灯、有剩自动抵扣），随用随买。
- **国内快递常备原料 / 包材**（淘宝/拼多多，通常 2～5 天到货）：按「预计物流天数 + 2～3 天缓冲」对应的消耗量设定，并贴合常见起订包装。
- **跨境补剂**（iHerb 顺丰直邮，通常 10～14 天到货）：按 **14～21 天消耗量** 设定，避免断档。
- **按滴计量的液体滴剂**（如维生素 D3 滴剂、NOW Foods 液体维生素 E）：安全库存单位必须与生产计量单位一致（直接按「滴」设置），确保系统扣减与预警准确。

### 双周动态安全库存复盘（每月 1 日、15 日 10:00 自动执行）

1. **防 200 条截断的数据拉取方式**：
   - 先调 `GET /admin/inventory` 筛出所有 `inventoryTracked = true` 且 `safetyStock > 0` 的常备原料/补剂/包材；
   - **逐个原料**调用 `GET /staff/inventory/ledger?ingredientId=<id>&limit=200` 拉取该原料近 14～30 天的真实消耗流水（绝不只查一次全局流水，防止 200 条上限截断早期记录）；
   - 调用 `GET /staff/purchasing/replenishment?arrival=ARRIVED&pageSize=50` 拉取近期已到货补货单，结合 `orderPlacedAt` / `createdAt` 与 `arrivedAt` 计算真实物流天数，并参考 `~/.sevenkitchen-auto-buy/patrol_logs/` 历史记录。
2. 对每一项安全库存 > 0 的常备原料/补剂/包材计算：
   - **近 14 天日均消耗量**（剔除单次盘点/报损异常干扰）；
   - **近 30 天实际平均到货天数**（对比原预估天数是否拉长或渠道曾断货）；
   - **建议动态安全库存** = `日均消耗 × (实际到货天数 + 缓冲天数)`（跨境补剂缓冲 5～7 天，国内快递缓冲 2～3 天，向上取整到合理易读数值）。
3. **只出建议、绝不擅自改库**：
   - 将偏差超过 **±25%** 或近期出现过断货/渠道切换的原料整理成「动态安全库存调高 / 调低建议表」；
   - 写入留档 `/Users/zhaochen/.sevenkitchen-auto-buy/patrol_logs/safety-stock-review-<YYYY-MM-DD>.md`；
   - 通过「七号厨房采购助手」发送业务简报，等用户确认具体条目后，再调用 `PUT /admin/ingredients/:id` 批量更新。

---

## 3. 非生产类出库（内部领用 / 报损 / 退货扣减）

生产排产与顺丰发货会自动扣减原料和发货包材；以下人工/异常出库走官方接口，**绝不直接改库**：

1. **厨房内部领用 / 日常耗材批量出库**：
   - 查目录 `GET /staff/inventory/quick-use-catalog` → 提交 `POST /staff/inventory/internal-use/batch`；
   - 提交后回查余额，若触及安全库存红灯，顺手提示是否进入手册 `03` 补货。
2. **原料变质 / 破损报损 / 已入库退货扣减**：
   - 先向用户确认原料名、扣减数量、单位与分类（`INTERNAL_USE` 内部领用 / `EXPIRED` 过期报废 / `DAMAGED` 破损污染 / `OTHER` 其他，如「效期不符退回卖家」）；
   - 调用 `POST /staff/inventory/adjustments` 记负向扣减（该接口**仅支持负向扣减**；若需**正向盘盈加库存**，必须走下方周期盘点 `stocktakes`）；
   - 扣减后立刻复核 `stockStatus`，如跌破安全线同步提醒补采。

---

## 4. 周期盘点与开关维护

- **周期盘点**：走官方草稿链路 `POST /staff/inventory/stocktakes` → 录入实盘 `PATCH /staff/inventory/stocktakes/:id/lines` → `GET /staff/inventory/stocktakes/:id/preview` 给用户确认差异 → 用户确认后再 `POST /staff/inventory/stocktakes/:id/submit`。
- **用途与追踪开关维护**：
  - 停用旧款补剂生产采购（保留商城售卖或消化残余库存）时，先确认影响范围，再通过 `PATCH /staff/inventory/ingredients/:ingredientId/procurement-enabled`（或 `retail-enabled` / `inventory-tracked`）调整，并回查验证。
