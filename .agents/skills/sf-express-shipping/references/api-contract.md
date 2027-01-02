# 发货接口、微信汇报与已知坑

凭据文件 `~/.config/sevenkitchen/shipping-auth.json`（仓库外，权限 `0600`）：
- `apiBaseUrl` 已含 `/api/v1`，下面业务路径都接在它后面。
- `wecom` 字段存独立的 **「七号厨房发货助手」** 企业微信配置（`corpid` / `agentid` / `secret` / `touser`），与采购助手分离。

## 1. 官方发货接口

| 步骤 | 接口 | 要点 |
| :-- | :-- | :-- |
| 登录 | `POST /auth/admin-login` | body `{username, password}`，返回 `data.token`，后续带 `Authorization: Bearer` |
| 箱型 | `GET /admin/order-shipments/box-options` | 返回泡沫箱 id；名字含「3号箱」「4号箱」 |
| 传存根留证 | `POST /staff/shipping/upload-receipt` | `multipart/form-data`，字段 `file`，返回 `data.url` |
| Gemini 直接核验落库 | `POST /admin/shipping-assistant/verify-receipt` | **发货助手唯一核验口**：由 Gemini 亲自读无损存根图后提交 `{orderIds, imageUrl, carrierCode, trackingNumber, shippingFee, recipientName, recipientPhoneMasked, recipientAddress}`；不调 DeepSeek/第三方模型/OCR，后端做确定性三表查重与收件人比对，`data.match.status` 必须是 `match` |
| 第三方识图（仅打包间备用） | `POST /staff/shipping/receipt-recognize` | 打包间人工网页/小程序端备用；**发货助手严禁调用** |
| 一票发货 | `POST /admin/order-shipments` | 见下方 body；成功后后端自动扣包材、发通知并同步微信，不要再手动补传 |
| 补剂发货 | `POST /admin/supplement-shop/orders/:id/ship` | 补剂单先确认已分装并停下问用户 |

一票发货 body：
```json
{
  "packages": [
    {
      "carrierCode": "SF",
      "trackingNumber": "SF...",
      "actualShippingFee": 74.52,
      "boxIngredientId": "<泡沫箱 id>",
      "items": [{ "orderId": "<订单 id>", "specG": 90, "bags": 60 }]
    }
  ],
  "note": "2026-12-19 顺丰次日｜原价¥92｜9折券后¥82.80｜实扣本金¥74.52+赠金¥8.28"
}
```

## 2. 「七号厨房发货助手」微信汇报通道

- 家用/本地宽带 IP 不在企业微信白名单内，统一通过生产服务器 `1.14.3.2` 中继调用企业微信 `gettoken` + `message/send`。
- 先按 `production-ssh` 技能校验连接；将 `wecom` 配置与消息正文通过标准输入管道传给远端 `python3`，**不要把 secret 拼进命令行或回显到输出**。
- 远端 Python 版本较低时，避免在 f-string `{}` 内使用反斜杠。
- 汇报文本中手机号只保留后 4 位，不放完整手机号、卡号或密码。

## 3. 已知坑

- **不要传 `skipWaybillCheck`**（管理员身份会因此跳过存根硬锁）。
- 单笔发货接口 `POST /admin/orders/:id/ship` **不扣包材、不绑箱型**，鲜食不要用。
- 一票发货接口**不核销试吃袋库存**，试吃装订单先停下问用户。
- 识别结果 `duplicate` = 这个单号已用在别的订单上，先查是否已发过，别重复发。
- **发货助手严禁调用 `/staff/shipping/receipt-recognize`**（该接口走后台 DeepSeek 视觉模型，易将形近字误识）；发货助手必须由 Gemini 亲自读图后调 `POST /admin/shipping-assistant/verify-receipt`。
- 识别结果 `unknown` / `mismatch`：核对是否确实收件人/尾号/地址有误；若图片不清则重截无损图再由 Gemini 复看，禁止绕过。
- 地址判定看地址记录 id 或地址快照是否完全一致，文字一样也可能被拒。
- 袋数必须与分装方案完全一致（每单每种规格全部分配）。
- 运费统一填**新速运通卡实扣本金金额**（最多两位小数，如 `74.52`，不填存根原价、也不把赠送金算作支出），并在 `note` 写明「原价 / 券后 / 实扣本金 + 赠金」。
- **只读核查防猜坑（2027-01-02 实测沉淀）**：
  - `today-plan` 中若某单 `city` 返回 `null`，直接调 `GET /admin/orders/:id` 读 `address.region` 获取精准省市区（无需连生产 SSH 查库）。
  - 查微信商户物流同步状态，优先直接调只读接口 `GET /staff/shipping/orders/:orderId/wechat-shipping-status`（线下收款单会直接返回 `skipped: true`，比翻日志更准更快）。
  - 生产只读查包材扣减流水时：流水表是 `inventory_ledger_entry`，关联原料表是 `ingredient`（**不是** `standard_ingredient`），字段为 `source_type`（如 `PACKAGING_CONSUMPTION` / `SUPPLEMENT_PACK_CONSUMPTION`）、`delta_g`、`source_id`；且 `created_at` 为 UTC 时间，建议按 `ORDER BY created_at DESC LIMIT 10` 或按 `source_id` 精确查，避免用本地时间窗口过滤漏查。
