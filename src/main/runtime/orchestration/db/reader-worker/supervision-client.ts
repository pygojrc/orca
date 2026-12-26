import { spawnWorkerThread } from '../../../../worker-threads/worker-thread-spawn'
import {
  currentWorkerEntryLayout,
  resolveWorkerThreadEntryPath
} from '../../../../worker-threads/worker-thread-entry-path'
import { WorkerThreadRequestQueue } from '../../../../worker-threads/worker-thread-request-queue'
import type { OrchestrationDb } from '../orchestration-db'
import type { DispatchCreator } from '../dispatch-depth'
import type { SupervisedReceipt, supervisedTasks } from '../tasks/supervised-chat-task'
import type { OrcaSessionId } from '../../../../../shared/agent-session/identity/orca-session-address'
type Store = ReturnType<typeof supervisedTasks>
type Command =
  | { kind: 'read' }
  | {
      kind: 'claim'
      bot: string
      provider: string
      resume: boolean
      maxDepth: number
      fingerprint: string
    }
  | { kind: 'control'; args: Parameters<Store['control']> }
  | { kind: 'observe'; args: Parameters<Store['observe']> }
type Owner = {
  task: string
  supervisor: string
  session: OrcaSessionId
  creator: DispatchCreator
  run: string
  generation: number
}
export type SupervisionRequest = Owner & { id: number; path: string; command: Command }
export type SupervisionReply = { id: number } & (
  | { error: string }
  | { row: SupervisedReceipt | null; send: boolean }
)
function writer(db: OrchestrationDb) {
  const queue = new WorkerThreadRequestQueue<SupervisionRequest, SupervisionReply>({
    factory: () =>
      spawnWorkerThread(
        resolveWorkerThreadEntryPath(
          currentWorkerEntryLayout(__dirname),
          'orchestration-supervision-entry.js'
        ),
        { name: 'orca-orchestration-supervision' }
      ),
    idleTeardownMs: 30000,
    maxConsecutiveDeaths: 2,
    queueCap: { maxQueuedCalls: 100, describeFull: () => 'Too many supervision requests' },
    awaitRetirement: true,
    deadlineIncludesQueue: true,
    createUnavailableError: (message) => new Error(message),
    describeTimeout: () => 'Supervision timed out. Check status before continuing.',
    describeExit: (code) => `Supervision worker exited ${code}`,
    describeCrashLoop: (last) => `Supervision unavailable: ${last}`,
    onUnavailable: (error) => console.error('[supervision] worker unavailable', error)
  })
  db.onClose(() => queue.dispose())
  return queue
}
const queues = new WeakMap<OrchestrationDb, ReturnType<typeof writer>>()

export function supervisionClient(db: OrchestrationDb, owner: Owner) {
  if (db.isClosed || db.dbPath === ':memory:') {
    throw new Error('Supervision needs an open file-backed database')
  }
  const queue = queues.get(db) ?? writer(db)
  queues.set(db, queue)
  async function request(command: Command) {
    if (db.isClosed) {
      throw new Error('Orchestration database closed')
    }
    const reply = await queue.dispatch((id) => ({ ...owner, id, path: db.dbPath, command }), 15000)
    if ('error' in reply) {
      throw new Error(reply.error)
    }
    if (command.kind !== 'read') {
      db.hasAnyDispatchContextsCache = undefined
      db.workerStatusRevision++
      db.workerStatusListener?.(
        reply.row?.dispatch ?? null,
        reply.send ? 'inserted' : 'written',
        owner.session
      )
      db.crewChanges.notify()
    }
    return reply
  }
  return {
    read: async () => (await request({ kind: 'read' })).row,
    claim: async (options: Omit<Extract<Command, { kind: 'claim' }>, 'kind'>) => {
      const { row, send } = await request({ kind: 'claim', ...options })
      if (!row) {
        throw new Error('Missing claim')
      }
      return { row, send }
    },
    control: async (...args: Parameters<Store['control']>) => {
      const { row } = await request({ kind: 'control', args })
      if (!row) {
        throw new Error('Missing receipt')
      }
      return row
    },
    observe: async (...args: Parameters<Store['observe']>) => request({ kind: 'observe', args })
  }
}
