import { loopbackProfile } from './loopback-profile.mjs'
import { loopbackModel } from './loopback-model.mjs'
import { randomUUID } from 'node:crypto'
import assert from 'node:assert/strict'
import { ORCHESTRATION_DISPATCH_HANDLER } from '../../../src/cli/orchestration/dispatches/dispatch-handlers'
import { DispatchParams } from '../../../src/shared/rpc-contract/orchestration/orchestration-params'
import { folderWorkspaceKey } from '../../../src/shared/workspace/identity/workspace-scope'
import { setStructuredAgentSessionHost } from '../../../src/main/native-chat/agent-session-wire/host/structured-agent-session-registry'
import { OrchestrationDb } from '../../../src/main/runtime/orchestration/db/orchestration-db'
import { ensureCliAppEnvironment } from '../../../src/cli/runtime/profile/cli-app-environment'
import { createAcpAgentConnection } from '../../../src/main/acp/process/acp-agent-connection'
import { acpLaunchInstructions } from '../../../src/main/acp/launch/acp-instructions'
import { acpSessionMetaRefused } from '../../../src/main/acp/launch/acp-session-meta'
import {
  customAcpLaunchSpecFor,
  syncCustomAcpAgents
} from '../../../src/main/acp/custom/custom-acp-agent-registry'
import { ORCHESTRATION_DISPATCH_METHODS } from '../../../src/main/runtime/rpc/methods/orchestration/runs/dispatch-methods'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
const dir = mkdtempSync(join(tmpdir(), 'orca-supervision-'))
ensureCliAppEnvironment(join(process.cwd(), 'package.json'))
let db = new OrchestrationDb(join(dir, 'tasks.db'))
const session = randomUUID()
const agent = 'custom-acp-one'
const bot = { id: 'bot', agent, folderWorkspaceId: 'home', chatSessionId: session }
const record = {
  sessionId: session,
  provider: agent,
  providerHandleChain: [],
  currentFence: 1,
  location: { executionHostId: 'local', workspaceId: folderWorkspaceKey('home') }
}
const runtime = {
  getExternalConversationSeam: () => null,
  orchestrationSenderNames: { snapshotOf: () => ({ name: 'Manager' }) },
  getNestedWorkerMaxDepth: () => 4,
  getOrchestrationDb: () => db,
  bots: { assertEnabled() {}, list: () => [bot] },
  ensureStructuredAgentSessionHost: async () => {}
}
const creator = { orcaSessionId: randomUUID() }
const orchestrationCaller = {
  ...creator,
  sessionId: creator.orcaSessionId,
  workspaceId: 'home',
  terminalHandle: null,
  paneKey: null,
  address: `orca_session_id:${creator.orcaSessionId}`
}
const run = db.runs.createRun({
  objective: 'Test',
  coordinatorOrcaSessionId: creator.orcaSessionId,
  coordinatorHandle: null,
  coordinatorPaneKey: null
}).id
let task = db.tasks.createTask({ runId: run, spec: 'Read build log' }).id
let role = false
async function prompt(blocks) {
  const spec = customAcpLaunchSpecFor(agent)
  const child = createAcpAgentConnection({
    command: spec.command,
    args: spec.args({ fullAccess: false, pluginDirs: [] }),
    cwd: dir,
    env: spec.env,
    envToDelete: Object.keys(process.env).filter((key) => !Object.hasOwn(spec.env, key))
  })
  try {
    await child.spawned
    const launch = {
      spec,
      ...(await acpLaunchInstructions(spec, dir, {
        cwd: dir,
        env: {},
        text: 'You are Archivist',
        sessionId: session
      }))
    }
    const initialized = await child.initialize()
    acpSessionMetaRefused(launch, initialized, 'Archivist')
    await child.start({ cwd: dir, mcpServers: [], _meta: launch.sessionMeta })
    assert.equal((await child.prompt(blocks)).stopReason, 'end_turn')
  } finally {
    await child.close()
  }
}
let sends = 0
let clientMessageId
setStructuredAgentSessionHost({
  deps: {
    store: {
      getConversation: (id) => (id === session ? record : null),
      listConversations: () => [record]
    }
  },
  send: async (_, request) => {
    request.beforeRun()
    request.admitting()
    if (record.provider === agent) {
      try {
        await prompt(request.body.blocks)
      } catch (error) {
        if (role || !error.message.includes('systemPrompt.append=true')) {
          throw error
        }
        return { ok: false, refusal: { message: error.message } }
      }
    }
    sends++
    clientMessageId = request.envelope.clientOperationId
    assert.match(JSON.stringify(request), /Read build log/)
    return { ok: true, value: { clientMessageId, submission: { dispatchState: 'pending' } } }
  },
  currentWork: async () => null,
  journalReads: async () => ({
    queue: async () => ({ kind: 'get', card: null }),
    operationWindow: async () => ({
      snapshot: {
        submissions: [{ clientMessageId, dispatchState: 'accepted', providerItemId: 'u' }],
        items: [
          {
            itemId: 'proof',
            body: { kind: 'turn', state: 'completed', outcome: 'success', userItemId: 'u' }
          }
        ]
      }
    })
  })
})
let row
const client = {
  call: async (method, raw) => {
    assert.equal(method, 'orchestration.dispatch')
    const params = DispatchParams.parse(raw)
    assert.equal(params.to, `orca_session_id:${session}`)
    const result = await ORCHESTRATION_DISPATCH_METHODS[0].handler(params, {
      runtime,
      orchestrationCaller
    })
    row = result.supervision
    return { ok: true, result }
  }
}
async function command(supervision, review) {
  const flags = new Map(
    Object.entries({
      task,
      run,
      supervision,
      from: `orca_session_id:${creator.orcaSessionId}`,
      to: `orca_session_id:${session}`,
      ...(review ? { review } : {})
    })
  )
  await ORCHESTRATION_DISPATCH_HANDLER['orchestration dispatch']({
    flags,
    client,
    cwd: process.cwd(),
    json: true
  })
  return row
}
async function verify() {
  const mock = process.argv[2] ? await loopbackModel() : null
  try {
    const args = [join(process.cwd(), 'config/scripts/custom-acp/adapter.mjs'), '1']
    const profile = mock
      ? await loopbackProfile(dir, process.argv[2], 'openai-completions', mock, agent)
      : {
          id: agent,
          name: 'One',
          command: process.execPath,
          args: [...args, 'no-role'],
          env: { ORCA_FIXTURE_PROFILE: 'one' }
        }
    syncCustomAcpAgents([{ ...profile, disabled: true }])
    await assert.rejects(command('start'), /disabled or removed/)
    syncCustomAcpAgents([profile])
    assert.equal((await command('start')).state, 'failed')
    assert.match(row.result, /systemPrompt.append=true/)
    assert.equal(sends, 0)
    if (mock) {
      db.close()
      db = new OrchestrationDb(join(dir, 'tasks.db'))
      assert.equal((await command('status')).state, 'failed')
      assert.match(row.result, /systemPrompt.append=true/)
      assert.deepEqual(mock.requests, [])
      console.log(
        'PASS real pi-acp refused Archivist role, persisted failed after reopen, zero HTTP requests'
      )
      return
    }
    role = true
    syncCustomAcpAgents([{ ...profile, args: [...args, 'supervised'] }])
    task = db.tasks.createTask({ runId: run, spec: 'Read build log' }).id
    const dependent = db.tasks.createTask({
      runId: run,
      spec: 'Read build log independently',
      deps: [task]
    }).id
    assert.equal((await command('start')).state, 'running')
    db.close()
    db = new OrchestrationDb(join(dir, 'tasks.db'))
    await command('start')
    assert.equal(sends, 1)
    syncCustomAcpAgents([])
    assert.equal((await command('status')).turn, 'proof')
    assert.equal(row.state, 'review')
    assert.equal(db.tasks.getTask(task).status, 'dispatched')
    assert.equal((await command('accept', 'Checked build log independently')).state, 'accepted')
    task = dependent
    bot.agent = 'codex'
    record.provider = 'codex'
    assert.equal((await command('start')).state, 'running')
    assert.equal((await command('cancel')).state, 'cancelled')
    assert.equal(sends, 2)
    console.log(
      'PASS CLI, RPC, SQLite worker, simulated chat host, stdio role refusal and task, restart, removal, mock Codex dependent'
    )
  } finally {
    await mock?.close()
    setStructuredAgentSessionHost(null)
    db.close()
    rmSync(dir, { recursive: true, force: true })
  }
}
const deadline = setTimeout(() => {
  throw new Error('Supervision did not finish')
}, 45000)
void verify().finally(() => clearTimeout(deadline))
