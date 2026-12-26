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

test('AgentConfig page saves the current payload before calling testAgentSettings', () => {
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

  assert.match(handlerSource, /payload:\s*UpdateAgentProviderSettingsPayload/)
  const saveIdx = handlerSource.indexOf(
    'updateAgentSettings(payload, drawerPurpose.value)'
  )
  const testIdx = handlerSource.indexOf('testAgentSettings(drawerPurpose.value)')
  assert.notEqual(saveIdx, -1, 'handleTest must save unsaved settings first')
  assert.notEqual(testIdx, -1, 'handleTest must call testAgentSettings')
  assert.ok(saveIdx < testIdx, 'settings must be saved before the connection test runs')
})
