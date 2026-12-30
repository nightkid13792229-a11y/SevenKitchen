import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

interface ThumbnailContract {
  label: string
  file: string
  selectorPattern: RegExp
  width: string
  height: string
}

const THUMBNAIL_CONTRACTS: ThumbnailContract[] = [
  {
    label: '确认订单页食谱缩略图',
    file: 'src/pages/checkout/index.vue',
    selectorPattern: /\.recipe-cover-small\s*\{([\s\S]*?)\}/,
    width: '144rpx',
    height: '81rpx',
  },
  {
    label: '鲜食购物车食谱缩略图',
    file: 'src/pages/fresh-cart/index.vue',
    selectorPattern: /\.recipe-thumb-wrap\s*\{([\s\S]*?)\}/,
    width: '176rpx',
    height: '99rpx',
  },
  {
    label: '首页底部快捷购物车缩略图',
    file: 'src/pages/home/index.vue',
    selectorPattern: /\.qc-item-thumb\s*\{([\s\S]*?)\}/,
    width: '128rpx',
    height: '72rpx',
  },
  {
    label: '喂食量计算器食谱列表缩略图',
    file: 'src/pages/calculate-portion/index.vue',
    selectorPattern: /\.pl-recipe-item__img,\s*\.pl-recipe-item__placeholder\s*\{([\s\S]*?)\}/,
    width: '112rpx',
    height: '63rpx',
  },
  {
    label: '员工代下单食谱缩略图',
    file: 'src/pages/staff-assisted-order/recipe.vue',
    selectorPattern: /\.recipe-cover\s*\{([\s\S]*?)\}/,
    width: '176rpx',
    height: '99rpx',
  },
  {
    label: '客服查看商品咨询页封面图',
    file: 'src/pages/staff-customer-service/product.vue',
    selectorPattern: /\.cover\s*\{([\s\S]*?)\}/,
    width: '224rpx',
    height: '126rpx',
  },
  {
    label: '客服查看 DIY 咨询页封面图',
    file: 'src/pages/staff-customer-service/diy.vue',
    selectorPattern: /\.cover\s*\{([\s\S]*?)\}/,
    width: '224rpx',
    height: '126rpx',
  },
  {
    label: '客服查看订单商品缩略图',
    file: 'src/pages/staff-customer-service/order.vue',
    selectorPattern: /\.product-image\s*\{([\s\S]*?)\}/,
    width: '160rpx',
    height: '90rpx',
  },
]

describe('食谱封面缩略图 16:9 比例统一契约', () => {
  for (const contract of THUMBNAIL_CONTRACTS) {
    it(`${contract.label} 显式声明 16:9 宽高（${contract.width} × ${contract.height}），避免裁切或回退默认高度`, () => {
      const source = readFileSync(resolve(process.cwd(), contract.file), 'utf-8')
      const block = source.match(contract.selectorPattern)?.[1] ?? ''

      expect(block).toContain(`width: ${contract.width};`)
      expect(block).toContain(`height: ${contract.height};`)
      expect(block).toContain('aspect-ratio: 16 / 9;')

      const widthNum = Number.parseFloat(contract.width)
      const heightNum = Number.parseFloat(contract.height)
      expect(widthNum / heightNum).toBeCloseTo(16 / 9, 3)
    })
  }
})
