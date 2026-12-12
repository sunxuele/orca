import type { OrchestrationDb } from '../db/orchestration-db'
import type { MessageType } from '../db/orchestration-records'
import {
  TEAM_WAKE_EVENT_MESSAGE_TYPE,
  teamWakeEventMessageId,
  type TeamWakeEventKind,
  type TeamWakeEventPayload
} from '../../../../shared/orchestration/team-wake-events'
import type { TeamPlan } from './team-plan-types'

/** A wake event is durable mailbox mail written with the plan revision that caused it. */
export type TeamWakeRequest = {
  kind: TeamWakeEventKind
  /** The plan step this event belongs to; a plan write resolves the attempt from it. */
  stepKey: string
  from: string
  subject: string
  body: string
  /** The worker Dispatch a report came from, when the event has one. */
  dispatchId?: string
  senderPaneKey?: string
}

export type TeamWakeNotice = {
  messageId: string
  recipient: string
  type: MessageType
  planId: string
  stepKey: string
}

/** Runs inside the same transaction as the authoritative plan write; an inactive plan enqueues nothing. */
export function insertTeamWakeInTransaction(
  db: OrchestrationDb,
  plan: TeamPlan,
  step: TeamPlan['steps'][number],
  request: TeamWakeRequest
): TeamWakeNotice | null {
  if (plan.status !== 'active') {
    return null
  }
  const id = teamWakeEventMessageId({ kind: request.kind, taskId: step.taskId })
  const existing = db.getMessageById(id)
  if (existing) {
    return {
      messageId: existing.id,
      recipient: existing.to_handle,
      type: existing.type,
      planId: plan.id,
      stepKey: step.key
    }
  }
  const recipient = `run:${plan.runId}`
  const payload: TeamWakeEventPayload = {
    teamPlanId: plan.id,
    stepKey: step.key,
    taskId: step.taskId,
    attempt: step.attempt,
    revision: plan.revision,
    kind: request.kind,
    ...(request.dispatchId ? { dispatchId: request.dispatchId } : {})
  }
  db.insertMessage({
    id,
    from: request.from,
    to: recipient,
    runId: plan.runId,
    subject: request.subject,
    body: request.body,
    type: TEAM_WAKE_EVENT_MESSAGE_TYPE[request.kind],
    // A normal status is an FYI; these events must start an idle coordinator at once.
    priority: request.kind === 'question' ? 'normal' : 'high',
    payload: JSON.stringify(payload),
    ...(request.dispatchId ? { senderDispatchId: request.dispatchId } : {}),
    ...(request.senderPaneKey ? { senderPaneKey: request.senderPaneKey } : {})
  })
  return {
    messageId: id,
    recipient,
    type: TEAM_WAKE_EVENT_MESSAGE_TYPE[request.kind],
    planId: plan.id,
    stepKey: step.key
  }
}

type WakeNotifier = { notifyMessageArrived: (handle: string, type?: string) => void }

/** Delivery starts the coordinator's own chat turn when idle and queues behind a running one. */
export function notifyTeamWakes(runtime: WakeNotifier, notices: readonly TeamWakeNotice[]): void {
  for (const notice of notices) {
    runtime.notifyMessageArrived(notice.recipient, notice.type)
  }
}

/** A step that cannot continue: the run's coordinator must inspect and rerun it. */
export function teamStepFailureWake(
  plan: TeamPlan,
  step: TeamPlan['steps'][number]
): TeamWakeRequest {
  return {
    kind: 'failed',
    stepKey: step.key,
    from: 'orca',
    subject: `Team step failed: ${step.key}`,
    body: `Team step ${step.key} failed: ${step.error ?? 'unknown error'}\nInspect plan ${plan.id}, then rerun the step.`
  }
}

/** Whether this attempt already alerted its coordinator: a worker stop contributes its own escalation. */
export function teamFailureNoticeExists(
  db: OrchestrationDb,
  plan: TeamPlan,
  taskId: string
): boolean {
  return (
    db.db
      .prepare(
        `SELECT 1 FROM messages
          WHERE to_handle = ? AND type = 'escalation' AND json_valid(payload)
            AND json_extract(payload, '$.taskId') = ? LIMIT 1`
      )
      .get(`run:${plan.runId}`, taskId) !== undefined
  )
}

/** Retire an attempt's unread review/failure wakes when a rerun replaces its Task. */
export function retireTeamWakeForAttemptsInTransaction(
  db: OrchestrationDb,
  planId: string,
  taskIds: readonly string[]
): void {
  if (taskIds.length === 0) {
    return
  }
  db.db
    .prepare(
      `UPDATE messages SET read = 1
        WHERE read = 0 AND json_valid(payload)
          AND json_extract(payload, '$.teamPlanId') = ?
          AND json_extract(payload, '$.taskId') IN (${taskIds.map(() => '?').join(',')})
          AND (type IN ('worker_done', 'escalation', 'question')
               OR (type = 'status' AND priority = 'high'))`
    )
    .run(planId, ...taskIds)
}
