import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { ensureCliAppEnvironment } from '../../../src/cli/runtime/profile/cli-app-environment'
import {
  createPluginWorkerApiTables,
  createPluginWorkerOrcaApi
} from '../../../src/shared/plugins/workers/plugin-worker-orca-api'
import { executePluginHostCallRequest } from '../../../src/main/plugins/workers/host-api/plugin-host-call-adapter'
import { PluginAcpLifetime } from '../../../src/main/plugins/contributions/plugin-acp-lifetime'
import { createPluginHostCallScope } from '../../../src/main/plugins/runtime/plugin-service-host-call'
import { notifyPluginRemoved } from '../../../src/main/plugins/installation/plugin-removal-events'
import {
  customAcpLaunchSpecFor,
  syncCustomAcpAgents
} from '../../../src/main/acp/custom/custom-acp-agent-registry'
ensureCliAppEnvironment(resolve('package.json'))
const acp = new PluginAcpLifetime()
const owner = 'fixture.archivist'
const peer = 'fixture.second'
const profile = {
  key: 'one',
  name: 'One',
  command: process.execPath,
  args: [resolve('config/scripts/custom-acp/adapter.mjs'), '1', 'supervised'],
  permission: 'ask'
}
const target = { key: profile.key }
const prompts = []
let active = true
let consent = async () => 'allowed'
const audit = []
function worker(
  pluginKey = owner,
  { dev = true, surface = 'worker', grantedCapabilities = ['agent:launch'], headless = false } = {}
) {
  const plugin = { pluginKey, rootDir: process.cwd(), manifest: { name: pluginKey }, isDev: dev }
  const scope = createPluginHostCallScope(plugin, () => (active ? plugin : null))
  return createPluginWorkerOrcaApi({
    tables: createPluginWorkerApiTables(),
    allowProposed: dev,
    grantedCapabilities,
    hostCall: async (method, params) => {
      const answer = await executePluginHostCallRequest({
        pluginKey,
        surface,
        request: { method, params },
        resolvePolicy: () => ({
          allowProposed: dev,
          scope: { ...scope, acp },
          grantedCapabilities,
          audit: { record: async (event) => audit.push(event) },
          services: headless
            ? {}
            : {
                confirm: async (id, question) => {
                  assert.equal(id, pluginKey)
                  prompts.push(question)
                  return consent()
                }
              }
        })
      })
      if (!answer.ok) {
        throw new Error(`${answer.code} ${answer.error}`)
      }
      return answer.value
    },
    log() {},
    postToPanels() {}
  }).host
}
const api = worker()
try {
  assert(api.has('acp.register'))
  assert(!worker(owner, { dev: false }).has('acp.register'))
  for (const options of [
    { dev: false },
    { surface: 'panel' },
    { grantedCapabilities: [] },
    { headless: true }
  ]) {
    await assert.rejects(worker(owner, options).call('acp.register', profile))
  }
  await assert.rejects(
    api.call('acp.register', { ...profile, permission: 'full-access' }),
    /invalid_params/
  )
  await assert.rejects(
    api.call('acp.register', { ...profile, id: 'custom-acp-user' }),
    /invalid_params/
  )
  assert.equal(prompts.length, 0)
  consent = async () => {
    notifyPluginRemoved(owner)
    return 'allowed'
  }
  await assert.rejects(api.call('acp.register', profile), /expired/)
  assert.deepEqual(await api.call('acp.list', {}), [])
  consent = async () => 'allowed'
  const first = await api.call('acp.register', profile)
  assert.equal(prompts[0].argv, JSON.stringify([profile.command, ...profile.args]))
  assert.equal(customAcpLaunchSpecFor(first.id).command, profile.command)
  assert.deepEqual(await worker(peer).call('acp.list', {}), [])
  await assert.rejects(worker(peer).call('acp.unregister', target))
  await assert.rejects(api.call('acp.register', profile), /conflict/)
  const evidence = await api.call('acp.probe', target)
  assert.deepEqual(evidence, { protocolVersion: 1, load: true, resume: false, role: true })
  consent = async () => 'cancelled'
  const changed = { ...profile, args: profile.args.slice(0, 1) }
  await assert.rejects(api.call('acp.update', changed), /cancelled/)
  assert.deepEqual(customAcpLaunchSpecFor(first.id).args({}), profile.args)
  consent = async () => 'allowed'
  await api.call('acp.update', changed)
  assert.equal((await api.call('acp.probe', target)).role, false)
  await api.call('acp.disable', target)
  assert.equal(customAcpLaunchSpecFor(first.id), null)
  await assert.rejects(api.call('acp.probe', target))
  await api.call('acp.enable', target)
  assert.equal((await api.call('acp.list', {}))[0].id, first.id)
  consent = async () => {
    active = false
    return 'allowed'
  }
  await assert.rejects(api.call('acp.update', profile), /consent_required/)
  acp.prune()
  assert.equal(customAcpLaunchSpecFor(first.id), null)
  active = true
  consent = async () => 'allowed'
  assert.equal((await api.call('acp.register', profile)).id, first.id)
  notifyPluginRemoved(owner)
  assert.equal(customAcpLaunchSpecFor(first.id), null)
  syncCustomAcpAgents([{ id: first.id, name: 'Local', command: 'user-command' }])
  await assert.rejects(api.call('acp.register', profile), /conflict/)
  assert.equal(customAcpLaunchSpecFor(first.id).command, 'user-command')
  syncCustomAcpAgents([])
  await api.call('acp.register', profile)
  await api.call('acp.unregister', target)
  assert.deepEqual(await api.call('acp.list', {}), [])
  assert(!JSON.stringify(audit).includes(process.execPath))
  console.log(
    'PASS proposed worker API, strict capabilities, owner isolation, confirmation, update, executable probe, revoke, restore and local collision'
  )
} finally {
  acp.dispose()
  syncCustomAcpAgents([])
}
