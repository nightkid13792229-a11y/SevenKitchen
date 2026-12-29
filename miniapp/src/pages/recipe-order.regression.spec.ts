import { describe, expect, it } from 'vitest'
import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import ts from 'typescript'

describe('recipe-order v4 redesign regression contract', () => {
  const source = readFileSync(
    resolve(process.cwd(), 'src/pages/recipe-order/index.vue'),
    'utf-8',
  )
  const templateSource = source.slice(0, source.indexOf('<script setup'))
  const scriptSource = source.slice(source.indexOf('<script setup'))
  const barSource = readFileSync(
    resolve(process.cwd(), 'src/components/recipe/LifeStageVersionBar.vue'),
    'utf-8',
  )
  const csSource = readFileSync(
    resolve(process.cwd(), 'src/components/CustomerServiceInlineButton.vue'),
    'utf-8',
  )
  const homeSource = readFileSync(
    resolve(process.cwd(), 'src/pages/home/index.vue'),
    'utf-8',
  )
  const pagesJsonSource = readFileSync(
    resolve(process.cwd(), 'src/pages.json'),
    'utf-8',
  )

  it('presents the v4 top recipe card: landscape cover, no sellingPoint,同位生命阶段条, plain-text 3 benefits', () => {
    expect(pagesJsonSource).toContain('"navigationBarTitleText": "鲜食预定"')

    // 严格 16:9 横版缩略图且不弹窗放大、不裁切，去掉 sellingPoint 和顶部熟透提示
    expect(source).toContain('width: 208rpx;')
    expect(source).toContain('height: 117rpx;')
    expect(templateSource).not.toContain('sellingPoint')
    expect(templateSource).not.toContain('previewCoverImage')
    expect(templateSource).not.toContain('生鲜急冻成品 · 已配齐全部补剂')

    // 生命阶段条固定在封面下方同位置
    const coverPos = templateSource.indexOf('recipe-cover-box')
    const stageBarPos = templateSource.indexOf('<LifeStageVersionBar')
    const benefitPos = templateSource.indexOf('benefit-strip')
    const dogSectionPos = templateSource.indexOf('dog-feeding-section')

    expect(coverPos).toBeGreaterThan(-1)
    expect(stageBarPos).toBeGreaterThan(coverPos)
    expect(benefitPos).toBeGreaterThan(stageBarPos)
    expect(dogSectionPos).toBeGreaterThan(benefitPos)

    expect(barSource).toContain("manualSelected ? '已选版本' : '自动匹配'")
    expect(barSource).toContain('切换生命阶段 ›')
    expect(barSource).toContain('life-stage-bar--compact-alert')

    // 三大纯文字利益点
    expect(templateSource).toContain('原料现买现做')
    expect(templateSource).toContain('急冻24小时锁鲜')
    expect(templateSource).toContain('顺丰冷链包邮')
  })

  it('implements v4 dog panel (ready concise summary + 2 metrics + allergy home jump; guest body-size estimate + conditional tasting pack)', () => {
    // 已建档：单行轻摘要 + 两格大字 + 干净的折叠文案（不含括号） + 过敏原柔和卡与跳首页按钮
    expect(templateSource).toContain('selectedDogSummaryLine')
    expect(templateSource).toContain('推荐每日饭量')
    expect(templateSource).toContain('每餐参考')
    expect(templateSource).toContain('>每日饭量是怎么算的？</text>')
    expect(templateSource).toContain('如混合喂食，可将 1 天参考量分多天喂')
    expect(templateSource).toContain('查看不含{{ primaryAllergenIngredientLabel }}的食谱 ›')
    expect(source).toContain('home_pending_avoid_allergen_filter')
    expect(homeSource).toContain('home_pending_avoid_allergen_filter')

    // 未建档新客：体型估算三档 + 去建档 + 条件试吃装入口 + 建档后下单
    expect(templateSource).toContain('去建档')
    expect(source).toContain("label: '小型犬 ~5kg'")
    expect(source).toContain("label: '中型犬 ~12kg'")
    expect(source).toContain("label: '大型犬 ~25kg'")
    expect(templateSource).toContain('v-if="tastingPackEntryVisible"')
    expect(templateSource).toContain('第一次买拿不准？先买试吃装尝鲜')
    expect(templateSource).toContain('建档后下单')
    expect(scriptSource).toContain('previewGuestEstimate')
  })

  it('implements v4 cycle cards (no daily price, discount badge, <1000g boost, 3-state custom UX without toast, dynamic ETA)', () => {
    expect(templateSource).toContain('>选择备餐规格</text>')
    expect(templateSource).not.toContain('15天98折 · 30天95折')
    expect(templateSource).not.toContain('每日预估')
    expect(templateSource).not.toContain('tier.discountTag')
    expect(templateSource).toContain('getCycleCardBadgeText(tier.days)')
    expect(scriptSource).toContain("if (days === 15) return '人气'")
    expect(scriptSource).toContain("if (days === 30) return '划算'")
    expect(templateSource).toContain('未满1000g')

    // 自定义分装：零文案三态切换，点击「确认规格」后不弹 toast
    expect(templateSource).toContain('自定义分装')
    expect(templateSource).toContain('正在编辑自定义分装')
    expect(templateSource).toContain('+ 增加规格')
    expect(templateSource).toContain('确认规格')
    expect(templateSource).toContain('已确认')
    expect(templateSource).toContain('修改')
    expect(source).toContain('custom-spec-box--settle')
    expect(templateSource).not.toContain('已启用自定义分装，上方天数选择暂不生效')

    const confirmFn = scriptSource.match(/function confirmCustomPackageSpec\(\)[\s\S]*?\n}\n/)?.[0] || ''
    expect(confirmFn).not.toContain('uni.showToast')

    // 超小型犬一键补足 & 柔和起订提示
    expect(templateSource).toContain('一键补足至 1000g')
    expect(templateSource).toContain('还差')

    // 动态 06:00 时效卡与生制食品提醒
    expect(source).toContain('computeOrderEtaInfo')
    expect(templateSource).toContain('orderEta.leadText')
    expect(templateSource).toContain('顺丰冷链送达')
    expect(templateSource).toContain('默认为生制食品，进食前需加热烹饪！')
  })

  it('updates ingredient sourcing, delivery & packaging example photo, unified guide card, and icon-only headset bottom bar', () => {
    expect(templateSource).toContain('>原料明细</text>')
    expect(templateSource).toContain('>原料来源</text>')
    expect(templateSource).toContain('山姆、盒马、沃尔玛、永辉等大型商超优先')
    expect(templateSource).toContain('iHerb 优先')
    expect(templateSource).toContain('✓ 采购完成后，订单详情展示实际采购来源')
    expect(templateSource).not.toContain('采购与公开')
    expect(templateSource).not.toContain('本单原料明细')
    expect(templateSource).toContain('满 1000g 后自动核算本单精准原料用量')
    expect(templateSource).not.toContain('原料清单生成中，请稍后查看')

    // 交付与保障（三张 16:9 实景高清图）
    expect(templateSource).toContain('① 预约现做')
    expect(templateSource).toContain('② 独立真空分装')
    expect(templateSource).toContain('包装示例 · 非本食谱实拍')
    expect(templateSource).toContain('（图示仅为包装示例，非本食谱成品实拍）')
    expect(templateSource).toContain('③ 冷链履约')
    expect(templateSource).toContain('破损、变质免寄回，全额退款')
    expect(templateSource).toContain('收货后 7 天内在订单详情申请即可')
    expect(source).toContain('https://img.sevenkitchen.cloud/app-assets/delivery-making-20261210.jpg')
    expect(source).toContain('https://img.sevenkitchen.cloud/app-assets/delivery-vacuum-pack-20261210.jpg')
    expect(source).toContain('https://img.sevenkitchen.cloud/app-assets/delivery-cold-chain-20261210.jpg')
    expect(source).toContain('height: 346rpx;')

    // 保存与烹饪指南
    expect(templateSource).toContain('>保存与烹饪指南</text>')
    expect(templateSource).toContain('冷冻保存（-18℃）')
    expect(templateSource).toContain('可存 6 个月')
    expect(templateSource).toContain('冷藏保存（0–4℃）')
    expect(templateSource).toContain('可存 3 天')
    expect(templateSource).not.toContain('最佳营养保存期')
    expect(templateSource).toContain('✓ 建议低温烹饪')
    expect(templateSource).toContain('蒸 · 炖 · 低温慢煮')
    expect(templateSource).toContain('✕ 不建议高温烹饪')
    expect(templateSource).toContain('微波 · 炸 · 炒 · 煎')

    // 底栏：统一方案三图标+「客服」两字 + 简略分装规格(120g*20袋) + 单价/袋·包邮（无「均价」与「省¥」） + 确认订单
    expect(templateSource).toContain('class="customer-service-bottom-action"')
    expect(templateSource).toContain('bar-icon')
    expect(templateSource).toContain('【成品下单咨询】')
    expect(csSource).toContain('/static/ui-icons/service-chat.png')
    expect(existsSync(resolve(process.cwd(), 'src/static/ui-icons/service-chat.png'))).toBe(true)
    expect(templateSource).not.toContain('bottom-save-tag')
    expect(templateSource).not.toContain('省¥')
    expect(templateSource).toContain('bottomReadySpecBrief')
    expect(templateSource).toContain('bottomGuestSpecBrief')
    expect(templateSource).toContain('包邮')
    expect(templateSource).toContain('确认订单')
    expect(templateSource).not.toContain('去结算')
    expect(source).not.toContain('均价 ¥')
    expect(scriptSource).toContain('formatCompactPackageSpec')
    expect(scriptSource).toContain('savedCustomPackagePlan')

    // 2026-12-30 底栏重构：左侧客服 + 轻盈无框加购图标（统一全站原版图标），中间靠右价格规格防溢出紧贴 176rpx 立即预定，移除重复购物车入口
    expect(templateSource).toContain('class="bottom-left-actions"')
    expect(templateSource).toContain('class="bottom-add-cart-icon button-reset"')
    expect(templateSource).toContain('/static/ui-icons/cart-add.png')
    expect(templateSource).toContain('/static/ui-icons/cart-checked.png')
    expect(templateSource).toContain('class="cart-action-banner"')
    expect(templateSource).toContain('去购物车 ›')
    expect(templateSource).not.toContain('bottom-cart-shortcut')
    expect(templateSource).not.toContain('btn-add-cart')
    const buyNowCss = source.match(/\.btn-buy-now\s*\{[\s\S]*?\}/)?.[0] || ''
    expect(buyNowCss).toContain('width: 176rpx;')
    expect(buyNowCss).toContain('overflow: hidden;')
    const bottomPriceCss = source.match(/\.bottom-price\s*\{[\s\S]*?\}/)?.[0] || ''
    expect(bottomPriceCss).toContain('overflow: hidden;')
    expect(bottomPriceCss).toContain('align-items: flex-end;')

    // 质量审查加固：多行自定义分装底栏精简摘要、弱网加载完成前拦截加购、离页自动收起浮条
    expect(scriptSource).toContain('种规格 共')
    expect(scriptSource).toContain('!recipe.value?.id')
    expect(scriptSource).toContain('onHide(() => {')
    expect(scriptSource).toContain('cartActionBannerVisible.value = false')

    // 收藏页顶栏与空购物车页统一使用纯购物车图标（无加号）
    const favSource = readFileSync(
      resolve(process.cwd(), 'src/pages/favorite-recipes/index.vue'),
      'utf-8',
    )
    const freshCartSource = readFileSync(
      resolve(process.cwd(), 'src/pages/fresh-cart/index.vue'),
      'utf-8',
    )
    expect(favSource).toMatch(/header-cart-icon[^>]*\/static\/me-icons\/menu-cart\.png/)
    expect(freshCartSource).toMatch(/empty-cart-icon[^>]*\/static\/me-icons\/menu-cart\.png/)

    // 切去快速分装或取消编辑时不能清空已记住的自定义分装
    const tapFn = scriptSource.match(/function onCycleCardTap[\s\S]*?\n}\n/)?.[0] || ''
    const cancelFn = scriptSource.match(/function cancelCustomPackageEdit[\s\S]*?\n}\n/)?.[0] || ''
    expect(tapFn).not.toContain('savedCustomPackagePlan.value = []')
    expect(cancelFn).not.toContain('savedCustomPackagePlan.value = []')
  })

  it('preserves direct-buy checkout handoff, shareToken forwarding, and repurchase auto-config', () => {
    expect(source).toContain('resolveRepurchasePackagePlan')
    expect(source).toContain('parsePackagePlanQuery')
    expect(source).toContain('hasAppliedAutoConfig')
    expect(source).toContain('data.shareToken = shareToken.value')
    expect(source).toContain("lifeStageRisk.value === 'HIGH'")
    expect(source).toContain('confirmLifeStageMismatch')
    expect(source).toContain("uni.setStorageSync('direct_buy_order_config', orderConfig)")
    expect(source).toContain('cycleDays: selectedCycleDays.value || undefined')
    expect(source).toContain('/pages/checkout/index?mode=directBuy&snapshotId=')
  })

  it('guards 16:9 non-cropping cover, lifecycle version reset, boost-cancel state, and unauthenticated tasting-pack fallback', () => {
    const tastingPackSource = readFileSync(
      resolve(process.cwd(), 'src/pages/tasting-pack/index.vue'),
      'utf-8',
    )
    const checkoutSource = readFileSync(
      resolve(process.cwd(), 'src/pages/checkout/index.vue'),
      'utf-8',
    )

    // 16:9 完整展示不裁切
    expect(source).toContain('height: 117rpx')
    expect(source).toContain('mode="aspectFit"')
    expect(source).not.toContain('height: 128rpx')

    // 切换生命阶段版本与补足后取消自定义状态保护
    expect(source).toContain('previousBoostAppliedBeforeEdit')
    expect(source).toContain('alignGuestSelectedCycleDays')
    expect(source).toContain("if (pricePreviewError.value) return null")

    // 试吃装未登录不因 quote 401 清空商品页
    expect(tastingPackSource).toContain('hasAuthSession')

    // 结算页刷新过期快照时不把缺失 cycleDays 当作 0 提交 DTO 校验
    expect(checkoutSource).toContain(
      'cycleDays: orderConfig.value.cycleDays > 0 ? orderConfig.value.cycleDays : undefined',
    )
  })

  it('has zero TypeScript property-access mismatches in script setup (guards composable destructuring like useDogSelection)', () => {
    const match = source.match(/<script setup[^>]*>([\s\S]*?)<\/script>/)
    expect(match).not.toBeNull()
    const virtualPath = resolve(process.cwd(), 'src/pages/recipe-order/index.__typecheck.ts')
    const options: ts.CompilerOptions = {
      target: ts.ScriptTarget.ES2020,
      module: ts.ModuleKind.ESNext,
      moduleResolution: ts.ModuleResolutionKind.Bundler,
      baseUrl: process.cwd(),
      paths: { '@/*': ['src/*'] },
      noEmit: true,
      skipLibCheck: true,
      strict: false,
      allowJs: true,
    }
    const host = ts.createCompilerHost(options)
    const origGetSourceFile = host.getSourceFile.bind(host)
    const origFileExists = host.fileExists.bind(host)
    host.fileExists = (fileName) =>
      resolve(fileName) === virtualPath || origFileExists(fileName)
    host.getSourceFile = (fileName, languageVersion) => {
      if (resolve(fileName) === virtualPath) {
        return ts.createSourceFile(fileName, match![1], languageVersion, true)
      }
      return origGetSourceFile(fileName, languageVersion)
    }

    const program = ts.createProgram([virtualPath], options, host)
    const sf = program.getSourceFile(virtualPath)!
    const diagnostics = ts
      .getPreEmitDiagnostics(program, sf)
      .filter((d) => {
        const msg = ts.flattenDiagnosticMessageText(d.messageText, ' ')
        if (msg.includes('Cannot find module') && /\.vue/.test(msg)) return false
        if (
          msg.includes('Cannot find name') &&
          /defineProps|defineEmits|withDefaults|uni|getCurrentPages|wx/.test(msg)
        ) {
          return false
        }
        return true
      })
      .map((d) => {
        const pos = d.file!.getLineAndCharacterOfPosition(d.start!)
        return `line ${pos.line + 1}: TS${d.code}: ${ts.flattenDiagnosticMessageText(d.messageText, ' ')}`
      })

    expect(diagnostics).toEqual([])
  })
})
