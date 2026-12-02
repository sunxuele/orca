import type { ChatRequestError } from '../workers/turn-stops/chat-worker-error-words'
import type { StructuredAgentSessionRequestFailure } from '../../../native-chat/agent-session-wire/observations/structured-agent-session-request-failures'
import type { OrchestrationDb } from '../db/orchestration-db'
import type { DispatchContextRow } from '../db/orchestration-records'
import { getActiveDispatchForTask } from '../db/dispatch-context/task-dispatch-reconciliation'
import { readWorkerPresence } from '../db/worker-presence/worker-presence-store'
import { isTransientTeamModelFailure } from './team-model-service-failure'
import {
  parseRest,
  readRecovery,
  readRecoveryByFreshTask,
  readRecoveryByTask,
  unrefTimer,
  type RecoveryRow
} from './team-recovery-store'
import { installTeamStore, teamPlanForTask, type TeamPlan } from './team-store'

export const TEAM_MODEL_RETRY_BACKOFF_MS = 2_000

type RecoveryStage = 'retry' | 'retry_sent' | 'fresh' | 'done'

type CurrentAttempt = {
  plan: TeamPlan
  step: TeamPlan['steps'][number]
  dispatch: DispatchContextRow
  error: ChatRequestError
}

export type TeamModelFailureEvent = {
  dispatch: DispatchContextRow
  from: string
  error: ChatRequestError
  request: Pick<StructuredAgentSessionRequestFailure, 'id'>
}

type RecoveryEffects = {
  /** Send one retry into the same Dispatch. */
  retrySameDispatch: (attempt: CurrentAttempt) => Promise<void>
  /** Seal the old Dispatch and start this step's fresh attempt; returns its new Task id. */
  startFresh: (
    attempt: CurrentAttempt & { generation: number; fence: string | null }
  ) => Promise<{ taskId?: string }>
  /** Surface a recovery that could not start; null when the normal report already tells the coordinator. */
  notify: (plan: TeamPlan, step: TeamPlan['steps'][number], text: string) => void
}

type RecoveryOptions = {
  backoffMs?: number
  now?: () => number
  setTimer?: (run: () => void, delayMs: number) => { cancel: () => void }
}

/** One retry on the failed Dispatch, then one fresh attempt, then only the coordinator's normal report. */
export class TeamModelRecovery {
  private readonly timers = new Map<string, { cancel: () => void }>()

  constructor(
    private readonly db: OrchestrationDb,
    private readonly effects: RecoveryEffects,
    private readonly options: RecoveryOptions = {}
  ) {
    installTeamStore(db)
  }

  observe(event: TeamModelFailureEvent): void {
    if (!isTransientTeamModelFailure(event.error)) {
      return
    }
    const plan = teamPlanForTask(this.db, event.dispatch.task_id)
    const step = plan?.steps.find((row) => row.taskId === event.dispatch.task_id)
    if (!plan || plan.status !== 'active' || !step || step.status !== 'running') {
      return
    }
    const active = getActiveDispatchForTask(this.db, step.taskId)
    const presence = active ? readWorkerPresence(this.db, active.id) : null
    const rest = presence?.report ? parseRest(presence.report) : undefined
    if (
      !active ||
      active.id !== event.dispatch.id ||
      !presence ||
      presence.presence !== 'resting' ||
      rest?.requestError?.facts?.requestId !== event.request.id
    ) {
      return
    }
    // A fresh attempt that fails again is the end of automatic recovery: its normal report is the notice.
    const parentTaskId = this.db.getTask(step.taskId)?.parent_id
    const fresh =
      readRecoveryByFreshTask(this.db, step.taskId) ??
      (parentTaskId ? readRecoveryByTask(this.db, parentTaskId) : undefined)
    if (fresh && fresh.dispatchId !== active.id) {
      if (fresh.stage !== 'done') {
        this.finish(fresh)
      }
      return
    }
    const failureKey = event.request.id
    const current = readRecovery(this.db, active.id)
    if (!current) {
      this.insert(plan, step, active, failureKey, presence.generation, presence.fence)
      this.arm(active.id, this.options.now?.() ?? Date.now(), this.backoff())
      return
    }
    if (current.stage === 'done' || current.failureKey === failureKey) {
      return
    }
    if (current.stage === 'retry') {
      // A different failure already superseded this one; its own report is the news, not a second retry.
      this.finish(current)
      return
    }
    if (current.stage === 'retry_sent') {
      this.update(current, 'retry_sent', {
        stage: 'fresh',
        failureKey,
        generation: presence.generation,
        fence: presence.fence,
        dueAt: this.options.now?.() ?? Date.now()
      })
      this.arm(active.id, this.options.now?.() ?? Date.now(), 0)
    }
  }

  dispose(): void {
    for (const timer of this.timers.values()) {
      timer.cancel()
    }
    this.timers.clear()
  }

  private backoff(): number {
    return this.options.backoffMs ?? TEAM_MODEL_RETRY_BACKOFF_MS
  }

  private insert(
    plan: TeamPlan,
    step: TeamPlan['steps'][number],
    dispatch: DispatchContextRow,
    failureKey: string,
    generation: number,
    fence: string | null
  ): void {
    const now = this.options.now?.() ?? Date.now()
    this.db.db
      .prepare(
        `INSERT INTO team_worker_recoveries
           (dispatch_id, plan_id, step_key, task_id, failure_key, generation, fence, stage, due_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, 'retry', ?)
         ON CONFLICT(dispatch_id) DO NOTHING`
      )
      .run(
        dispatch.id,
        plan.id,
        step.key,
        step.taskId,
        failureKey,
        generation,
        fence,
        now + this.backoff()
      )
  }

  private update(
    row: RecoveryRow,
    expected: RecoveryStage,
    patch: {
      stage?: RecoveryStage
      failureKey?: string
      generation?: number
      fence?: string | null
      dueAt?: number | null
      freshTaskId?: string | null
    }
  ): boolean {
    const generation = patch.generation ?? row.generation
    const result = this.db.db
      .prepare(
        `UPDATE team_worker_recoveries
            SET stage = ?, failure_key = ?, generation = ?, fence = ?, due_at = ?, fresh_task_id = ?,
                updated_at = datetime('now')
          WHERE dispatch_id = ? AND stage = ? AND generation = ?`
      )
      .run(
        patch.stage ?? row.stage,
        patch.failureKey ?? row.failureKey,
        generation,
        patch.fence === undefined ? row.fence : patch.fence,
        patch.dueAt === undefined ? row.dueAt : patch.dueAt,
        patch.freshTaskId === undefined ? row.freshTaskId : patch.freshTaskId,
        row.dispatchId,
        expected,
        row.generation
      )
    return result.changes > 0
  }

  private finish(row: RecoveryRow): void {
    if (this.update(row, row.stage, { stage: 'done', dueAt: null })) {
      this.timers.get(row.dispatchId)?.cancel()
      this.timers.delete(row.dispatchId)
    }
  }

  private arm(dispatchId: string, from: number, delayMs: number): void {
    this.timers.get(dispatchId)?.cancel()
    const timer = (this.options.setTimer ?? unrefTimer)(
      () => {
        this.timers.delete(dispatchId)
        void this.run(dispatchId).catch((error: unknown) => {
          console.warn('[team] transient model recovery failed', dispatchId, error)
        })
      },
      Math.max(0, from + delayMs - (this.options.now?.() ?? Date.now()))
    )
    this.timers.set(dispatchId, timer)
  }

  private async run(dispatchId: string): Promise<void> {
    const row = readRecovery(this.db, dispatchId)
    if (!row || row.stage === 'done' || row.stage === 'retry_sent') {
      return
    }
    const attempt = this.current(row)
    if (!attempt) {
      this.finish(row)
      return
    }
    if (row.stage === 'retry') {
      try {
        await this.effects.retrySameDispatch(attempt)
        this.update(row, 'retry', { stage: 'retry_sent', dueAt: null })
      } catch (error) {
        console.warn('[team] retrying a transient model failure failed', dispatchId, error)
        const now = this.options.now?.() ?? Date.now()
        this.update(row, 'retry', { stage: 'fresh', dueAt: now })
        this.arm(dispatchId, now, 0)
      }
      return
    }
    try {
      const { taskId } = await this.effects.startFresh({
        ...attempt,
        generation: row.generation,
        fence: row.fence
      })
      if (!taskId) {
        this.finish(row)
        return
      }
      this.update(row, 'fresh', { freshTaskId: taskId, dueAt: null })
    } catch (error) {
      this.finish(row)
      this.effects.notify(
        attempt.plan,
        attempt.step,
        `Automatic recovery could not start a fresh attempt: ${error instanceof Error ? error.message : String(error)}`
      )
    }
  }

  private current(row: RecoveryRow): CurrentAttempt | undefined {
    const plan = teamPlanForTask(this.db, row.taskId)
    const step = plan?.steps.find((entry) => entry.taskId === row.taskId)
    if (!plan || plan.status !== 'active' || !step || step.status !== 'running') {
      return undefined
    }
    const active = getActiveDispatchForTask(this.db, step.taskId)
    const presence = active ? readWorkerPresence(this.db, active.id) : null
    const rest = presence?.report ? parseRest(presence.report) : undefined
    return active &&
      active.id === row.dispatchId &&
      presence?.presence === 'resting' &&
      presence.generation === row.generation &&
      presence.fence === row.fence &&
      rest?.requestError?.facts?.requestId === row.failureKey
      ? {
          plan,
          step,
          dispatch: active,
          error: {
            text: rest.requestError?.text ?? 'The model request failed transiently.',
            ...(rest.requestError?.detail ? { detail: rest.requestError.detail } : {})
          }
        }
      : undefined
  }
}
