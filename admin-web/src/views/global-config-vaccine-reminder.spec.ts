import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

describe('GlobalConfig 疫苗板块开关与到期提醒微信模板配置', () => {
  it('在全局配置页暴露疫苗总开关、关闭文案与疫苗提醒微信模板编号', () => {
    const viewSource = readFileSync(
      resolve(process.cwd(), 'src/views/GlobalConfig.vue'),
      'utf-8',
    )
    const apiSource = readFileSync(
      resolve(process.cwd(), 'src/api/globalConfig.ts'),
      'utf-8',
    )

    expect(apiSource).toContain('vaccineFeatureEnabled?: boolean')
    expect(apiSource).toContain('vaccineFeatureNotice?: string | null')
    expect(apiSource).toContain('wechatTemplateVaccineReminder?: string | null')
    expect(apiSource).toContain('wechatTemplateWeightReminder?: string | null')
    expect(viewSource).toContain('prop="vaccineFeatureEnabled"')
    expect(viewSource).toContain('prop="wechatTemplateVaccineReminder"')
    expect(viewSource).toContain('v-model="form.wechatTemplateVaccineReminder"')
    expect(viewSource).toContain('prop="wechatTemplateWeightReminder"')
    expect(viewSource).toContain('v-model="form.wechatTemplateWeightReminder"')
  })
})
