-- 下线 NOW FOODS 海藻粉（b5cf5421-69a7-47fc-a926-8722d9b7bcc2）的生产采购与预分装补剂商城开关，
-- 保留 DIY 推荐（diy_enabled = true）。同时清空其安全库存/补货点阈值，避免继续触发采购预警；
-- 同等价组「碘 · 天然」内已有 NOW FOODS 碘化钾接替生产与预分装商城。
UPDATE ingredient
SET
  procurement_enabled = false,
  supplement_retail_enabled = false,
  safety_stock = NULL,
  reorder_point = NULL,
  updated_at = NOW()
WHERE id = 'b5cf5421-69a7-47fc-a926-8722d9b7bcc2'
  AND name = '海藻粉';
