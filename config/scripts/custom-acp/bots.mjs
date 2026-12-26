import assert from 'node:assert/strict'
import { BOT_SET_HANDLERS } from '../../../src/cli/bots/bot-set'
import { BotCreate, BotUpdate } from '../../../src/shared/rpc-contract/bots-lifecycle-params'
import { newBotRecord } from '../../../src/main/bots/create/bot-new-record'
import { syncCustomAcpAgents } from '../../../src/main/acp/custom/custom-acp-agent-registry'
import { BotSchema } from '../../../src/shared/bot-types'
import { mergeBotAgentSetup } from '../../../src/shared/bots/settings/bot-agent-setup'
import {
  botAgentChoices,
  hostNewChatAgents
} from '../../../src/shared/bots/settings/bot-agent-choices'

const agent = 'custom-acp-one'
const row = { id: agent, name: 'One', command: 'fixture' }
const model = {
  state: 'settled',
  rows: [],
  detection: { detectedIds: [] },
  customAgents: [{ agent }, { agent: 'custom-acp-two', missing: true }]
}
assert.deepEqual(botAgentChoices(model), [agent])
assert.deepEqual(hostNewChatAgents(model), [{ agent }])
syncCustomAcpAgents([row])
const create = () =>
  newBotRecord(
    BotCreate.parse({
      name: 'Archivist',
      agent,
      launch: { model: 'model-a' },
      permissionMode: 'ask'
    }),
    1
  )
const bot = BotSchema.parse({
  ...create(),
  folder: 'archive',
  folderWorkspaceId: 'home-a',
  chatAgent: agent,
  chatSessionId: 'old-chat'
})
const saved = JSON.stringify(bot)
const client = {
  isRemote: true,
  async call(method, params) {
    if (method === 'bots.list') {
      return { result: { bots: [bot] } }
    }
    assert.equal(method, 'bots.update')
    const edit = BotUpdate.parse(params).updates.setupEdit
    assert.deepEqual(edit, { agent, model: 'model-b', effort: 'high' })
    assert(edit)
    const result = mergeBotAgentSetup(bot, edit)
    assert(result.ok)
    assert.deepEqual(result.setup.launch, { model: 'model-b', options: { effort: 'high' } })
    return { result: { bot: { ...bot, ...result.setup } } }
  }
}
await BOT_SET_HANDLERS['bot set']({
  client,
  flags: new Map([
    ['agent', agent],
    ['bot', 'Archivist'],
    ['model', 'model-b'],
    ['effort', 'high']
  ]),
  json: false
})
for (const entries of [[{ ...row, disabled: true }], []]) {
  syncCustomAcpAgents(entries)
  assert.throws(create, /missing or disabled/)
  const old = BotSchema.parse(JSON.parse(saved))
  assert.equal(old.chatSessionId, 'old-chat')
  assert.equal(old.chatAgent, agent)
  assert.equal(old.launch?.model, 'model-a')
}
assert.equal(newBotRecord(BotCreate.parse({ name: 'Builtin', agent: 'codex' }), 1).agent, 'codex')
console.log(
  'PASS bot choices, CLI setup edit with simulated RPC, disabled/deleted history and built-in creation'
)
