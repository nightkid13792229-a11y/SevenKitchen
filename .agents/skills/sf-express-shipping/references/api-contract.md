# 发货接口与已知坑

凭据文件里 `apiBaseUrl` 已含 `/api/v1`，下面路径都接在它后面。

| 步骤 | 接口 | 要点 |
| :-- | :-- | :-- |
| 登录 | `POST /auth/admin-login` | body `{username, password}`，返回 `data.token`，后续带 `Authorization: Bearer` |
| 箱型 | `GET /admin/order-shipments/box-options` | 返回泡沫箱 id；名字含「3号箱」「4号箱」 |
| 传存根 | `POST /staff/shipping/upload-receipt` | `multipart/form-data`，字段 `file`，返回 `data.url` |
| 识别核对 | `POST /staff/shipping/receipt-recognize` | `{imageUrl, orderIds}`；`data.match.status` 必须是 `match` |
| 一票发货 | `POST /admin/order-shipments` | 见下方 body；成功后后端自动发通知并同步微信，不要再手动补传 |
| 补剂发货 | `POST /admin/supplement-shop/orders/:id/ship` | 补剂单先停下问用户 |

一票发货 body：
```json
{
  "packages": [
    {
      "carrierCode": "SF",
      "trackingNumber": "SF...",
      "actualShippingFee": 77.00,
      "boxIngredientId": "<泡沫箱 id>",
      "items": [{ "orderId": "<订单 id>", "specG": 160, "bags": 14 }]
    }
  ],
  "note": null
}
```

已知坑：
- **不要传 `skipWaybillCheck`**（管理员身份会因此跳过存根硬锁）。
- 单笔发货接口 `POST /admin/orders/:id/ship` **不扣包材、不绑箱型**，鲜食不要用。
- 一票发货接口**不核销试吃袋库存**，试吃装订单先停下问用户。
- 识别结果 `duplicate` = 这个单号已用在别的订单上，先查是否已发过，别重复发。
- 识别结果 `unknown`：通常是图太糊或读到了寄件人信息，按规则裁切重传一次。
- 地址判定看地址记录 id 或地址快照是否完全一致，文字一样也可能被拒。
- 袋数必须与分装方案完全一致（每单每种规格全部分配）。
- 运费最多两位小数。
