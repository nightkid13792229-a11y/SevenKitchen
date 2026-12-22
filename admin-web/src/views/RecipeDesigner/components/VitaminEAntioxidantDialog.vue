<template>
  <el-dialog
    :model-value="modelValue"
    title="维生素 E 动态抗氧化建议 · 计算说明"
    width="560px"
    class="vite-advisory-dialog"
    append-to-body
    @update:model-value="(value: boolean) => emit('update:modelValue', value)"
  >
    <div v-if="advisory" class="advisory-body">
      <!-- 顶部 3 项结论卡 -->
      <div class="kpi-grid">
        <div class="kpi-card">
          <div class="kpi-label">当前配方含量</div>
          <div class="kpi-value">{{ formatNum(advisory.currentValue, 1) }} IU</div>
          <div class="kpi-sub">每{{ basisText }}</div>
        </div>
        <div class="kpi-card kpi-warn">
          <div class="kpi-label">抗氧化建议下限</div>
          <div class="kpi-value is-warn">{{ formatNum(advisory.advisoryMinValue, 1) }} IU</div>
          <div class="kpi-sub">不影响原合规判定</div>
        </div>
        <div class="kpi-card" :class="hasGap ? 'kpi-warn' : 'kpi-ok'">
          <div class="kpi-label">建议补足缺口</div>
          <div class="kpi-value" :class="hasGap ? 'is-warn' : 'is-ok'">
            {{ hasGap ? `差 ${formatNum(advisory.gapPerBasis, 1)} IU` : '已满足' }}
          </div>
          <div class="kpi-sub">{{ gapSubText }}</div>
        </div>
      </div>

      <!-- 实时算账过程 -->
      <div class="calc-section">
        <div class="section-head">
          <span class="section-title">一、当前食谱实时算账过程（每{{ basisText }}口径）</span>
          <el-tag size="small" type="info" effect="plain">不重复拆分</el-tag>
        </div>

        <div class="input-pills">
          <div class="input-pill">
            <div class="input-pill-name">FEDIAF 基础下限</div>
            <div class="input-pill-val">
              {{ advisory.baseMinValue != null ? `${formatNum(advisory.baseMinValue, 1)} IU` : '未设' }}
            </div>
          </div>
          <div class="input-pill">
            <div class="input-pill-name">鱼油长链 (EPA+DHA+DPA)</div>
            <div class="input-pill-val">{{ formatNum(advisory.longChainOmega3PerBasis, 2) }} g</div>
          </div>
          <div class="input-pill">
            <div class="input-pill-name">其余多不饱和脂肪</div>
            <div class="input-pill-val">{{ formatNum(advisory.otherPufaPerBasis, 2) }} g</div>
          </div>
        </div>

        <div class="rule-box" :class="{ 'is-winner': isFishOilDominant }">
          <div class="rule-head">
            <span>① 鱼油强化线（基础下限 + 长链 Omega-3 × {{ advisory.longChainFactorIuPerG }}）</span>
            <el-tag size="small" :type="isFishOilDominant ? 'warning' : 'info'" effect="light">
              {{ isFishOilDominant ? '本次采纳（较高）' : '较低（未采纳）' }}
            </el-tag>
          </div>
          <div class="rule-math">
            {{ formatNum(advisory.baseMinValue ?? 0, 1) }} IU
            + {{ formatNum(advisory.longChainOmega3PerBasis, 2) }} g
            × {{ advisory.longChainFactorIuPerG }} IU/g
            = <b>{{ formatNum(advisory.fishOilRuleValue, 1) }} IU</b>
          </div>
        </div>

        <div class="rule-box" :class="{ 'is-winner': !isFishOilDominant }">
          <div class="rule-head">
            <span>② 总油脂保护线（其余 PUFA × {{ advisory.otherPufaFactorIuPerG }} + 长链 Omega-3 × {{ advisory.longChainFactorIuPerG }}）</span>
            <el-tag size="small" :type="!isFishOilDominant ? 'warning' : 'info'" effect="light">
              {{ !isFishOilDominant ? '本次采纳（较高）' : '较低（未采纳）' }}
            </el-tag>
          </div>
          <div class="rule-math">
            {{ formatNum(advisory.otherPufaPerBasis, 2) }} g × {{ advisory.otherPufaFactorIuPerG }}
            + {{ formatNum(advisory.longChainOmega3PerBasis, 2) }} g × {{ advisory.longChainFactorIuPerG }}
            = {{ formatNum(otherPufaContributionIu, 1) }}
            + {{ formatNum(longChainContributionIu, 1) }}
            = <b>{{ formatNum(advisory.totalPufaRuleValue, 1) }} IU</b>
          </div>
        </div>

        <div v-if="advisory.coveredByEffectiveMin && advisory.effectiveMinValue != null" class="covered-note">
          当前配方已启用更高的下限标准（≥ {{ formatNum(advisory.effectiveMinValue, 1) }} IU/{{ basisText }}），已覆盖上述抗氧化建议值，因此列表不重复弹出提醒。
        </div>

        <div v-if="advisory.hasPartialFattyAcidData" class="partial-note">
          提示：以下食材尚未录入脂肪酸数据，当前按已录入数据保守测算：{{ missingItemsText }}。
        </div>
      </div>

      <!-- 营养学原理与权威依据 -->
      <div class="principle-box">
        <div class="principle-title">二、营养学原理与权威依据</div>
        <ul class="principle-list">
          <li>
            <b>为什么要动态提高？</b>
            鱼油/藻油里的 EPA、DHA 含有 5～6 个双键，极易发生脂质过氧化并消耗体内维生素 E。FEDIAF 2025 与 NRC 2006 均指出：高不饱和脂肪酸（尤其是鱼油）食谱需提高维生素 E 供给。
          </li>
          <li>
            <b>为什么长链 Omega-3 用 {{ advisory.longChainFactorIuPerG }} IU/克？</b>
            NRC 2006（表 8-2）测算的 EPA/DHA 体内细胞膜防氧化生理底线为 <b>2.24～2.68 IU/克</b>；考虑鲜食制作、冷冻和解冻时的轻度氧化，取约 <b>2 倍安全余量（5 IU/克）</b>，同时避免干粮标准（15～30 IU/克）过度保守。
          </li>
          <li>
            <b>为什么其余多不饱和脂肪酸用 {{ advisory.otherPufaFactorIuPerG }} IU/克？</b>
            来自 NRC 2006 建议底线「每克 PUFA 至少 0.6 mg 天然 α-生育酚」，按 FEDIAF 2025 活性换算（1 mg = 1.49 IU）正好为 <b>0.9 IU/克</b>，且已扣除长链 Omega-3，避免重复计算。
          </li>
          <li>
            <b>安全性说明：</b>
            维生素 E 对犬安全性极高（NRC 安全上限参考约 250 IU/1000千卡），本提醒仅作单向保底，不会因维生素 E 偏高报警。
          </li>
        </ul>
        <div class="tip-box">
          <b>营养师实操提示：</b>
          若鱼油/藻油补剂档案已录入自带维生素 E，「当前含量」已自动计入，无需重复添加；若包装仅写「含混合生育酚」未标明具体 IU，建议按上方缺口额外补足天然维生素 E。
        </div>
      </div>
    </div>

    <template #footer>
      <div class="dialog-footer">
        <el-button text type="primary" @click="emit('open-contributors')">
          查看维生素 E 原料贡献明细
        </el-button>
        <div class="footer-actions">
          <el-button @click="emit('update:modelValue', false)">关闭</el-button>
          <el-button
            v-if="hasGap && advisory?.showMarker"
            type="primary"
            @click="emit('open-picker')"
          >
            去补足维生素 E
          </el-button>
        </div>
      </div>
    </template>
  </el-dialog>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import type { VitaminEAntioxidantAdvisory } from '@/utils/recipeDesigner/assessmentTypes'

const props = defineProps<{
  modelValue: boolean
  advisory: VitaminEAntioxidantAdvisory | null
  basisLabel: string
}>()

const emit = defineEmits<{
  (event: 'update:modelValue', value: boolean): void
  (event: 'open-contributors'): void
  (event: 'open-picker'): void
}>()

const basisText = computed(() => props.basisLabel || '1000千卡')
const isFishOilDominant = computed(
  () => props.advisory?.dominantRule === 'FISH_OIL_LINE'
)
const hasGap = computed(() => (props.advisory?.gapPerBasis ?? 0) > 0)
const otherPufaContributionIu = computed(() => {
  const adv = props.advisory
  if (!adv) return 0
  return Math.round(adv.otherPufaPerBasis * adv.otherPufaFactorIuPerG * 10) / 10
})
const longChainContributionIu = computed(() => {
  const adv = props.advisory
  if (!adv) return 0
  return Math.round(adv.longChainOmega3PerBasis * adv.longChainFactorIuPerG * 10) / 10
})

const gapSubText = computed(() => {
  const adv = props.advisory
  if (!adv) return ''
  if (adv.gapPerBasis > 0) {
    return adv.totalRecipeGapIu != null && adv.totalRecipeGapIu > 0
      ? `整份配方约差 ${formatNum(adv.totalRecipeGapIu, 1)} IU`
      : `每${basisText.value}`
  }
  const margin = adv.currentValue - adv.advisoryMinValue
  return `当前余量 +${formatNum(Math.max(0, margin), 1)} IU/${basisText.value}`
})

const missingItemsText = computed(() => {
  const items = props.advisory?.missingFattyAcidItems ?? []
  if (items.length <= 5) return items.join('、')
  return `${items.slice(0, 5).join('、')} 等 ${items.length} 项`
})

function formatNum(value: number, decimals: number): string {
  if (!Number.isFinite(value)) return '—'
  return Number(value).toFixed(decimals)
}
</script>

<style scoped>
.advisory-body {
  display: flex;
  flex-direction: column;
  gap: 12px;
}
.kpi-grid {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 8px;
}
.kpi-card {
  background: #f5f7fa;
  border: 1px solid #ebeef5;
  border-radius: 6px;
  padding: 10px 11px;
}
.kpi-card.kpi-warn {
  background: #fdf6ec;
  border-color: #f3d19e;
}
.kpi-card.kpi-ok {
  background: #f0f9eb;
  border-color: #c2e7b0;
}
.kpi-label {
  font-size: 11px;
  color: #909399;
}
.kpi-value {
  margin-top: 3px;
  font-size: 18px;
  font-weight: 700;
  color: #303133;
  font-variant-numeric: tabular-nums;
}
.kpi-value.is-warn {
  color: #b86f00;
}
.kpi-value.is-ok {
  color: #529b2e;
}
.kpi-sub {
  margin-top: 2px;
  font-size: 11px;
  color: #909399;
}
.calc-section {
  border: 1px solid #ebeef5;
  border-radius: 6px;
  padding: 11px 12px;
}
.section-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin-bottom: 8px;
}
.section-title {
  font-size: 13px;
  font-weight: 600;
  color: #303133;
}
.input-pills {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 8px;
  margin-bottom: 10px;
}
.input-pill {
  background: #f8fafc;
  border: 1px solid #e4e7ed;
  border-radius: 5px;
  padding: 7px 9px;
}
.input-pill-name {
  font-size: 11px;
  color: #909399;
}
.input-pill-val {
  margin-top: 2px;
  font-size: 13px;
  font-weight: 700;
  color: #303133;
  font-variant-numeric: tabular-nums;
}
.rule-box {
  border: 1px solid #ebeef5;
  border-radius: 6px;
  padding: 8px 10px;
  margin-bottom: 8px;
  background: #fff;
}
.rule-box:last-of-type {
  margin-bottom: 0;
}
.rule-box.is-winner {
  border-color: #e6a23c;
  background: #fffaf2;
}
.rule-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  font-size: 12px;
  font-weight: 600;
  color: #303133;
  margin-bottom: 3px;
}
.rule-math {
  font-size: 12px;
  color: #606266;
  font-variant-numeric: tabular-nums;
}
.covered-note {
  margin-top: 8px;
  font-size: 12px;
  color: #606266;
  background: #f4f4f5;
  padding: 6px 8px;
  border-radius: 4px;
}
.partial-note {
  margin-top: 8px;
  font-size: 11px;
  color: #909399;
  line-height: 1.5;
}
.principle-box {
  background: #f8fafc;
  border: 1px solid #e4e7ed;
  border-radius: 6px;
  padding: 11px 12px;
  font-size: 12px;
  color: #606266;
  line-height: 1.65;
}
.principle-title {
  font-weight: 600;
  color: #303133;
  margin-bottom: 6px;
}
.principle-list {
  margin: 0;
  padding-left: 18px;
}
.principle-list li {
  margin-bottom: 4px;
}
.tip-box {
  margin-top: 8px;
  padding: 7px 9px;
  border-radius: 4px;
  background: #ecf5ff;
  color: #2b5d8f;
  font-size: 12px;
}
.dialog-footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
.footer-actions {
  display: flex;
  align-items: center;
  gap: 8px;
}
</style>
