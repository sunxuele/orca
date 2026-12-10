import { randomUUID } from 'node:crypto'
import type { OrcaRuntimeService } from '../../orca-runtime'
import type { OrchestrationDb } from '../db/orchestration-db'
import { getActiveDispatchForTask } from '../db/dispatch-context/task-dispatch-reconciliation'
import { readWorkerPresence } from '../db/worker-presence/worker-presence-store'
import { redactFailure } from '../workers/turn-stops/worker-turn-stop-wording'
import { teamStepPreamble } from './team-dispatch-prompt'
import { executeTeamOperation, runQueuedTeam, teamCoordinatorContext } from './team-runtime'
import { isTransientTeamModelFailure } from './team-model-service-failure'
import { TeamModelRecovery, type TeamModelFailureEvent } from './team-transient-model-recovery'
import { readTeamPlans, writeTeamPlan, type TeamPlan } from './team-store'

type RecoveryRuntime = Pick<
  OrcaRuntimeService,
  | 'getOrchestrationDb'
  | 'getRuntimeId'
  | 'getTerminalOrchestrationCliTarget'
  | 'notifyMessageArrived'
>

const recoveries = new WeakMap<OrchestrationDb, TeamModelRecovery>()

/** One automatic recovery per team Dispatch: retry it in place, then hand the step to a fresh attempt. */
export function recoverTeamWorkerModelFailure(
  runtime: RecoveryRuntime,
  event: TeamModelFailureEvent
): void {
  if (!isTransientTeamModelFailure(event.error)) {
    return
  }
  const db = runtime.getOrchestrationDb()
  let recovery = recoveries.get(db)
  if (!recovery) {
    recovery = new TeamModelRecovery(db, {
      retrySameDispatch: async (attempt) => {
        const task = db.getTask(attempt.step.taskId)
        if (!task) {
          throw new Error(`Task ${attempt.step.taskId} is missing`)
        }
        const brief = teamStepPreamble({
          db,
          taskId: attempt.step.taskId,
          dispatchId: attempt.dispatch.id,
          taskSpec: task.spec,
          cli:
            runtime.getTerminalOrchestrationCliTarget(attempt.dispatch.assignee_handle ?? '')
              .cliCommand ?? 'orca'
        })
        const body = [
          'Orca retry after a transient model error.',
          `Error: ${redactFailure(attempt.error.text)}`,
          ...(attempt.error.detail
            ? [`Details from the agent: ${redactFailure(attempt.error.detail)}`]
            : []),
          'Continue the same task; do not redo work that is already complete.',
          '',
          brief ??
            `Orca team step ${attempt.step.taskId}\n\nReport with \`orca orchestration team --spec-file <UTF-8 JSON file> --json\` and task ID ${attempt.step.taskId}.`
        ].join('\n')
        const to = `dispatch:${attempt.dispatch.id}`
        db.insertMessage({
          from:
            attempt.dispatch.creator_handle ??
            db.getRun(attempt.dispatch.run_id)?.coordinator_handle ??
            'orca',
          to,
          runId: attempt.dispatch.run_id,
          subject: 'Retry after transient model error',
          body,
          type: 'status'
        })
        runtime.notifyMessageArrived(to, 'status')
      },
      startFresh: (attempt) =>
        startFreshRecoveredTeamStep({
          // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the hook runs on the live OrcaRuntimeService; this narrow view only keeps the recovery module testable.
          runtime: runtime as unknown as OrcaRuntimeService,
          planId: attempt.plan.id,
          stepKey: attempt.step.key,
          dispatchId: attempt.dispatch.id,
          generation: attempt.generation,
          fence: attempt.fence,
          expectedRevision: attempt.plan.revision
        }),
      notify: (plan, step, text) => notifyRecoveryFailed(runtime, db, plan, step, text)
    })
    recoveries.set(db, recovery)
  }
  recovery.observe(event)
}

function notifyRecoveryFailed(
  runtime: RecoveryRuntime,
  db: OrchestrationDb,
  plan: TeamPlan,
  step: TeamPlan['steps'][number],
  text: string
): void {
  const to = `run:${plan.runId}`
  db.insertMessage({
    from: 'orca',
    to,
    runId: plan.runId,
    subject: `Team recovery needs you: ${step.key}`,
    body: text,
    type: 'escalation'
  })
  runtime.notifyMessageArrived(to, 'escalation')
}

/** A second transient failure on one Dispatch: seal it, then let this step's fresh attempt take over. */
export async function startFreshRecoveredTeamStep(args: {
  runtime: OrcaRuntimeService
  planId: string
  stepKey: string
  dispatchId: string
  generation: number
  fence: string | null
  expectedRevision: number
}): Promise<{ taskId?: string }> {
  const db = args.runtime.getOrchestrationDb()
  return runQueuedTeam(db, async () => {
    const plan = readTeamPlans(db).find((row) => row.id === args.planId)
    const step = plan?.steps.find((row) => row.key === args.stepKey)
    if (!plan || plan.status !== 'active' || plan.revision !== args.expectedRevision || !step) {
      return {}
    }
    if (step.status !== 'running') {
      return {}
    }
    const active = getActiveDispatchForTask(db, step.taskId)
    const presence = active ? readWorkerPresence(db, active.id) : null
    if (
      !active ||
      active.id !== args.dispatchId ||
      active.task_id !== step.taskId ||
      presence?.generation !== args.generation ||
      presence.fence !== args.fence
    ) {
      return {}
    }
    try {
      // Sealing keeps the old chat, workspace and its retained terminal; the step gets a new Task.
      db.abandonWorkerDispatch(active.id, args.runtime.getRuntimeId(), 'transient model failure')
    } catch (error) {
      console.warn('[team] sealing a transiently failed dispatch failed', active.id, error)
      return {}
    }
    const carriedReworkReason = readTaskReworkReason(db.getTask(step.taskId)?.spec)
    try {
      args.runtime.withdrawStaleChatMail([`dispatch:${active.id}`])
    } catch (error) {
      console.warn('[team] withdrawing stale mail of a sealed dispatch failed', active.id, error)
    }
    try {
      await executeTeamOperation(
        {
          operation: 'rerun',
          requestId: randomUUID(),
          planId: plan.id,
          expectedRevision: args.expectedRevision,
          stepKey: step.key,
          execution: 'fresh'
        },
        await teamCoordinatorContext(args.runtime, plan.sessionId),
        carriedReworkReason ? { carriedReworkReason } : {}
      )
    } catch (error) {
      const latest = readTeamPlans(db).find((row) => row.id === plan.id)
      if (latest?.revision === args.expectedRevision) {
        const failed = latest.steps.find((row) => row.key === step.key)
        if (failed) {
          failed.status = 'failed'
          failed.error = `Automatic recovery could not start a fresh attempt: ${
            error instanceof Error ? error.message : String(error)
          }`
          await writeTeamPlan(db, latest, 'recovery-failed')
        }
      }
      throw error
    }
    const latest = readTeamPlans(db).find((row) => row.id === plan.id)
    const freshStep = latest?.steps.find((row) => row.key === step.key)
    if (freshStep?.status === 'failed') {
      throw new Error(freshStep.error ?? 'The fresh attempt could not start')
    }
    return { taskId: freshStep?.taskId }
  })
}

function readTaskReworkReason(spec: string | undefined): string | undefined {
  if (!spec) {
    return undefined
  }
  try {
    const parsed: unknown = JSON.parse(spec)
    return parsed &&
      typeof parsed === 'object' &&
      'reworkReason' in parsed &&
      typeof parsed.reworkReason === 'string'
      ? parsed.reworkReason
      : undefined
  } catch {
    return undefined
  }
}
