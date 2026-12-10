<template>
  <image
    v-if="src"
    class="synergy-icon"
    :src="src"
    mode="aspectFit"
    :style="{ width: sizeStyle, height: sizeStyle }"
  />
</template>

<script setup lang="ts">
import { computed } from 'vue'

export type SynergyIconName =
  | 'scale'
  | 'flame'
  | 'bolt'
  | 'sparkles'
  | 'sliders'
  | 'bell'
  | 'book'
  | 'bowl'
  | 'chef'
  | 'treat'
  | 'mix'
  | 'calendar'
  | 'wechat'
  | 'plus'
  | 'edit'
  | 'trash'
  | 'check'
  | 'undo'
  | 'chevron'
  | 'alert'
  | 'target'
  | 'pause'
  | 'play'

const props = withDefaults(
  defineProps<{
    name: SynergyIconName
    color?: string
    size?: number | string
    strokeWidth?: number
  }>(),
  {
    color: '#1E3A2F',
    size: 32,
    strokeWidth: 1.8,
  },
)

const STATIC_PATHS: Record<Exclude<SynergyIconName, 'alert'>, string> = {
  scale:
    '<rect x="3" y="4" width="18" height="17" rx="3.5"/><path d="M 8 10.5 a 4 4 0 0 1 8 0"/><path d="m 12 11 l 2 -2.2"/><path d="M 8 17 h 8"/>',
  flame:
    '<path d="M 12 3 c 0.5 3.2 -2.2 4.8 -2.2 7.5 c 0 1.4 1 2.4 2.2 2.4 c 1.3 0 2.2 -1 2.2 -2.4 c 0 -1.2 -0.5 -2.1 -0.9 -3.1 c 2.2 1.3 3.7 3.7 3.7 6.3 A 5 5 0 0 1 7 14 c 0 -3.3 2.3 -6.5 5 -11 z"/>',
  bolt: '<path d="M 13 2 L 4.5 13 h 6.5 l -1 9 l 8.5 -11 H 12 l 1 -9 z"/>',
  sparkles:
    '<path d="M 12 3 l 1.7 4.3 L 18 9 l -4.3 1.7 L 12 15 l -1.7 -4.3 L 6 9 l 4.3 -1.7 L 12 3 z"/><path d="M 18.5 15.5 l 0.7 1.8 l 1.8 0.7 l -1.8 0.7 l -0.7 1.8 l -0.7 -1.8 l -1.8 -0.7 l 1.8 -0.7 l 0.7 -1.8 z"/>',
  sliders:
    '<path d="M 4 7 h 9"/><path d="M 17 7 h 3"/><circle cx="15" cy="7" r="2"/><path d="M 4 17 h 3"/><path d="M 11 17 h 9"/><circle cx="9" cy="17" r="2"/>',
  bell:
    '<path d="M 6.5 16.5 h 11 l -1.4 -2.1 V 10 a 4.1 4.1 0 1 0 -8.2 0 v 4.4 l -1.4 2.1 z"/><path d="M 10.2 19.2 a 2.1 2.1 0 0 0 3.6 0"/>',
  book:
    '<path d="M 4.5 5.5 A 2.5 2.5 0 0 1 7 3 h 11.5 v 16 H 7 a 2.5 2.5 0 0 0 -2.5 2.5 V 5.5 z"/><path d="M 4.5 18.5 A 2.5 2.5 0 0 1 7 16 h 11.5"/>',
  bowl:
    '<path d="M 4 11 h 16 c 0 4.5 -3.4 8 -8 8 s -8 -3.5 -8 -8 z"/><path d="M 7.5 19.5 h 9"/><path d="M 9.5 7.5 c 0 -1 0.8 -1.6 0.8 -2.6"/><path d="M 14.5 7.5 c 0 -1 0.8 -1.6 0.8 -2.6"/>',
  chef:
    '<path d="M 5 12 h 14 v 7 a 2 2 0 0 1 -2 2 H 7 a 2 2 0 0 1 -2 -2 v -7 z"/><path d="M 3.5 12 h 17"/><path d="M 9 8 V 6.5 a 1.5 1.5 0 0 1 3 0 V 8"/><path d="M 12.5 8 V 5.5"/>',
  treat:
    '<path d="M 7 9 a 2 2 0 1 1 -2 3.2 A 2 2 0 0 1 7 9 z m 10 0 a 2 2 0 1 0 2 3.2 A 2 2 0 0 0 17 9 z"/><path d="M 8.5 11.2 h 7 v 1.8 h -7 z"/>',
  mix:
    '<circle cx="9" cy="12" r="4.5"/><circle cx="15" cy="12" r="4.5"/>',
  calendar:
    '<rect x="3.5" y="5" width="17" height="15.5" rx="2.5"/><path d="M 8 3.2 v 3.6 M 16 3.2 v 3.6 M 3.5 9.5 h 17"/>',
  wechat:
    '<path d="M 9.5 5.5 C 5.9 5.5 3 8 3 11.1 c 0 1.8 0.9 3.4 2.4 4.4 L 4.7 18 l 2.7 -1.4 c 0.7 0.2 1.4 0.3 2.1 0.3 c 3.6 0 6.5 -2.5 6.5 -5.8 S 13.1 5.5 9.5 5.5 z"/><path d="M 16 10.8 c 2.8 0.2 5 2.2 5 4.6 c 0 1.4 -0.7 2.6 -1.8 3.4 l 0.5 1.9 l -2.1 -1 c -0.5 0.1 -1.1 0.2 -1.6 0.2 c -2 0 -3.7 -1 -4.5 -2.5"/>',
  plus: '<path d="M 12 5 v 14 M 5 12 h 14"/>',
  edit:
    '<path d="M 4 20 h 4.2 L 18.7 9.5 a 2.1 2.1 0 0 0 -3 -3 L 5.2 17 L 4 20 z"/><path d="M 14.2 7.8 l 3 3"/>',
  trash:
    '<path d="M 4.5 7 h 15"/><path d="M 9.5 4 h 5"/><path d="M 6.5 7 l 1 12.5 a 1.5 1.5 0 0 0 1.5 1.5 h 6 a 1.5 1.5 0 0 0 1.5 -1.5 L 17.5 7"/>',
  check: '<path d="M 5 12.5 l 4.5 4.5 L 19 7.5"/>',
  undo:
    '<path d="M 9 14 L 4 9 l 5 -5"/><path d="M 4 9 h 10.5 a 5.5 5.5 0 0 1 0 11 H 11"/>',
  chevron: '<path d="M 9 6 l 6 6 l -6 6"/>',
  target:
    '<circle cx="12" cy="12" r="8.5"/><circle cx="12" cy="12" r="4.5"/><circle cx="12" cy="12" r="1.2"/>',
  pause: '<path d="M 9 6.5 v 11 M 15 6.5 v 11"/>',
  play: '<path d="M 7.5 5.5 l 10 6.5 l -10 6.5 V 5.5 z"/>',
}

function resolveIconBody(name: SynergyIconName, color: string): string {
  if (name === 'alert') {
    return `<circle cx="12" cy="12" r="9"/><path d="M 12 7.5 v 5.5"/><circle cx="12" cy="16.5" r="0.6" fill="${color}"/>`
  }
  return STATIC_PATHS[name] || ''
}

const sizeStyle = computed(() =>
  typeof props.size === 'number' ? `${props.size}rpx` : String(props.size),
)

const src = computed(() => {
  const body = resolveIconBody(props.name, props.color)
  if (!body) return ''
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="${props.color}" stroke-width="${props.strokeWidth}" stroke-linecap="round" stroke-linejoin="round">${body}</svg>`
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`
})
</script>

<style scoped>
.synergy-icon {
  display: inline-block;
  flex-shrink: 0;
  vertical-align: middle;
}
</style>
