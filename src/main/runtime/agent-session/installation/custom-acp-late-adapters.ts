import { StructuredAgentSessionAdapterRouter } from '../../../native-chat/agent-session-wire/providers/structured-agent-session-adapter-router'
import {
  StructuredAgentRegistry,
  type StructuredAgentLateRegistrations
} from '../../../native-chat/agent-session-wire/providers/structured-agent-registry'
import {
  STRUCTURED_AGENT_RUNTIME_REGISTRATIONS,
  customAcpRuntimeRegistration
} from './structured-agent-runtime-registrations'
import { listCustomAcpAgents } from '../../../acp/custom/custom-acp-agent-registry'
import type {
  StructuredAgentAdapterContext,
  StructuredAgentRuntimeAdapter
} from './structured-agent-runtime-registration-types'

/** Custom ACP agents come from settings, which can change while the host runs, so their adapters
 *  are built on first use. `close` stops building them before shutdown snapshots `adapters`. */
function customAcpLateAdapters(context: StructuredAgentAdapterContext): {
  registrations: StructuredAgentLateRegistrations
  adapters: readonly StructuredAgentRuntimeAdapter[]
  close(): void
} {
  const adapters: StructuredAgentRuntimeAdapter[] = []
  let closing = false
  const registrations: StructuredAgentLateRegistrations = {
    definition: (agent) => customAcpRuntimeRegistration(agent)?.definition ?? null,
    createAdapter: (agent) => {
      const registration = closing ? null : customAcpRuntimeRegistration(agent)
      if (!registration) {
        throw new Error(
          closing
            ? `structured agent ${agent} cannot start while the host closes`
            : `structured agent ${agent} is not defined on this host`
        )
      }
      const created = registration.createAdapter(context)
      adapters.push(created)
      return created
    },
    agents: () => listCustomAcpAgents().map(({ id }) => id)
  }
  return { registrations, adapters, close: () => void (closing = true) }
}

export function createRuntimeAdapters(context: StructuredAgentAdapterContext) {
  const registrations = STRUCTURED_AGENT_RUNTIME_REGISTRATIONS.map(
    ({ definition, createAdapter }) => ({ definition, adapter: createAdapter(context) })
  )
  const late = customAcpLateAdapters(context)
  const allAdapters = () => [
    ...registrations.map((registration) => registration.adapter),
    ...late.adapters
  ]
  const agents = new StructuredAgentRegistry(registrations, late.registrations)
  const adapter = new StructuredAgentSessionAdapterRouter(agents, async () => {
    late.close()
    await Promise.all(allAdapters().map((adapter) => adapter.closeAll()))
  })
  return { registrations, allAdapters, agents, adapter }
}
