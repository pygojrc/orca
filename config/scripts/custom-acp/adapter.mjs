import { createInterface } from 'node:readline'
let session
for await (const line of createInterface({ input: process.stdin })) {
  const { method, id, params } = JSON.parse(line)
  let result
  switch (method) {
    case 'initialize':
      result = {
        protocolVersion: Number(process.argv[2] ?? 1),
        agentCapabilities: { loadSession: true }
      }
      break
    case 'session/new':
      session = process.env.ORCA_FIXTURE_PROFILE
      result = { sessionId: session }
      break
    case 'session/load':
      if (params.sessionId !== process.env.ORCA_FIXTURE_PROFILE) {
        process.exit(31)
      }
      session = params.sessionId
      result = {}
      break
    case 'session/prompt':
      if (!session || params.sessionId !== session) {
        process.exit(32)
      }
      result = { stopReason: 'end_turn' }
      break
    default:
      process.exit(33)
  }
  console.log(JSON.stringify({ jsonrpc: '2.0', id, result }))
}
