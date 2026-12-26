import { isCustomAcpAgentId } from '../../../shared/agent-launch/custom-acp/custom-acp-agent'
import { BOT_AGENTS, type BotAgent } from '../../../shared/bot-types'
import type { HostBotAgentChoices } from '../../runtime/rpc/methods/bots-agent-choices'
import { InvalidArgumentError } from '../../runtime/rpc/core'
const UNAVAILABLE_REASONS: Readonly<Record<string, string>> = {
  off: 'is turned off in Agent settings on this host',
  'not-installed': 'is not installed on this host',
  'too-old': 'CLI on this host is too old for bot chats',
  windows: 'is not supported for bot chats on Windows',
  'check-failed': 'availability could not be verified on this host'
}

export function assertAgentRunnable(
  agent: BotAgent,
  choices: HostBotAgentChoices,
  allowInstallFirst: boolean
): void {
  const canUse = (id: BotAgent) =>
    choices.unavailable[id] === undefined ||
    (allowInstallFirst &&
      choices.unavailable[id] === 'not-installed' &&
      choices.agents.includes(id))
  if (isCustomAcpAgentId(agent) && !choices.agents.includes(agent)) {
    throw new InvalidArgumentError(
      'Custom ACP agent is missing, disabled or unavailable on this host.'
    )
  }
  if (canUse(agent)) {
    return
  }
  const reason = choices.unavailable[agent]
  const runnable = [...BOT_AGENTS, ...choices.agents.filter(isCustomAcpAgentId)].filter(canUse)
  const note = runnable.length
    ? `Available agents on this host: ${runnable.join(', ')}.`
    : 'No runnable bot agents are currently available on this host.'
  throw new InvalidArgumentError(
    `Bot agent "${agent}" ${UNAVAILABLE_REASONS[reason ?? ''] ?? 'cannot run bot chats on this host'}. ${note}`
  )
}
