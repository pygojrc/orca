import { folderWorkspaceKey } from '../../../../../../shared/workspace/identity/workspace-scope'
import type { OrcaRuntimeService } from '../../../../orca-runtime'
import type { DispatchCreator } from '../../../../orchestration/db/dispatch-depth'
import { supervisionClient } from '../../../../orchestration/db/reader-worker/supervision-client'
import type { RunRow } from '../../../../orchestration/db/orchestration-records'
import type { SupervisedReceipt } from '../../../../orchestration/db/tasks/supervised-chat-task'
import { sendAgentTurn } from '../../../../orchestration/turn-delivery/send-agent-turn'
import { structuredPointerCallerKey } from '../../../../orchestration/mailbox/structured-pointer/structured-mailbox-pointer-host'
import { dispatchTaskSource } from '../../../../orchestration/coordinator/dispatch/dispatch-task-source'
import type { OrcaSessionId } from '../../../../../../shared/agent-session/identity/orca-session-address'
import { agentSessionSendBodyFingerprint } from '../../../../../../shared/agent-session/requests/structured-agent-session-send-mutation'
import { structuredAgentSessionTurnReply } from '../../../../../../shared/agent-session/requests/structured-agent-session-turn-reply'
import { structuredAgentSessionSendTurn } from '../../../../../../shared/structured-agent-session-send-turn'
import { readAgentJournalTurnOutcome } from '../../../../../../shared/agent-session/lifecycle/records/agent-session-turn-record'
import { getStructuredAgentSessionHost } from '../../../../../native-chat/agent-session-wire/host/structured-agent-session-registry'
import { observeStructuredSend } from '../../../../../native-chat/agent-session-wire/delivery/structured-agent-session-send-observation'
import { isCustomAcpAgentId } from '../../../../../../shared/agent-launch/custom-acp/custom-acp-agent'
import {
  customAcpAgentDisabled,
  customAcpLaunchSpecFor
} from '../../../../../acp/custom/custom-acp-agent-registry'

import { admitChatAssignee } from '../chat-assignee-admission'
import type { AgentJournalMessageItem } from '../../../../../../shared/agent-session/journal/agent-session-journal-types'

export async function superviseBotTask({
  runtime,
  boundRun,
  task,
  session,
  action,
  review,
  creator,
  revalidate,
  from
}: {
  boundRun: RunRow
  runtime: OrcaRuntimeService
  task: string
  session: OrcaSessionId
  action: 'start' | 'status' | 'resume' | 'pause' | 'accept' | 'reject' | 'cancel'
  review?: string
  creator: DispatchCreator
  revalidate?: () => void
  from?: string
}) {
  if (creator.starter !== 'owner') {
    throw new Error('Supervision requires the local owner')
  }
  const supervisor =
    creator.kind === 'system'
      ? null
      : (creator.orcaSessionId ?? (creator.kind === 'terminal' ? creator.handle : null))
  if (!supervisor || supervisor === session) {
    throw new Error('A separate coordinator session or terminal is required')
  }
  const db = runtime.getOrchestrationDb()
  const store = supervisionClient(db, {
    task,
    session,
    creator,
    supervisor,
    run: boundRun.id,
    generation: boundRun.consumer_generation
  })
  async function receipt() {
    const supervision = await store.read()
    const dispatch = supervision?.dispatch
      ? db.dispatches.getDispatchContextById(supervision.dispatch)
      : null
    return {
      supervision,
      dispatch: dispatch
        ? { id: dispatch.id, task_id: dispatch.task_id, status: dispatch.status }
        : null
    }
  }
  const prior = await store.read()
  revalidate?.()
  if (action === 'start' && prior) {
    return receipt()
  }
  if (action !== 'start' && !prior) {
    throw new Error('No supervised task receipt')
  }
  if (action !== 'start' && action !== 'resume') {
    const row = await store.control(task, action, review)
    if (action === 'status') {
      await reconcileTurn(runtime, store, row, revalidate)
    }
    return receipt()
  }
  const live = await admitChatAssignee(runtime, session, db)
  const host = getStructuredAgentSessionHost()
  if (!host || live.sessionId !== session) {
    throw new Error('Bot session changed or unavailable')
  }
  function enabledBot() {
    runtime.bots.assertEnabled()
    const bot = runtime.bots.list().find((entry) => entry.chatSessionId === session)
    if (
      !bot ||
      bot.paused ||
      bot.agent !== live.provider ||
      folderWorkspaceKey(bot.folderWorkspaceId) !== live.location.workspaceId
    ) {
      throw new Error('Expected an active Bot home chat with its configured agent')
    }
    if (
      isCustomAcpAgentId(bot.agent) &&
      (customAcpAgentDisabled(bot.agent) || !customAcpLaunchSpecFor(bot.agent))
    ) {
      throw new Error('Custom ACP agent disabled or removed')
    }
    return bot
  }
  const bot = enabledBot()
  revalidate?.()
  function bodyFor(
    dispatch?: Parameters<typeof dispatchTaskSource>[0]['dispatch']
  ): AgentJournalMessageItem {
    return {
      kind: 'message',
      role: 'user',
      blocks: [
        {
          type: 'text',
          text: `Supervised task ${task}. Return evidence for independent review. Do not dispatch or call worker_done.\n${db.tasks.getTask(task)?.spec}`
        }
      ],
      from:
        dispatch &&
        dispatchTaskSource({
          db,
          dispatch,
          from,
          senderSnapshot: (party, reported) =>
            runtime.orchestrationSenderNames.snapshotOf(party, reported)
        })
    }
  }
  const { row, send } = await store.claim({
    bot: bot.id,
    provider: bot.agent,
    resume: action === 'resume',
    maxDepth: runtime.getNestedWorkerMaxDepth(),
    fingerprint: agentSessionSendBodyFingerprint(session, bodyFor())
  })
  if (!send || !row.dispatch || !row.message) {
    return receipt()
  }
  const dispatch = db.dispatches.getDispatchContextById(row.dispatch)
  if (!dispatch) {
    throw new Error('Missing dispatch')
  }
  const body = bodyFor(dispatch)
  function admitting() {
    revalidate?.()

    if (
      db.runs.getRun(boundRun.id)?.consumer_generation !== boundRun.consumer_generation ||
      (row.deadline ?? 0) <= Date.now() ||
      enabledBot().id !== bot.id ||
      db.tasks.getTask(task)?.status !== 'dispatched' ||
      row.fingerprint !== agentSessionSendBodyFingerprint(session, body)
    ) {
      throw new Error('Bot task admission revoked')
    }
  }
  const outcome = await sendAgentTurn({
    kind: 'structured-session',
    host,
    sessionId: session,
    callerKey: structuredPointerCallerKey(dispatch.id),
    admissionOnly: true,
    turn: {
      body,
      operationId: row.message,
      expectedRuntimeFence: live.currentFence,
      delivery: 'now',
      admitting,
      beforeRun: admitting
    }
  })
  if (outcome.kind === 'refused' || outcome.clientMessageId !== row.message) {
    await store.observe(
      task,
      row.dispatch,
      null,
      'failure',
      outcome.kind === 'refused' ? outcome.refusal.message : 'Message identity changed'
    )
  }
  return receipt()
}

async function reconcileTurn(
  runtime: OrcaRuntimeService,
  store: ReturnType<typeof supervisionClient>,
  row: SupervisedReceipt,
  revalidate?: () => void
) {
  const { task, session } = row
  if (row.state === 'running' && row.message && row.fingerprint && row.dispatch) {
    await runtime.ensureStructuredAgentSessionHost()
    const host = getStructuredAgentSessionHost()
    if (!host) {
      throw new Error('Session host unavailable. Retry status to reconnect.')
    }
    const send = {
      sessionId: session,
      clientMessageId: row.message,
      fingerprint: row.fingerprint
    }
    const observed = await observeStructuredSend(
      host,
      send,
      { withoutToolOutput: true },
      { signal: AbortSignal.timeout(10000) }
    )
    const placed = structuredAgentSessionSendTurn(observed.journal, send)
    if (placed.kind === 'turn') {
      const outcome =
        placed.turn.state === 'running' ? null : readAgentJournalTurnOutcome(placed.turn)
      const asking = outcome === 'success' && (await observed.asking(placed.itemId)) !== null
      revalidate?.()
      await store.observe(
        task,
        row.dispatch,
        placed.itemId,
        asking
          ? 'waiting'
          : outcome === 'success'
            ? 'success'
            : outcome || placed.turn.state === 'interrupted'
              ? 'failure'
              : 'waiting',
        structuredAgentSessionTurnReply(observed.journal.items, placed.itemId)?.prose ?? ''
      )
    } else if (['shared', 'edited', 'refused', 'none'].includes(placed.kind)) {
      revalidate?.()
      await store.observe(task, row.dispatch, row.turn, 'failure', placed.kind)
    }
  }
}
