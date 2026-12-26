import { parentPort } from 'node:worker_threads'
import { formatOrcaSessionAddress } from '../../../../../shared/agent-session/identity/orca-session-address'
import { errorMessage } from '../../../../../shared/errors/error-message'
import { installWorkerSendLedger } from '../../../../worker-threads/worker-send-ledger'
import { runBoundToCoordinator } from '../../addressing/orchestration-caller-identity'
import { mintAgentSessionOperationId } from '../../mailbox/structured-pointer/structured-pointer-operation-id'
import { OrchestrationDb } from '../orchestration-db'
import { runLifecycleWriteTransaction } from '../lifecycle-write-transaction-runner'
import { supervisedTasks } from '../tasks/supervised-chat-task'
import type { SupervisionRequest, SupervisionReply } from './supervision-client'

installWorkerSendLedger('orca-orchestration-supervision')
function execute(db: OrchestrationDb, request: SupervisionRequest): SupervisionReply {
  const { task, session, supervisor, creator, command, id } = request
  const store = supervisedTasks(db)
  return runLifecycleWriteTransaction(db.db, 'supervision_owner', () => {
    const run = db.runs.getRun(request.run)
    if (
      !run ||
      run.consumer_generation !== request.generation ||
      db.tasks.getTask(task)?.run_id !== run.id ||
      creator.kind === 'system' ||
      creator.starter !== 'owner' ||
      !runBoundToCoordinator(run, {
        terminalHandle: creator.kind === 'terminal' ? creator.handle : null,
        paneKey: creator.kind === 'terminal' ? (creator.paneKey ?? null) : null,
        orcaSessionId: creator.orcaSessionId ?? null
      })
    ) {
      throw new Error('Supervision coordinator changed')
    }
    const prior = store.read(task)
    if (prior && (prior.session !== session || prior.supervisor !== supervisor)) {
      throw new Error('Wrong coordinator or Bot session')
    }
    switch (command.kind) {
      case 'read':
        return { id, row: prior, send: false }
      case 'claim':
        return {
          id,
          ...store.claim(
            { task, session, supervisor, bot: command.bot, provider: command.provider },
            command.resume,
            () => ({
              dispatch: db.dispatches.createDispatchContext({
                taskId: task,
                assigneeHandle: formatOrcaSessionAddress(session),
                creator,
                maxDepth: command.maxDepth
              }),
              message: mintAgentSessionOperationId(Date.now()),
              fingerprint: command.fingerprint
            })
          )
        }
      case 'control':
      case 'observe':
        if (command.args[0] !== task) {
          throw new Error('Wrong task')
        }
        return {
          id,
          row:
            command.kind === 'control'
              ? store.control(...command.args)
              : store.observe(...command.args),
          send: false
        }
    }
  })
}
const port = parentPort
let connection: OrchestrationDb | undefined
port?.on('message', (request: SupervisionRequest) => {
  try {
    connection ??= new OrchestrationDb(request.path, 'supervision-worker')
    if (request.path !== connection.dbPath) {
      throw new Error('Cannot switch supervision databases')
    }
    port.postMessage(execute(connection, request))
  } catch (error) {
    port.postMessage({ id: request.id, error: errorMessage(error) })
  }
})
port?.on('close', () => connection?.close())
