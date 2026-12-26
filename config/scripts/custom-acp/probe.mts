import { resolve } from 'node:path'
import { ensureCliAppEnvironment } from '../../../src/cli/runtime/profile/cli-app-environment'
import { createAcpAgentConnection } from '../../../src/main/acp/process/acp-agent-connection'
import { redactString } from '../../../src/shared/observability/redactor'
import { isPlainRecord } from '../../../src/shared/validation/plain-record'
ensureCliAppEnvironment(resolve('package.json'))

const [command, ...args] = process.argv.slice(2)
if (!command) {
  throw new Error('Expected an ACP executable and optional arguments')
}
const connection = createAcpAgentConnection(
  { command, args, cwd: process.cwd() },
  { peer: { requestTimeoutMs: 15000 } }
)
try {
  await connection.spawned
  const { protocolVersion, agentInfo, agentCapabilities: caps } = await connection.initialize()
  const orca = caps?._meta?.orca
  console.log(
    JSON.stringify({
      protocolVersion,
      version: agentInfo?.version,
      load: caps?.loadSession === true,
      resume: !!caps?.sessionCapabilities?.resume,
      role:
        isPlainRecord(orca) && isPlainRecord(orca.systemPrompt) && orca.systemPrompt.append === true
    })
  )
} catch (error) {
  process.exitCode = 1
  console.error(redactString(String(error)).slice(0, 1024))
} finally {
  if (!(await connection.close())) {
    process.exitCode = 1
    console.error('Could not confirm process exit')
  }
  if (process.exitCode) {
    console.error(
      JSON.stringify({
        code: connection.exitStatus?.code,
        signal: connection.exitStatus?.signal,
        stderr: redactString(connection.stderrTail()).slice(-1024)
      })
    )
  }
}
