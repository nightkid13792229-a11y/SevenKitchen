import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

describe('GlobalConfig 周期阶梯折扣配置', () => {
  it('在全局配置页暴露 15天装 / 30天装折扣率配置与 0.50-1.00 校检', () => {
    const viewSource = readFileSync(
      resolve(process.cwd(), 'src/views/GlobalConfig.vue'),
      'utf-8',
    )
    const apiSource = readFileSync(
      resolve(process.cwd(), 'src/api/globalConfig.ts'),
      'utf-8',
    )

    expect(apiSource).toContain('cycle15DiscountRate?: number')
    expect(apiSource).toContain('cycle30DiscountRate?: number')
    expect(viewSource).toContain('label="15天装折扣率" prop="cycle15DiscountRate"')
    expect(viewSource).toContain('label="30天装折扣率" prop="cycle30DiscountRate"')
    expect(viewSource).toContain('v-model="form.cycle15DiscountRate"')
    expect(viewSource).toContain('v-model="form.cycle30DiscountRate"')
    expect(viewSource).toContain("message: '范围0.50-1.00之间'")
  })
})
