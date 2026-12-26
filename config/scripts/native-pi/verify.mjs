import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdir, writeFile, readFile } from 'node:fs/promises'
import { resolve, join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { loopbackModel, model, fakeKey } from './loopback-model.mjs'
import { ensureCliAppEnvironment } from '../../../src/cli/runtime/profile/cli-app-environment'
import { STRUCTURED_AGENT_RUNTIME_REGISTRATIONS } from '../../../src/main/runtime/agent-session/installation/structured-agent-runtime-registrations'
import { preparePiKind } from '../../../src/main/ipc/pty/host-env/pi-agent'
import { getAgentResumeArgv } from '../../../src/shared/agent-launch/startup/agent-resume-argv'
import { buildBotPreamble } from '../../../src/main/bots/turns/bot-preamble'
import { buildNewTabAgentMenuRows } from '../../../src/shared/agent-launch/picker/agent-launch-picker-rows'
import { botAgentChoices } from '../../../src/shared/bots/settings/bot-agent-choices'
import { isBotAgent } from '../../../src/shared/bot-types'
ensureCliAppEnvironment(resolve('package.json'))
const home = process.env.HOME
assert(process.env.ORCA_PI_FIXTURE_HOME === home && home.startsWith('/tmp/orca-pi-'))
const mock = await loopbackModel()
const pi = resolve(process.argv[2], 'node_modules/.bin/pi')
const settings = { agentCmdOverrides: { pi, 'pi-001': `${pi} --no-skills` } }
const logger = { warn: console.warn, error: console.error, info() {}, debug() {} }
const markers = []
function choices(disabledTuiAgents) {
  const agents = ['pi', 'pi-001']
  const rows = buildNewTabAgentMenuRows({
    settings: { disabledTuiAgents },
    detectedOnHost: agents,
    chatAgents: agents,
    hostChatAnswer: () => 'yes',
    chatProgram: () => 'available',
    includeChatOnlyInstalled: true
  })
  return botAgentChoices(
    { state: 'settled', rows, detection: { detectedIds: agents } },
    undefined,
    true
  )
}
async function prepareProfile(registration, api, bot) {
  const agent = registration.definition.agent
  assert(isBotAgent(agent))
  const accountHome = await registration.resolveAccountHome({ launchEnv: {} })
  assert.equal(accountHome.path, join(home, `.${agent}`, 'agent'))
  const cwd = join(home, randomUUID())
  await mkdir(cwd)
  await mkdir(accountHome.path, { recursive: true })
  const env = {
    HOME: home,
    PATH: process.env.PATH,
    PI_OFFLINE: '1',
    PI_SKIP_VERSION_CHECK: '1',
    ORCA_TEST_PORT: String(mock.port),
    NODE_OPTIONS: `--require=${resolve('config/scripts/native-pi/loopback-only.cjs')}`
  }
  const program = await registration.chatProgram.resolve(env, settings)
  assert.deepEqual(program.prefixArgs, agent === 'pi' ? [] : ['--no-skills'])
  await writeFile(
    join(accountHome.path, 'models.json'),
    JSON.stringify({
      providers: {
        fixture: { baseUrl: mock.baseUrl, api, apiKey: fakeKey, models: [{ id: model }] }
      }
    })
  )
  await writeFile(
    join(accountHome.path, 'settings.json'),
    JSON.stringify({
      defaultProvider: 'fixture',
      defaultModel: model,
      quietStartup: true,
      retry: { enabled: false, provider: { maxRetries: 0, timeoutMs: 2000 } }
    })
  )
  if (!bot) {
    const shell = { PI_CODING_AGENT_DIR: join(home, '.pi', 'agent') }
    assert.equal(preparePiKind(shell, agent, agent), 'pi')
    assert.equal(shell.PI_CODING_AGENT_DIR, accountHome.path)
    const { probe } = registration.modelCatalog({
      environment: {
        resolveAgentEnvironment: async (id) => {
          assert.equal(id, agent)
          return env
        }
      },
      deps: { resolveAgentCommandSettings: () => settings }
    })
    const listing = await probe(accountHome)
    assert(listing.models.some((item) => item.id === `fixture/${model}`))
  }
  return { agent, accountHome, cwd, env }
}
async function run(registration, api, bot) {
  const { agent, accountHome, cwd, env } = await prepareProfile(registration, api, bot)
  const marker = randomUUID(),
    proof = randomUUID()
  await writeFile(join(cwd, 'proof.txt'), proof)
  const sessionId = randomUUID()
  const record = {
    provider: agent,
    sessionId,
    accountHome,
    providerHandleChain: [],
    location: { wslDistro: null, executionHostId: 'local', workspaceId: 'work' },
    launchDirectory: cwd
  }
  const file = join(cwd, 'record.json')
  let pid
  for (const fence of [1, 2]) {
    if (fence === 2) {
      Object.assign(record, JSON.parse(await readFile(file, 'utf8')))
    }
    const transitions = []
    const adapter = registration.createAdapter({
      deps: {
        logger,
        stateDirectory: home,
        resolveWorkspacePath: async () => cwd,
        resolveAgentCommandSettings: () => settings,
        resolveSessionInstructions: async (_record, _cwd, _linked, each) => {
          assert(each)
          if (!bot) {
            return null
          }
          return buildBotPreamble({ agent, name: 'Archivist', soul: marker, memory: null })
        }
      },
      environment: {
        resolveAgentEnvironment: async (id) => {
          assert.equal(id, agent)
          return env
        },
        resolveBaseEnvironment: async () => env
      },
      store: {
        selectWritableRecord: () => ({ kind: 'found' }),
        requireWritableRecord: () => record,
        updateRecord: async () => {}
      },
      host: () => null,
      deliverLifecycle() {},
      followUps: { onDispatchSettledLate() {} }
    })
    try {
      const base = { sessionId, fence }
      const input = {
        identity: {
          sessionId,
          agent,
          hostId: 'local',
          workspaceId: 'work',
          providerHandle: record.providerHandleChain.at(-1)?.handle ?? null
        },
        fence,
        spawnToken: randomUUID(),
        events: {
          appendItem() {},
          appendTombstone() {},
          publish() {},
          tryAppendTransition(t) {
            transitions.push(t)
            return { accepted: true }
          }
        }
      }
      const result = await adapter.acquire(input)
      await assert.rejects(adapter.acquire(input), /already owns a child/)
      assert.notEqual(result.process.pid, pid)
      pid = result.process.pid
      const { link } = await adapter.open({
        ...base,
        acquisitionGeneration: result.acquisitionGeneration,
        signal: new AbortController().signal
      })
      assert.equal(link.handle.agent, agent)
      assert.equal(link.handle.transport, 'jsonl-rpc')
      assert(link.handle.nativeId.startsWith(`${accountHome.path}/`))
      assert.deepEqual(
        getAgentResumeArgv(agent, {
          key: 'session_id',
          id: 'test',
          transcriptPath: link.handle.nativeId
        }),
        [agent, '--session', link.handle.nativeId]
      )
      assert.equal(link.origin, fence === 1 ? 'created' : 'resumed')
      if (fence === 2) {
        assert.equal(link.handle.nativeId, record.providerHandleChain[0].handle.nativeId)
      }
      record.providerHandleChain.push(link)
      await writeFile(file, JSON.stringify(record))
      const send = async (text, steps) => {
        const before = mock.calls.length
        transitions.length = 0
        mock.steps.push(...steps)
        const outcome = await adapter.dispatch({
          ...base,
          clientMessageId: randomUUID(),
          body: { kind: 'message', role: 'user', blocks: [{ type: 'text', text }] }
        })
        assert(['accepted', 'admitted'].includes(outcome.state))
        const ended = () =>
          transitions
            .flatMap((t) => t.steps)
            .find(
              (step) =>
                step.resolution?.kind === 'timeline-settlement' &&
                step.resolution.ending?.end?.state === 'completed'
            )?.resolution.ending.end.outcome
        for (let i = 0; i < 400 && !ended(); i++) {
          await sleep(35)
        }
        assert.equal(
          ended(),
          steps[0].status ? 'failure' : 'success',
          JSON.stringify(transitions).slice(-600)
        )
        const calls = mock.calls.slice(before)
        assert.equal(calls.length, steps.length)
        for (const { body } of calls) {
          const messages = body.messages ?? body.input
          const system =
            body.instructions ??
            messages.find((x) => ['system', 'developer'].includes(x.role))?.content
          assert(system?.length > 100)
          assert.equal(body.stream, true)
          assert.equal(system.split(marker).length, bot ? 2 : 1)

          assert(!JSON.stringify(messages.filter((m) => m.role === 'user')).includes(marker))
          for (const other of markers) {
            assert(!JSON.stringify(body).includes(other))
          }
        }
        return calls
      }
      if (fence === 1) {
        const [first, next] = await send('Read proof.txt', [
          { read: true },
          { text: 'verified-first' }
        ])
        assert(!JSON.stringify(first.body).includes(proof))
        const tool =
          next.body.input?.find(
            (item) => item.call_id === first.id && item.type === 'function_call_output'
          ) ??
          next.body.messages?.find((item) => item.tool_call_id === first.id && item.role === 'tool')
        assert(JSON.stringify(tool ?? null).includes(proof))
        if (!bot) {
          await send('Test error', [{ status: 503 }])
        }
        await send('Next', [{ text: 'verified-second' }])
      } else {
        const [resumed] = await send('Continue', [{ text: 'verified-resumed' }])
        assert(JSON.stringify(resumed.body).includes('verified-second'))
      }
    } finally {
      await adapter.closeAll()
    }
  }
  markers.push(marker)
  console.log('PASS', agent, api, bot ? 'Bot' : 'Chat', sessionId)
}
try {
  assert.deepEqual(choices([]), ['pi', 'pi-001'])
  assert.deepEqual(choices(['pi-001']), ['pi'])
  assert.deepEqual(choices(['pi']), ['pi-001'])
  for (const agent of ['pi', 'pi-001']) {
    const registration = STRUCTURED_AGENT_RUNTIME_REGISTRATIONS.find(
      (row) => row.definition.agent === agent
    )
    assert(registration)
    await run(registration, 'openai-completions', true)
    await run(registration, 'openai-responses', true)
    await run(registration, 'openai-completions', false)
    await run(registration, 'openai-responses', false)
  }
  assert.equal(mock.calls.length, 36)
  console.log('PASS picker, separate model probes, 36 model requests, 8 restored sessions')
} finally {
  await mock.close()
}
