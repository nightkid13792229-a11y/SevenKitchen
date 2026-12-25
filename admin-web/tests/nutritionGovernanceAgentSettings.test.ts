import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'

const root = join(import.meta.dirname, '..')

test('AgentConfig settings drawer emits the current form payload on test', () => {
  const drawerSource = readFileSync(
    join(root, 'src/views/AgentConfig/components/AgentSettingsDrawer.vue'),
    'utf8'
  )

  assert.match(drawerSource, /emit\('test', buildPayload\(\)\)/)
  assert.doesNotMatch(drawerSource, /\$emit\('test'\)/)
  assert.match(drawerSource, /复核模型/)
  assert.match(drawerSource, /form\.reviewModel/)
  assert.match(drawerSource, /deepseek-v4-pro/)
  assert.match(drawerSource, /reviewModel:\s*form\.reviewModel\.trim\(\)/)
})

test('AgentConfig page delegates connection testing to nutritionGovernanceApi with purpose', () => {
  const pageSource = readFileSync(
    join(root, 'src/views/AgentConfig/index.vue'),
    'utf8'
  )

  const handlerStart = pageSource.indexOf('async function handleTest(')
  assert.notEqual(handlerStart, -1)

  const handlerEnd = pageSource.indexOf('\nonMounted(', handlerStart + 1)
  const handlerSource = pageSource.slice(
    handlerStart,
    handlerEnd === -1 ? undefined : handlerEnd
  )

  assert.match(handlerSource, /nutritionGovernanceApi\.testAgentSettings\(drawerPurpose\.value\)/)
})
