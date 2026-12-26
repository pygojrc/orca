import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { ensureCliAppEnvironment } from '../../../src/cli/runtime/profile/cli-app-environment'
import { createAcpAgentConnection } from '../../../src/main/acp/process/acp-agent-connection'
import {
  customAcpLaunchSpecFor,
  syncCustomAcpAgents
} from '../../../src/main/acp/custom/custom-acp-agent-registry'

ensureCliAppEnvironment(resolve('package.json'))
const rows = ['one', 'two'].map((name) => ({
  name,
  id: `custom-acp-${name}`,
  command: process.execPath,
  args: [resolve('config/scripts/custom-acp/adapter.mjs')],
  env: { ORCA_FIXTURE_PROFILE: name }
}))
const open = async (row: (typeof rows)[number], sessionId?: string) => {
  const spec = customAcpLaunchSpecFor(row.id)
  assert(spec?.launchGate)
  const child = createAcpAgentConnection({
    command: spec.command,
    args: spec.args({ fullAccess: false, pluginDirs: [] }),
    env: spec.env
  })
  spec.launchGate.retain(child)
  await child.spawned
  const started = await child.start({ cwd: process.cwd(), mcpServers: [], sessionId })
  assert.equal(started.kind, sessionId ? 'load' : 'new')
  assert.equal(started.sessionId, row.name)
  return child
}
const send = async (child: Awaited<ReturnType<typeof open>>) => {
  assert.equal((await child.prompt([{ type: 'text', text: 'hello' }])).stopReason, 'end_turn')
}
try {
  syncCustomAcpAgents(rows)
  const [one, two] = await Promise.all(rows.map((row) => open(row)))
  await Promise.all([send(one), send(two)])
  syncCustomAcpAgents([...rows, rows[0]])
  await send(one)
  const exited = Promise.withResolvers<void>()
  one.onExit(() => exited.resolve())
  const gate = customAcpLaunchSpecFor(rows[0].id)?.launchGate
  assert(gate)
  const pending = gate.enter(undefined)
  syncCustomAcpAgents([rows[1]])
  assert(pending.signal.aborted)
  pending.leave()
  await exited.promise
  assert(one.exited)
  await send(two)
  syncCustomAcpAgents(rows)
  const resumed = await open(rows[0], 'one')
  await send(resumed)
  assert(await resumed.close())
  assert(await two.close())
  console.log(
    'PASS concurrent profiles, duplicate registration, cancellation, removal, isolation, load and prompt'
  )
} finally {
  syncCustomAcpAgents([])
}
