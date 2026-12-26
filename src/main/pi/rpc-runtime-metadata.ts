import type { PiRpcAgent } from '../../shared/agent-launch/catalog/pi-rpc-agent'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { agentSessionAccountHome } from '../../shared/agent-session/lifecycle/accounts/agent-session-account-home'
import { supportsSupervisedProviderChildLocation } from '../provider-process/supervised-provider-child-location'
import type { StructuredAgentRuntimeMetadata } from '../runtime/agent-session/installation/structured-agent-runtime-registration-types'
import {
  resolveStructuredAgentCommandAsync,
  type StructuredAgentCommand,
  type StructuredAgentCommandSettings
} from '../native-chat/agent-launch/structured-agent-command-resolution'
import { PI_RPC_AGENT } from './rpc-agent-definition'
import { PI_RPC_MINIMUM_VERSIONS } from './rpc/launch/rpc-launch-resolution'
import { resolveDiscoveryWindowsPiShimAsync } from './rpc/launch/rpc-windows-shim-resolution'
import { lazyModelCatalogProbe } from '../runtime/agent-session/model-catalog/lazy-model-catalog-probe'
import { PI_SESSION_HISTORY } from './transcripts/pi-session-history'
import { PI_TRANSCRIPT_IMPORT } from './transcripts/pi-transcript-import'
import { readWindowsDiscoveryPath } from '../pty/environment/windows-app-path'

function resolvePiRpcProgramAsync(
  agent: PiRpcAgent,
  env: Readonly<Record<string, string>>,
  commandSettings: StructuredAgentCommandSettings = {}
): Promise<StructuredAgentCommand> {
  const homePath = env.HOME ?? env.USERPROFILE
  return resolveStructuredAgentCommandAsync(agent, commandSettings, {
    pathEnv: readWindowsDiscoveryPath(env) ?? env.PATH ?? env.Path ?? null,
    ...(homePath ? { homePath } : {})
  })
}

export const PI_RPC_RUNTIME_METADATA = piMetadata('pi')
export const PI_001_RPC_RUNTIME_METADATA = piMetadata('pi-001')
function piMetadata(agent: PiRpcAgent): StructuredAgentRuntimeMetadata {
  const definition = { ...PI_RPC_AGENT, agent }
  return {
    definition,
    modelCatalog: (context) => ({
      kind: 'probe',
      // `get_available_models` marks no model as the one Pi runs by default.
      listingNamesConfiguredModel: false,
      probe: lazyModelCatalogProbe(
        async () =>
          (await import('./rpc/options/rpc-model-catalog-probe')).createPiModelCatalogProbe({
            agent,
            resolveEnvironment: () => context.environment.resolveAgentEnvironment(agent),
            resolveSavedEnvironment: () => context.environment.resolveAgentEnvironment(agent, true),
            refreshEnvironmentAfterMiss: context.environment.refreshAfterMissingProgram,
            ...(context.deps.resolveAgentCommandSettings
              ? { resolveCommandSettings: context.deps.resolveAgentCommandSettings }
              : {})
          }),
        { legacy: false }
      )
    }),
    // The vault scanner owns stock Pi files only. Never adopt those into a different account.
    transcriptImport: agent === 'pi' ? PI_TRANSCRIPT_IMPORT : null,
    sessionHistory:
      agent === 'pi'
        ? PI_SESSION_HISTORY
        : { ...PI_SESSION_HISTORY, rowAgents: [], resumeAgents: [agent] },
    supportsLocation: supportsSupervisedProviderChildLocation,
    launchCheck: {
      resolveLaunch: async (env, commandSettings) => {
        const resolved = await resolvePiRpcProgramAsync(agent, env, commandSettings)
        return {
          ...(await resolveDiscoveryWindowsPiShimAsync(resolved, env, commandSettings, agent)),
          env
        }
      },
      minimumVersions: PI_RPC_MINIMUM_VERSIONS
    },
    chatProgram: {
      resolve: async (env, commandSettings) => ({
        ...(await resolvePiRpcProgramAsync(agent, env, commandSettings)),
        env
      })
    },
    resolveAccountHome: async ({ launchEnv }) =>
      agentSessionAccountHome(
        definition,
        (agent === 'pi'
          ? launchEnv.PI_CODING_AGENT_DIR
          : launchEnv.PI_001_CODING_AGENT_DIR
        )?.trim() || join(homedir(), `.${agent}`, 'agent')
      )
  }
}
