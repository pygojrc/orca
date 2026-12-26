import { createHash } from 'node:crypto'
import { isAbsolute } from 'node:path'
import type { CustomAcpAgent } from '../../../../shared/agent-launch/custom-acp/custom-acp-agent'
import {
  listCustomAcpAgents,
  pluginAcpAgents,
  publishPluginAcp,
  withdrawPluginAcp
} from '../../../acp/custom/custom-acp-agent-registry'
import { acceptsCustomAcpRole } from '../../../acp/custom/custom-acp-launch-spec'
import type { PluginAcpRegistration } from '../../contributions/plugin-acp-lifetime'
import type { PluginHostMethodContext } from './plugin-host-method-bind'
import { PluginHostCallError } from './plugin-host-call-scope'

type Definition = { key: string; name: string; command: string; args: string[] }
function ownerOf(ctx: PluginHostMethodContext) {
  const { developmentRoot: root, acp } = ctx.scope
  if (!root || !acp) {
    throw new PluginHostCallError('unavailable', 'Development ACP host unavailable')
  }
  acp.assertOpen()
  ctx.scope.assertActive()
  if (ctx.scope.signal?.aborted) {
    throw new PluginHostCallError('cancelled', 'Worker stopped')
  }
  return { root, owner: ctx.pluginId, acp }
}
function target(ctx: PluginHostMethodContext, key: string) {
  const { root, owner, acp } = ownerOf(ctx)
  const digest = createHash('sha256')
    .update(JSON.stringify([owner, root, key]))
    .digest('hex')
    .slice(0, 36)
  const id = `custom-acp-plugin-${digest}` as const
  const row = acp.rows.get(id)
  if (row && (row.root !== root || row.owner !== owner || row.key !== key)) {
    throw new PluginHostCallError('conflict', 'ACP identifier reserved')
  }
  return { root, owner, acp, id, row }
}
function describe(row: PluginAcpRegistration) {
  return {
    id: row.agent.id,
    key: row.key,
    name: row.agent.name,
    enabled: row.enabled && pluginAcpAgents().includes(row.agent)
  }
}
async function approve(ctx: PluginHostMethodContext, action: string, agent: CustomAcpAgent) {
  const argv = JSON.stringify([agent.command, ...agent.args])
  if (!isAbsolute(agent.command) || agent.command !== agent.command.trim() || argv.length > 400) {
    throw new PluginHostCallError(
      'invalid_params',
      'Use an absolute executable path and at most 400 characters of JSON arguments'
    )
  }
  const { acp } = ownerOf(ctx)
  const answer = await acp.duringConsent(ctx.pluginId, ctx.scope.assertActive, async () =>
    ctx.services.confirm?.(
      ctx.pluginId,
      { kind: 'acp.launch', action, owner: ctx.pluginId, name: agent.name, argv },
      ctx.scope
    )
  )
  if (answer !== 'allowed') {
    throw new PluginHostCallError(
      answer === 'cancelled' ? 'cancelled' : 'consent_required',
      'Local approval required for ACP execution'
    )
  }
  ownerOf(ctx)
}
function requireOwned(ctx: PluginHostMethodContext, key: string) {
  const entry = target(ctx, key)
  if (!entry.row) {
    throw new PluginHostCallError('invalid_params', 'Unknown ACP key for this plugin')
  }
  entry.row.assertActive()
  return { ...entry, row: entry.row }
}
async function define(
  ctx: PluginHostMethodContext,
  def: Definition,
  action: 'register' | 'update' | 'enable'
) {
  const { acp, id, row, root, owner } = target(ctx, def.key)
  if ((action === 'register') === Boolean(row)) {
    throw new PluginHostCallError(
      'conflict',
      'Use register for a new key and update for an existing key'
    )
  }
  const agent: CustomAcpAgent = {
    id,
    name: def.name,
    command: def.command,
    args: [...def.args],
    env: {},
    newChatPermission: 'ask'
  }
  const enabled = action !== 'update' || !!row?.enabled
  function check() {
    if (
      acp.rows.get(id) !== row ||
      (!row && acp.rows.size >= 32) ||
      listCustomAcpAgents().some((found) => found.id === id && found !== row?.agent)
    ) {
      throw new PluginHostCallError('conflict', 'ACP registration changed, full or already owned')
    }
  }
  check()
  await approve(ctx, action, agent)
  check()
  const next: PluginAcpRegistration = {
    root,
    owner,
    key: def.key,
    agent,
    enabled,
    assertActive: ctx.scope.assertActive,
    release: () => {
      probes.get(next)?.()
      withdrawPluginAcp(agent)
    }
  }
  if (enabled) {
    publishPluginAcp(agent, row?.enabled ? row.agent : undefined)
  }
  if (row) {
    probes.get(row)?.()
  }
  acp.rows.set(id, next)
  return describe(next)
}
function withdraw(ctx: PluginHostMethodContext, key: string, forget: boolean) {
  const { acp, row, id } = requireOwned(ctx, key)
  const disabled = { ...row, enabled: false }
  if (forget) {
    acp.rows.delete(id)
  } else {
    acp.rows.set(id, disabled)
  }
  row.release()
  return describe(disabled)
}
const probes = new WeakMap<PluginAcpRegistration, () => void>()
async function probe(ctx: PluginHostMethodContext, key: string) {
  const { row } = requireOwned(ctx, key)
  const check = () => {
    if (requireOwned(ctx, key).row !== row || !describe(row).enabled) {
      throw new PluginHostCallError('conflict', 'ACP registration disabled or changed')
    }
  }
  check()
  await approve(ctx, 'probe', row.agent)
  const { createAcpAgentConnection } = await import('../../../acp/process/acp-agent-connection')
  check()
  if (probes.has(row)) {
    throw new PluginHostCallError('conflict', 'Already probing this key')
  }
  const child = createAcpAgentConnection(
    { command: row.agent.command, args: row.agent.args, cwd: row.root },
    { peer: { requestTimeoutMs: 15000 } }
  )
  const stop = () => {
    void child.close().catch(() => {})
  }
  probes.set(row, stop)
  let result
  let closed = false
  ctx.scope.signal?.addEventListener('abort', stop, { once: true })
  try {
    await child.spawned
    const answer = await child.initialize()
    check()
    result = {
      protocolVersion: answer.protocolVersion,
      load: answer.agentCapabilities?.loadSession === true,
      resume: !!answer.agentCapabilities?.sessionCapabilities?.resume,
      role: acceptsCustomAcpRole(answer)
    }
  } catch {
    throw new PluginHostCallError(
      'action_failed',
      'ACP initialization failed or registration revoked'
    )
  } finally {
    ctx.scope.signal?.removeEventListener('abort', stop)
    probes.delete(row)
    closed = await child.close()
  }
  if (!closed) {
    throw new PluginHostCallError('action_failed', 'Could not confirm ACP probe exit')
  }
  check()
  return result
}

export const pluginAcp = {
  define,
  withdraw,
  probe,
  list(ctx: PluginHostMethodContext) {
    const { acp, root, owner } = ownerOf(ctx)
    return [...acp.rows.values()]
      .filter((row) => row.root === root && row.owner === owner)
      .map(describe)
  },
  enable(ctx: PluginHostMethodContext, key: string) {
    const { row } = requireOwned(ctx, key)
    if (row.enabled) {
      throw new PluginHostCallError('conflict', 'Already enabled')
    }
    return define(ctx, { key, ...row.agent }, 'enable')
  }
}
