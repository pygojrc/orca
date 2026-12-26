import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { OrchestrationDb } from '../../../src/main/runtime/orchestration/db/orchestration-db'
import { supervisedTasks } from '../../../src/main/runtime/orchestration/db/tasks/supervised-chat-task'
import { DispatchParams } from '../../../src/shared/rpc-contract/orchestration/orchestration-params'
const dir = mkdtempSync(join(tmpdir(), 'orca-supervision-'))
const path = join(dir, 'tasks.db')
let db = new OrchestrationDb(path)
const supervisor = randomUUID()
const create = (deps = []) =>
  db.tasks.createTask({ runId: 'run_legacy_local', spec: 'Check release', deps }).id
const binding = (task, provider = 'custom-acp-one') => ({
  task,
  session: randomUUID(),
  bot: randomUUID(),
  supervisor,
  provider
})
const claim = (b, resume = false) =>
  supervisedTasks(db).claim(b, resume, () => ({
    dispatch: db.dispatches.createDispatchContext({
      taskId: b.task,
      assigneeHandle: `orca_session_id:${b.session}`,
      creator: { kind: 'system' },
      maxDepth: 4
    }),
    message: randomUUID(),
    fingerprint: randomUUID()
  }))
try {
  const worker = binding(create())
  const { task } = worker
  assert.equal(DispatchParams.parse({ task, supervision: 'start' }).supervision, 'start')
  const reviewer = binding(create([task]), 'codex')
  assert.equal(claim(reviewer).row.state, 'queued')
  const first = claim(worker)
  assert.equal(first.send, true)
  const other = new OrchestrationDb(path)
  try {
    assert.equal(
      supervisedTasks(other).claim(worker, false, () => assert.fail('duplicate')).send,
      false
    )
    assert.throws(
      () => other.taskStatus.updateTaskStatus(task, 'completed', 'self reported'),
      /independent acceptance/
    )
  } finally {
    other.close()
  }
  assert.throws(
    () => claim({ ...binding(create()), supervisor: worker.session, session: supervisor }),
    /circular/
  )
  db.close()
  db = new OrchestrationDb(path)
  const store = supervisedTasks(db)
  assert.deepEqual(claim(worker, true), { row: first.row, send: false })
  assert.equal(store.control(reviewer.task, 'pause').state, 'paused')
  assert.throws(() => store.control(task, 'accept', 'premature'), /Independent/)
  assert.equal(store.observe(task, first.row.dispatch, 'turn', 'success', 'done').state, 'review')
  assert.throws(() => store.control(task, 'accept', 'done'), /Independent/)
  assert.equal(db.tasks.getTask(reviewer.task).status, 'pending')
  assert.equal(store.control(task, 'accept', 'Artifact checked separately').state, 'accepted')
  assert.equal(db.tasks.getTask(reviewer.task).status, 'ready')
  assert.equal(claim(reviewer, true).send, true)
  assert.equal(store.control(reviewer.task, 'cancel').state, 'cancelled')
  const waiting = binding(create([create()]))
  assert.equal(claim(waiting).row.state, 'queued')
  assert.equal(store.control(waiting.task, 'cancel').state, 'cancelled')
  const jobs = Array.from({ length: 5 }, () => binding(create()))
  for (const [i, b] of jobs.entries()) {
    assert.equal(claim(b).send, i < 4)
  }
  db.db.prepare('UPDATE supervised_chat_tasks SET deadline=0 WHERE task=?').run(jobs[0].task)
  assert.equal(store.control(jobs[0].task, 'status').state, 'failed')
  assert.equal(claim(jobs[4], true).send, true)
  console.log(
    'PASS cross-connection replay, restart, dependency, independent acceptance, cycle, pause, cancel, concurrency and expiry'
  )
} finally {
  db.close()
  rmSync(dir, { recursive: true, force: true })
}
