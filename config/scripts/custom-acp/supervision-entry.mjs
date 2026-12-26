import { randomUUID } from 'node:crypto'
import assert from 'node:assert/strict'
import { ORCHESTRATION_DISPATCH_HANDLER } from '../../../src/cli/orchestration/dispatches/dispatch-handlers'
import { DispatchParams } from '../../../src/shared/rpc-contract/orchestration/orchestration-params'
import { folderWorkspaceKey } from '../../../src/shared/workspace/identity/workspace-scope'
import { setStructuredAgentSessionHost } from '../../../src/main/native-chat/agent-session-wire/host/structured-agent-session-registry'
import { OrchestrationDb } from '../../../src/main/runtime/orchestration/db/orchestration-db'
import { syncCustomAcpAgents } from '../../../src/main/acp/custom/custom-acp-agent-registry'
import { superviseBotTask } from '../../../src/main/runtime/rpc/methods/orchestration/runs/supervise-bot-task'
const db = new OrchestrationDb(':memory:')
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
  getNestedWorkerMaxDepth: () => 4,
  getOrchestrationDb: () => db,
  bots: { assertEnabled() {}, list: () => [bot] },
  ensureStructuredAgentSessionHost: async () => {}
}
const task = db.tasks.createTask({ runId: 'run_legacy_local', spec: 'Read build log' }).id
const creator = { kind: 'session', orcaSessionId: randomUUID() }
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
    const result = await superviseBotTask({
      runtime,
      task: params.task,
      session,
      action: params.supervision,
      review: params.review,
      creator
    })
    row = result.supervision
    return { ok: true, result }
  }
}
async function command(supervision, review) {
  const flags = new Map(
    Object.entries({
      task,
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
try {
  const profile = { id: agent, name: 'One', command: 'fixture' }
  syncCustomAcpAgents([{ ...profile, disabled: true }])
  await assert.rejects(command('start'), /disabled or removed/)
  syncCustomAcpAgents([profile])
  assert.equal((await command('start')).state, 'running')
  await command('start')
  assert.equal(sends, 1)
  syncCustomAcpAgents([])
  assert.equal((await command('status')).turn, 'proof')
  assert.equal(row.state, 'review')
  assert.equal(db.tasks.getTask(task).status, 'dispatched')
  assert.equal((await command('accept', 'Checked build log independently')).state, 'accepted')
  console.log(
    'PASS CLI to supervision service with simulated session host, removal and journal evidence'
  )
} finally {
  setStructuredAgentSessionHost(null)
  db.close()
}
