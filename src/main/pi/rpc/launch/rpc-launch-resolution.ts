import type { PiRpcAgent } from '../../../../shared/agent-launch/catalog/pi-rpc-agent'
import { piConversationFiles, readPiSessionHeader, samePiDirectory } from './pi-session-header'
export { piRpcProviderLink, readPiSessionHeader, samePiDirectory } from './pi-session-header'
import { isAbsolute } from 'node:path'
import { agentSessionRefusalError } from '../../../../shared/agent-session/failures/agent-session-wire-refusals'
import {
  agentSessionProviderHandleChainHead,
  type AgentSessionProviderHandleLink
} from '../../../../shared/agent-session/lifecycle/provider-handles/agent-session-provider-handle'
import { requireLegacyAgentSessionAccountHome } from '../../../../shared/agent-session/lifecycle/accounts/agent-session-account-home'
import type { resolveCliCommand } from '../../../../shared/shell/command-resolution/node-cli-command-resolution'
import { hasReachedAppVersion } from '../../../../shared/app-lifecycle/identity/app-version'
import {
  checkAgentCliVersion,
  type AgentCliVersionCheck,
  type AgentCliVersionReader
} from '../../../agent-launch/preflight/agent-cli-version-probe'
import { AgentCliInstallationError } from '../../../native-chat/agent-launch/agent-cli-installation-error'
import {
  resolveAgainAfterRefreshOnMissingProgram,
  assertStructuredAgentResolutionCurrent,
  type StructuredAgentResolutionOperation,
  resolveStructuredAgentCommand,
  resolveStructuredAgentCommandAsync,
  type StructuredAgentCommand,
  type StructuredAgentCommandSettings
} from '../../../native-chat/agent-launch/structured-agent-command-resolution'
import type { StructuredAgentLaunchPartResolver } from '../../../runtime/agent-session/launch/structured-agent-launch-composition'
import { isWindowsProcessStartTimeAvailable } from '../../../windows/windows-process-table'
import { sessionIdFromFileName } from '../../../ai-vault/parsing/session-scanner-accumulator'
import {
  withPiVisualsEnv,
  piToolLimit,
  withoutPiCallerEnv,
  type PiRpcLaunchOptions
} from './rpc-launch'
import {
  ensurePiBackgroundWorkBridge,
  type PiBackgroundWorkLaunch
} from '../background-work/rpc-background-work-bridge'
import { piBackgroundCompactionLaunchFields } from '../compaction/rpc-background-compaction-extension'
import { preparePiChatRoster, type PiExtensionPolicy } from './pi-chat-roster'
import type { StructuredAgentSessionLogger } from '../../../native-chat/agent-session-wire/host/structured-agent-session-logger'
import { linkedSkillsSection } from '../../../native-chat/native-chat-skill-roots'
import { writeAcpInstructionsFile } from '../../../acp/launch/acp-instructions'
import { deliverHostMcpServersBesideConfig } from '../../../mcp-servers/session-host-mcp-delivery'
import { withSessionMcpToolsEnv } from '../../../mcp-servers/session-mcp-tools'
import {
  PI_BOT_TOOLS_EXTENSION_FILE,
  PI_BOT_TOOLS_EXTENSION_SOURCE,
  piBotToolsConfig
} from '../../../bots/tools/bot-tools-pi'
import { writePiExtensionFile } from './pi-extension-file'
import {
  inheritWindowsDiscoveryPath,
  readWindowsDiscoveryPath
} from '../../../pty/environment/windows-app-path'
import { resolveDiscoveryWindowsPiShimAsync } from './rpc-windows-shim-resolution'

export type PiRpcResolvedLaunch = PiRpcLaunchOptions & {
  agent?: PiRpcAgent
  previous: AgentSessionProviderHandleLink | null
  replacement?: 'unsaved' | 'restore-failed'
  /** Conversation files, newest first; empty for a new conversation. */
  lineage?: readonly string[]
  /** Pi shrinks every image it is sent, including ones queued mid-turn. */
  shrinksImages?: true
  /** Pi >= 1.0.4 accepts `--no-tools --no-mcp` (used by isolated background-compaction helpers). */
  supportsLimitedTools?: true
}
export type PiRpcLaunchPartDeps = {
  agent?: PiRpcAgent
  resolveCommand?: typeof resolveCliCommand
  probeVersion?: AgentCliVersionReader
  resolveFullAccess?: () => boolean
  ensureBackgroundWorkBridge?: () => Promise<PiBackgroundWorkLaunch | null>
  extensionPolicy?: () => PiExtensionPolicy
  logger?: StructuredAgentSessionLogger
  /** Where a chat's standing instructions are written for Pi to read. */
  dataDirectory: string
}

// RPC turns require agent_settled (Pi 0.84+); older versions remain terminal-only.
export const PI_RPC_MINIMUM_VERSIONS = ['0.84.0'] as const
// Before 1.5.1 Pi shrinks prompt images but sends steered and follow-up ones as given.
const PI_SHRINKS_EVERY_IMAGE_VERSION = '1.5.1'

export async function resolvePiRpcCommandAsync(
  env: Readonly<Record<string, string>>,
  commandSettings: StructuredAgentCommandSettings = {},
  resolve?: typeof resolveCliCommand,
  agent: PiRpcAgent = 'pi'
): Promise<StructuredAgentCommand> {
  const homePath = env.HOME ?? env.USERPROFILE
  const pathEnv = readWindowsDiscoveryPath(env) ?? env.PATH ?? env.Path ?? null
  const opts = { pathEnv, ...(homePath ? { homePath } : {}) }
  const resolved = resolve
    ? resolveStructuredAgentCommand(agent, commandSettings, opts, { resolve })
    : await resolveStructuredAgentCommandAsync(agent, commandSettings, opts)
  return resolveDiscoveryWindowsPiShimAsync(resolved, env, commandSettings, agent)
}

export function checkPiRpcVersion(
  launch: {
    operation?: StructuredAgentResolutionOperation
    command: string
    prefixArgs?: readonly string[]
    cwd: string
    env: Record<string, string>
  },
  read?: AgentCliVersionReader
): Promise<AgentCliVersionCheck> {
  const { command: program, prefixArgs, cwd, env, operation } = launch
  return checkAgentCliVersion(
    { program, prefixArgs, cwd, env, operation },
    PI_RPC_MINIMUM_VERSIONS,
    read
  )
}

/** Resolve chat/catalog launches identically; refresh the environment once if Pi is missing. */
export function resolvePiRpcInvocation(deps: {
  agent?: PiRpcAgent
  operation?: StructuredAgentResolutionOperation
  accountDir: string
  resolveEnvironment: () => Promise<NodeJS.ProcessEnv>
  commandSettings?: StructuredAgentCommandSettings
  resolveCommand?: typeof resolveCliCommand
  refreshEnvironmentAfterMiss?: (askedAt: number) => Promise<void>
  /** Base for relative PATH entries; defaults to Orca's working directory. */
  resolveWorkingDirectory?: () => Promise<string> | string
}): Promise<StructuredAgentCommand & { env: Record<string, string> }> {
  return resolveAgainAfterRefreshOnMissingProgram(
    async () => {
      const sourceEnv = await deps.resolveEnvironment()
      const env = Object.fromEntries(
        Object.entries(sourceEnv).filter(
          (entry): entry is [string, string] => entry[1] !== undefined
        )
      )
      inheritWindowsDiscoveryPath(sourceEnv, env)
      assertStructuredAgentResolutionCurrent(deps.operation)
      env.PI_CODING_AGENT_DIR = deps.accountDir
      const command = await resolvePiRpcCommandAsync(
        env,
        deps.commandSettings,
        deps.resolveCommand,
        deps.agent
      )
      return { env, ...command }
    },
    deps.refreshEnvironmentAfterMiss,
    { env: ({ env }) => env, cwd: deps.resolveWorkingDirectory },
    deps.operation
  )
}

export function piRpcLaunchPart(
  deps: PiRpcLaunchPartDeps
): StructuredAgentLaunchPartResolver<PiRpcResolvedLaunch> {
  return async (basis, identity) => {
    const agent = deps.agent ?? 'pi'
    const { record } = basis
    if (process.platform === 'win32' && !isWindowsProcessStartTimeAvailable()) {
      throw new Error('Pi structured sessions require Windows process creation-time proof')
    }
    const accountHome = requireLegacyAgentSessionAccountHome(record.accountHome)
    const cwd = await basis.launchDirectory()
    const { env, command, prefixArgs } = await resolvePiRpcInvocation({
      agent,
      accountDir: accountHome.path,
      resolveEnvironment: basis.environment,
      commandSettings: basis.commandSettings(),
      resolveCommand: deps.resolveCommand,
      refreshEnvironmentAfterMiss: basis.refreshAfterMissingProgram,
      resolveWorkingDirectory: () => cwd
    })
    const previous = agentSessionProviderHandleChainHead(record.providerHandleChain)
    let sessionFile: string | undefined
    let forkFile: string | undefined
    let replacement: PiRpcResolvedLaunch['replacement']
    if (previous) {
      if (
        previous.handle.transport !== 'jsonl-rpc' ||
        previous.handle.agent !== agent ||
        !isAbsolute(previous.handle.nativeId)
      ) {
        throw new Error('Pi resume handle is not a host session file')
      }
      const source = previous.handle.nativeId
      const header = await readPiSessionHeader(source)
      if (
        previous.origin === 'adopted' &&
        (!header ||
          header.id !== sessionIdFromFileName(source) ||
          !(await samePiDirectory(header.cwd, cwd)))
      ) {
        throw agentSessionRefusalError('agent_session_identity_required', {
          reason: 'transcriptNotFound'
        })
      }
      if (header === null) {
        replacement = previous.origin === 'created' ? 'unsaved' : 'restore-failed'
      } else if (await samePiDirectory(header.cwd, cwd)) {
        sessionFile = source
      } else {
        forkFile = source
      }
    }
    // Recheck each launch because the PATH binary may have changed.
    const launchVersion = await checkPiRpcVersion(
      { command, prefixArgs, cwd, env },
      deps.probeVersion
    )
    if (launchVersion.status === 'tooOld') {
      throw AgentCliInstallationError.tooOld(agent, launchVersion)
    }
    const visuals = await basis.visuals()
    const linked = await basis.linkedSkills()
    // Only a folder with skills; Pi loads every SKILL.md under it, links included.
    const linkedRoot = linked.projects.length > 0 ? linked.root : null
    // A bot's own skills too: Pi skips its home's .agents/skills links until the user trusts the
    // folder, and drops a skill it reaches both ways because both resolve to the same file.
    const skillDirs = [
      ...(visuals ? [visuals.skill.skillsRoot] : []),
      ...(await basis.ownSkills()),
      ...(linkedRoot ? [linkedRoot.skillsRoot] : [])
    ]
    const instructions = await basis.instructions(
      linkedSkillsSection(linked, linkedRoot ? [] : linked.projects)
    )
    const instructionsFile = instructions
      ? await writeAcpInstructionsFile(deps.dataDirectory, identity.sessionId, instructions)
      : undefined
    const tools = piToolLimit(basis.readOnly, launchVersion)
    // Pi registers each server beside its own; a host-list server named like one of them stays out.
    const botTools = await deliverHostMcpServersBesideConfig(basis, 'pi', { env, cwd })
    const botServers = piBotToolsConfig(botTools)
    const roster = preparePiChatRoster(deps, accountHome.path)
    const rosterExtension = roster && (await roster)
    const backgroundWork = await (
      deps.ensureBackgroundWorkBridge ??
      (() =>
        ensurePiBackgroundWorkBridge((error) =>
          deps.logger?.warn('Pi chat starts without its background-work bridge', {
            scope: 'pi-background-work',
            error
          })
        ))
    )()
    const bgCompaction = await piBackgroundCompactionLaunchFields({
      tools,
      hasBackgroundWork: backgroundWork !== null,
      launchVersion,
      prefixArgs,
      logger: deps.logger
    })
    return {
      launch: {
        agent,
        command,
        prefixArgs,
        fullAccess: deps.resolveFullAccess?.() ?? true,
        previous,
        ...(sessionFile || forkFile
          ? { lineage: piConversationFiles(record.providerHandleChain, agent) }
          : {}),
        ...(sessionFile ? { sessionFile } : {}),
        ...(forkFile ? { forkFile } : {}),
        ...(replacement ? { replacement } : {}),
        ...(backgroundWork ? { backgroundWork } : {}),
        ...bgCompaction,
        ...(rosterExtension ? { rosterExtension } : {}),
        ...(instructionsFile ? { instructionsFile } : {}),
        ...(skillDirs.length > 0 ? { skillDirs } : {}),
        ...(tools ? { tools } : {}),
        ...(botServers
          ? {
              botTools: {
                extension: await writePiExtensionFile(
                  deps.dataDirectory,
                  PI_BOT_TOOLS_EXTENSION_FILE,
                  PI_BOT_TOOLS_EXTENSION_SOURCE
                ),
                servers: botServers
              }
            }
          : {}),
        ...(launchVersion.status === 'ready' &&
        hasReachedAppVersion(launchVersion.version, PI_SHRINKS_EVERY_IMAGE_VERSION)
          ? { shrinksImages: true as const }
          : {})
      },
      ...withPiVisualsEnv(withSessionMcpToolsEnv(withoutPiCallerEnv(env), botTools), visuals)
    }
  }
}
