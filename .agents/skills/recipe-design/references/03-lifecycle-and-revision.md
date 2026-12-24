# 03 · 已上架通用食谱与已交付定制食谱的调整与生命周期

覆盖编辑调整、新建版本、回退、下架、重新上架、售后重开与重新交付。涉及线上正在售卖的系列或顾客已收到的定制食谱时，**即使在熟练期也应先向用户确认变更影响**。

---

## 1. 已上架通用 / 橱窗食谱

| 操作场景 | 推荐步骤 |
| --- | --- |
| **仅改标题/卖点/描述/封面/分类**（不动配方） | `series-release-draft <seriesId>` 保存待发布改动（注意带 `expectedUpdatedAt` 防覆盖）→ `series-release-readiness <seriesId>` 检查 → 确认后 `series-release <seriesId>` 发布；分类调整走 `taxonomy-links-set <seriesId>` |
| **修改某生命阶段配方或原料** | `draft-revisions <draftId>` 基于正式版开修订草稿 → `items-sync` / `solve-supplements` / `assess` → 同步更新受影响的制作步骤/文案 → `series-release-readiness <seriesId>` → 确认后 `series-release <seriesId>` |
| **修改一半想放弃并还原** | `draft-revert <draftId>`（回退至最新正式版） |
| **临时下架系列** | `series-unpublish <seriesId>`（向用户确认下架原因与影响） |
| **重新上架已下架系列** | 核查各阶段状态与 `series-release-readiness <seriesId>` → 确认后 `series-release <seriesId>` |
| **清理误建的空系列** | `api POST "/recipe-designer/series/<seriesId>/discard-empty" --json '{}'` |

> 注意：线上订单引用的是不可变快照（`RecipeSnapshot`），修改通用食谱不会篡改历史已下单订单的配方。

---

## 2. 已交付定制食谱

| 操作场景 | 推荐步骤 |
| --- | --- |
| **顾客发起售后需要重做/微调配方** | `aftersale-reopen-design <aftersaleId>`（多份订单可指定 `deliveryItemId`）→ 在重开的槽位上修改原料/步骤/设计思路/封面 → `assess` & `launch-readiness` → 确认后 `order-stage-and-deliver` 或 `order-submit-designs` |
| **直接批量重新交付修订后的食谱** | `order-redeliver-batch <orderId>`（调用前确认待重交列表与顾客沟通状态） |
| **仅移除未交付的错误槽位** | `order-design-delete <orderId> <designId>` |

---

## 3. 变更汇报模板（给用户）

执行调整/下架/重发前，简短汇报三件事即可：
1. **改什么**：涉及哪个系列或订单号、改前 vs 改后要点。
2. **风险与影响**：是否影响线上展示、是否触发顾客通知、有无营养不合规项。
3. **下一步指令**：等用户确认后执行的确切动作。
