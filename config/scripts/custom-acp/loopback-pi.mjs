import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { randomUUID } from 'node:crypto'
import assert from 'node:assert/strict'
import { ensureCliAppEnvironment } from '../../../src/cli/runtime/profile/cli-app-environment'
import { createAcpAgentConnection } from '../../../src/main/acp/process/acp-agent-connection'
import { loopbackProfile } from './loopback-profile.mjs'
import { AcpStructuredOptions } from '../../../src/main/acp/options/acp-structured-options'
import { AcpStructuredLane } from '../../../src/main/acp/journal/acp-structured-lane'
import { initializeAcpStructuredSession } from '../../../src/main/acp/session/start/acp-structured-handshake'
import {
  customAcpLaunchSpecFor,
  syncCustomAcpAgents
} from '../../../src/main/acp/custom/custom-acp-agent-registry'
import { loopbackModel, model, fakeKey } from './loopback-model.mjs'
ensureCliAppEnvironment(resolve('package.json'))
assert(process.argv[2], 'Supply the isolated npm prefix containing pi-acp and pi')
const mock = await loopbackModel()
const home = await mkdtemp(join(tmpdir(), 'orca-local-pi-'))
const cwd = join(home, 'work')
const proof = randomUUID()
const id = 'custom-acp-loopback'
async function run(api) {
  const profile = await loopbackProfile(home, process.argv[2], api, mock, id)
  const offset = mock.calls.length
  syncCustomAcpAgents([profile])
  const spec = customAcpLaunchSpecFor(id)
  assert(spec)
  const child = createAcpAgentConnection(
    {
      command: spec.command,
      args: spec.args({ fullAccess: false, pluginDirs: [] }),
      env: spec.env,
      envToDelete: Object.keys(process.env).filter((key) => !Object.hasOwn(profile.env, key)),
      cwd
    },
    { peer: { requestTimeoutMs: 20000 } }
  )
  const updates = []
  child.subscribe((e) => {
    if (e.kind === 'known') {
      updates.push(e.notification.update)
    }
  })
  const turn = async (text) => {
    updates.length = 0
    const result = await child.prompt([{ type: 'text', text }])
    assert.equal(result.stopReason, 'end_turn')
    return { output: output() }
  }
  const output = () =>
    updates
      .filter((u) => u.sessionUpdate === 'agent_message_chunk')
      .map((u) => u.content.text)
      .join('')

  let lane
  const clear = () => {
    lane?.dispose()
    lane = undefined
  }
  try {
    await child.spawned
    const sessionId = randomUUID()
    const state = {
      ended: false,
      closeRequested: false,
      journalClosed: null,
      connection: child,
      spec
    }
    const faults = []
    const fail = (error) => faults.push(error)
    await initializeAcpStructuredSession({
      acquire: { identity: { sessionId }, fence: 1, permissionMode: 'own' },
      signal: new AbortController().signal,
      deps: { now: Date.now },
      launch: { spec, cwd, env: profile.env },
      connection: child,
      options: new AcpStructuredOptions(),
      prompts: { withdrawAll() {}, withdrawPrompt() {} },
      child: state,
      abandoned: () => false,
      lanes: {
        create(providerSessionId) {
          lane = new AcpStructuredLane({
            sessionId,
            providerSessionId,
            agent: spec.agent,
            agentName: profile.name,
            generation: randomUUID(),
            dialect: spec.dialect,
            sink: { tryAppendTransition: () => ({ accepted: true }) },
            logger: { warn() {}, error: fail },
            onFailed: fail,
            onInputAccepted() {}
          })
          return lane
        },
        clear,
        finishLoad: () => null
      },
      onSettled() {},
      onSessionLost: fail,
      poisoned: new Set()
    })
    mock.steps.push({ read: true }, { text: 'proof acknowledged' })
    updates.length = 0
    state.turns.dispatch(
      {
        clientMessageId: randomUUID(),
        requestedAt: Date.now(),
        prompt: [{ type: 'text', text: 'Read proof.txt and report the result.' }]
      },
      'cancel'
    )
    await state.turns.whenIdle()
    assert.deepEqual(faults, [])
    const [start, follow] = mock.calls.slice(offset)
    assert.equal(output(), 'proof acknowledged')
    assert.equal(start.body.stream, true)
    assert.equal(start.path, api === 'openai-responses' ? '/v1/responses' : '/v1/chat/completions')
    assert(!JSON.stringify(start.body).includes(proof))
    const returned =
      api === 'openai-responses'
        ? follow.body.input.find(
            (item) => item.type === 'function_call_output' && item.call_id === start.id
          )
        : follow.body.messages.find(
            (item) => item.role === 'tool' && item.tool_call_id === start.id
          )
    assert(JSON.stringify(returned ?? null).includes(proof))
    assert(updates.some((u) => u.sessionUpdate === 'tool_call'))
    mock.steps.push({ text: 'second turn' })
    assert.equal((await turn('Continue.')).output, 'second turn')
    assert(JSON.stringify(mock.calls.at(-1).body).includes('proof acknowledged'))
    console.log('PASS SSE, tool result and multi-turn', api)
    for (const step of [{ status: 429 }, { status: 503 }, { stall: true }]) {
      const count = mock.calls.length
      mock.steps.push(step)
      await assert.rejects(turn('Test failure'), (error) => {
        console.log('refusal', error.message.slice(0, 125))
        return step.stall
          ? /timeout|timed out|aborted/i.test(error.message)
          : error.message.includes(String(step.status))
      })
      assert.equal(mock.calls.length, count + 1)
      mock.steps.push({ text: 'recovered' })
      assert.equal((await turn('Recover')).output, 'recovered')
      if (step.stall) {
        assert.equal(mock.calls[count].aborted, true)
      }
    }
    assert.deepEqual(faults, [])
    assert.equal(mock.calls.length - offset, 9)
    assert.equal(mock.steps.length, 0)
    console.log('PASS 429, 503, timeout and same-session recovery (9 requests)', api)
  } finally {
    clear()
    await child.close()
    syncCustomAcpAgents([])
  }
}
try {
  const headers = { Authorization: `Bearer ${fakeKey}`, 'Content-Type': 'application/json' }
  const url = `${mock.baseUrl}/models`
  assert.equal((await fetch(url)).status, 401)
  const list = await (await fetch(url, { headers })).json()
  assert.deepEqual(
    list.data.map((item) => item.id),
    [model]
  )
  for (const path of ['/chat/completions', '/responses']) {
    mock.steps.push({ text: 'hello' })
    const res = await fetch(mock.baseUrl + path, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        model,
        stream: false,
        ...(path === '/responses'
          ? { input: 'hi' }
          : { messages: [{ role: 'user', content: 'hi' }] })
      })
    })
    const body = await res.json()
    assert.equal(
      path === '/responses' ? body.output[0].content[0].text : body.choices[0].message.content,
      'hello'
    )
  }
  console.log('PASS auth, models and non-streaming JSON')
  await mkdir(cwd)
  await writeFile(join(cwd, 'proof.txt'), proof)
  for (const api of ['openai-completions', 'openai-responses']) {
    await run(api)
  }
} finally {
  await mock.close()
  await rm(home, { recursive: true, force: true })
}
