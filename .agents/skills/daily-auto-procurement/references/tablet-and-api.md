# 平板操控避坑、官方采购/报销接口与微信中继

## 1. 本机配置与记忆文件（仓库外）

路径：`~/.sevenkitchen-auto-buy/`（权限 `0700`，内含 `venv/`、`pad_ctl.py`、`config.json`、`memory.json`）：
- `config.json`（权限 `0600`）：保存后台地址与登录凭据、`wecom`（采购助手配置）、平板锁屏码。**只读使用，严禁写入仓库或回显到输出。**
- `memory.json`：AI 自行沉淀每次执行的免运门槛、早间补货规律、优质单品与踩坑观察。

设备与常用包名：
- 平板：USB 直连 `vivo Pad5 Pro`（设备号见 `pad_ctl.py`）。
- 山姆 `cn.samsclub.app`｜盒马 `com.wudaokou.hippo`｜沃尔玛 `cn.walmart.app`｜永辉 `cn.yonghui.hyd`｜淘宝 `com.taobao.taobao`｜米家 `com.xiaomi.smarthome`。

## 2. 平板与商超 APP 实战避坑

1. **输入文字严禁用 `xpath.set_text`**：OriginOS 上 `d.xpath(...).set_text(...)` 会触发不需要的 ATX APK 安装弹窗；必须用原生 `d(resourceId=...).set_text(...)`。
2. **防顶部通知横幅劫持**：操作顶部搜索栏前校验当前前台包名（曾遇抖音开播横幅劫持点击跳出商超 APP）。
3. **盒马实操要点**：
   - 搜索框固定定位 `com.wudaokou.hippo:id/input_bar_edittext`，不要用通用 `EditText`（容易误撞购物车「请输入数量」弹窗）。
   - 购物车调整数量（>1）：直接点击商品数量数字框，用内置弹窗 `com.wudaokou.hippo:id/et_input` + `tv_confirm` 一次设定，比连续点击加号稳妥得多（连点加号容易误触进视频/商品详情页）。
   - 取消勾选原购物车商品：优先双击底部「全选」后再逐个勾选本次采购商品，绝不删除原商品。
   - 订单入口：在「我的」页，**「全部订单」** 位于页面最右侧竖排标签处（横屏/平板分辨率约 `x≈2000, y≈1560`）。
   - 离开前必须核对最终勾选商品数、每项数量与合计金额完全吻合。
4. **淘宝规格弹窗**：常带「领券购买/确认」组合按钮，加购时需精确匹配规格页确定按钮。

## 3. 七号厨房官方采购与报销接口

统一以 `https://api.sevenkitchen.cloud/api/v1` 为前缀（登录取 Bearer Token）：

| 阶段 | 接口 | 要点 |
| :-- | :-- | :-- |
| 登录 | `POST /auth/admin-login` | 获取管理端 Token |
| 日采清单 | `GET /admin/purchasing/lists` / `POST /admin/purchasing/lists` / `GET /admin/purchasing/lists/:id` / `DELETE /admin/purchasing/lists/:id` | 订单变动时先删旧清单再按目标日期重建 |
| 上传订单长图 | `POST /staff/purchasing/upload-order-screenshot` | `multipart/form-data` 上传无缝拼接后的订单详情长图 |
| 创建订单识别 | `POST /staff/purchasing/lists/:id/order-imports` | 自动开始 `PENDING` 清单、识别并扣减每行 `weightRefund`、拦截单位/品种冲突 |
| 查/建采购商品 | `GET /staff/purchasing/ingredients/:ingredientId/procurement-skus` / `GET /staff/purchasing/procurement-sku-form-options?ingredientId=...` / `POST /staff/purchasing/ingredients/:ingredientId/procurement-skus` | 缺失商品（`needsNewSku`）时自动建品，传 `packaging`、`purchaseUnit`、`purchaseChannel`、`currentPurchasePrice`、`orderImportId` |
| 调整与确认草稿 | `PUT /staff/purchasing/order-imports/:id/lines/:lineId` / `PATCH /staff/purchasing/order-imports/:id` / `POST /staff/purchasing/order-imports/confirm` | 核对每行单价/小计/单位与退差后确认生成正式采购记录 |
| 一键无需采购 | `POST /admin/purchasing/lists/:id/items/batch-no-purchase`（或 `/staff/purchasing/...`） | 一次把未采购的剩余缺口原料全标为无需采购 |
| 完成入库 | `POST /admin/purchasing/lists/:id/complete` | 触发原料自动入库 |
| 上传报销凭证 | `POST /staff/purchasing/upload-receipt-photo` | 上传订单长图与称重退差详情截图 |
| 提交报销单 | `POST /staff/purchasing/reimbursements` | 传入 `voucherAmount`、`weightRefundAmount`、`receiptKeys`/`receiptUrls`、`platformShippingFee`、`platformPackagingFee`、`differenceNote`；不调用已停用的 `agent-review` 接口 |

## 4. 「七号厨房采购助手」微信汇报通道

- 家用宽带出口 IP 会动态轮换（直连企业微信可能报 `errcode: 60020`），统一通过已入白名单的生产服务器 `1.14.3.2` 中继调用企业微信 `gettoken` + `message/send`。
- 先按 `production-ssh` 技能校验 SSH 连接；把配置与消息正文通过标准输入管道传给远端 `python3`，**严禁把密钥拼进命令行参数或打印到终端输出**。
