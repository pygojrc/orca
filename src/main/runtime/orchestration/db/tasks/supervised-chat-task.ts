import { z } from 'zod'
import { lazyZodSchema } from '../../../../../shared/schema/lazy-zod-schema'
import type { OrchestrationDb } from '../orchestration-db'
import { runLifecycleWriteTransaction } from '../lifecycle-write-transaction-runner'
import type { DispatchContextRow } from '../orchestration-records'

const schema = lazyZodSchema(() =>
  z.object({
    task: z.string(),
    supervisor: z.string(),
    session: z.string(),
    bot: z.string(),
    provider: z.string(),
    state: z.enum(['queued', 'paused', 'running', 'review', 'accepted', 'failed', 'cancelled']),
    dispatch: z.string().nullable(),
    message: z.string().nullable(),
    fingerprint: z.string().nullable(),
    turn: z.string().nullable(),
    deadline: z.number().nullable(),
    result: z.string().nullable(),
    review: z.string().nullable(),
    updated: z.number()
  })
)
export type SupervisedReceipt = z.infer<typeof schema>
type Binding = Pick<SupervisedReceipt, 'task' | 'supervisor' | 'session' | 'bot' | 'provider'>
const terminal = ['accepted', 'failed', 'cancelled']

/** Opt-in on existing databases. The trigger also fences legacy worker_done and task updates. */
function installSupervision(db: OrchestrationDb) {
  const sql = db.db
  sql.exec(`CREATE TABLE IF NOT EXISTS supervised_chat_tasks(
 task TEXT PRIMARY KEY REFERENCES tasks(id) ON DELETE CASCADE, supervisor TEXT NOT NULL,
 session TEXT NOT NULL, bot TEXT NOT NULL, provider TEXT NOT NULL, state TEXT NOT NULL,
 dispatch TEXT UNIQUE, message TEXT, fingerprint TEXT, turn TEXT, deadline INTEGER,
 result TEXT, review TEXT, updated INTEGER NOT NULL);
 CREATE TRIGGER IF NOT EXISTS supervised_task_guard BEFORE UPDATE OF status ON tasks
 WHEN NEW.status != OLD.status AND EXISTS (
 SELECT 1 FROM supervised_chat_tasks s WHERE s.task=NEW.id AND
 ((NEW.status='completed' AND s.state!='accepted') OR
 (NEW.status='dispatched' AND s.state!='claiming') OR
 (OLD.status='dispatched' AND NEW.status NOT IN ('failed','completed')) OR
 (s.state IN ('accepted','failed','cancelled') AND OLD.status IN ('completed','failed'))))
 BEGIN SELECT RAISE(ABORT,'Supervised task requires independent acceptance or a new task'); END;`)
}
export function supervisedTasks(db: OrchestrationDb) {
  installSupervision(db)
  const sql = db.db
  function read(task: string) {
    const row = sql.prepare('SELECT * FROM supervised_chat_tasks WHERE task=?').get(task)
    return row ? schema.parse(row) : null
  }
  function requireRow(task: string) {
    const row = read(task)
    if (!row) {
      throw new Error('No supervised task receipt')
    }
    return row
  }
  function write<T>(fn: () => T) {
    return runLifecycleWriteTransaction(sql, 'supervise_chat_task', fn)
  }
  function finish(
    row: SupervisedReceipt,
    state: 'accepted' | 'cancelled' | 'failed',
    reason: string
  ) {
    sql
      .prepare('UPDATE supervised_chat_tasks SET state=?, review=?, updated=? WHERE task=?')
      .run(state, reason, Date.now(), row.task)
    if (db.tasks.getTask(row.task)?.status !== 'failed') {
      db.taskStatus.updateTaskStatus(
        row.task,
        state === 'accepted' ? 'completed' : 'failed',
        reason
      )
    }
    return requireRow(row.task)
  }
  function current(task: string) {
    const row = requireRow(task)
    if (terminal.includes(row.state)) {
      return row
    }
    if (db.tasks.getTask(task)?.status === 'failed') {
      return finish(row, 'failed', 'Task failed outside supervision')
    }
    if (row.state === 'running' && (row.deadline ?? 0) <= Date.now()) {
      return finish(row, 'failed', 'Execution lease expired')
    }
    return row
  }
  function claim(
    binding: Binding,
    resume: boolean,
    start: () => { dispatch: DispatchContextRow; message: string; fingerprint: string }
  ) {
    return write(() => {
      const { task, session, supervisor, bot, provider } = binding
      // Reclaim expired slots after a restart even if the old coordinator never polls.
      for (const expired of sql
        .prepare("SELECT * FROM supervised_chat_tasks WHERE state='running' AND deadline<=?")
        .all(Date.now())) {
        current(schema.parse(expired).task)
      }
      const prior = read(task)
      if (prior) {
        if (
          prior.session !== session ||
          prior.supervisor !== supervisor ||
          prior.bot !== bot ||
          prior.provider !== provider
        ) {
          throw new Error('Supervised task owner or assignee changed')
        }
        const row = current(task)
        if (!resume || !['queued', 'paused'].includes(row.state)) {
          return { row, send: false }
        }
      } else if (resume) {
        throw new Error('No queued task')
      }
      if (
        session === supervisor ||
        sql
          .prepare(
            "SELECT 1 FROM supervised_chat_tasks WHERE (session=? OR supervisor=?) AND state IN ('queued','paused','running','review')"
          )
          .get(supervisor, session)
      ) {
        throw new Error('Nested or circular supervision refused')
      }
      if (
        !prior &&
        sql
          .prepare(
            "SELECT 1 FROM supervised_chat_tasks WHERE state IN ('queued','paused') LIMIT 1 OFFSET 99"
          )
          .get()
      ) {
        throw new Error('Supervised task queue full')
      }
      const status = db.tasks.getTask(task)?.status
      if (status !== 'ready' && status !== 'pending') {
        throw new Error('Task is not available')
      }
      sql
        .prepare(`INSERT INTO supervised_chat_tasks(task,session,supervisor,bot,provider,state,updated)
 VALUES(?,?,?,?,?,'queued',?) ON CONFLICT(task) DO UPDATE SET state='queued',updated=excluded.updated`)
        .run(task, session, supervisor, bot, provider, Date.now())
      if (
        status !== 'ready' ||
        sql
          .prepare("SELECT 1 FROM supervised_chat_tasks WHERE state='running' AND session=?")
          .get(session) ||
        sql
          .prepare("SELECT 1 FROM supervised_chat_tasks WHERE state='running' LIMIT 1 OFFSET 3")
          .get()
      ) {
        return { row: requireRow(task), send: false }
      }
      sql.prepare("UPDATE supervised_chat_tasks SET state='claiming' WHERE task=?").run(task)
      const { dispatch, message, fingerprint } = start()
      if (dispatch.task_id !== task || dispatch.assignee_orca_session_id !== session) {
        throw new Error('Wrong dispatch binding')
      }
      sql
        .prepare(
          `UPDATE supervised_chat_tasks SET state='running', dispatch=?,message=?,fingerprint=?,deadline=?,updated=? WHERE task=?`
        )
        .run(dispatch.id, message, fingerprint, Date.now() + 30 * 60_000, Date.now(), task)
      return { row: requireRow(task), send: true }
    })
  }
  function observe(
    task: string,
    dispatch: string,
    turn: string | null,
    outcome: 'waiting' | 'success' | 'failure',
    result: string
  ) {
    return write(() => {
      const row = current(task)
      if (row.state !== 'running' || row.dispatch !== dispatch) {
        return row
      }
      if (row.turn && turn !== row.turn) {
        throw new Error('Turn binding changed')
      }
      if (outcome === 'success' && !turn) {
        throw new Error('Missing journal turn')
      }
      sql
        .prepare('UPDATE supervised_chat_tasks SET turn=?,state=?,result=?,updated=? WHERE task=?')
        .run(
          turn,
          outcome === 'success' ? 'review' : 'running',
          result.slice(0, 8192),
          Date.now(),
          task
        )
      return outcome === 'failure'
        ? finish(row, 'failed', 'Delivery or journal turn failed')
        : requireRow(task)
    })
  }
  function control(
    task: string,
    action: 'status' | 'pause' | 'cancel' | 'accept' | 'reject',
    review?: string
  ) {
    return write(() => {
      const row = current(task)
      if (action === 'status' || terminal.includes(row.state)) {
        return row
      }
      if (action === 'cancel') {
        return finish(row, 'cancelled', 'Lease revoked. An admitted turn may still run.')
      }
      if (action === 'pause') {
        if (!['queued', 'paused'].includes(row.state)) {
          throw new Error('Only queued tasks can be paused')
        }
        sql
          .prepare("UPDATE supervised_chat_tasks SET state='paused',updated=? WHERE task=?")
          .run(Date.now(), task)
        return requireRow(task)
      }
      if (row.state !== 'review' || !review?.trim() || review.trim() === row.result?.trim()) {
        throw new Error('Independent review evidence required after successful turn')
      }
      if (db.decisionGates.listGates({ taskId: task }).some((gate) => gate.status === 'pending')) {
        throw new Error('Pending decision gate')
      }
      return finish(row, action === 'accept' ? 'accepted' : 'failed', review)
    })
  }
  return { read, claim, observe, control }
}
