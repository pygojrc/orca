import { delimiter } from 'node:path'
import { readWindowsDiscoveryPath } from '../../pty/environment/windows-app-path'
import type { StructuredAgentCommand } from '../../native-chat/agent-launch/structured-agent-command-resolution'
import type { AcpLaunchSpec } from './acp-launch-contract'

export const withCommandSettingArgs = (spec: AcpLaunchSpec, resolved: StructuredAgentCommand) =>
  spec.commandSettingArgs
    ? { ...resolved, prefixArgs: spec.commandSettingArgs(resolved.prefixArgs) }
    : resolved

export const acpSearchPath = (
  spec: AcpLaunchSpec,
  env: Readonly<Record<string, string>>,
  homePath: string
): string =>
  [
    readWindowsDiscoveryPath(env) ?? env.PATH ?? env.Path,
    ...spec.installDirectories({ env, homePath })
  ]
    .filter((entry): entry is string => Boolean(entry))
    .join(delimiter)
