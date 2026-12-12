// Worker-only: the team command and report transactions keep validation, projection writes,
// request replay rows and mailbox effects in one SQLite transaction off the event loop.
import type { RepoAgentTeam } from '../../../../shared/repository/repo-agent-team'
import type { TeamOperationInput } from '../../../../shared/rpc-contract/orchestration/team-params'
import type { OrchestrationSessionCaller } from '../addressing/orchestration-caller-identity'
import type { OrchestrationDb } from '../db/orchestration-db'
import { runLifecycleWriteTransaction } from '../db/lifecycle-write-transaction-runner'
import { changeTeamPlan, createTeamPlan, requireCoordinatorPlan } from './team-plan-transitions'
import { rememberTeamRequest, teamPlanForTask } from './team-store-worker'
import { writeTeamPlanInWorker } from './team-store-writes'
import type { TeamWakeRequest } from './team-wake'
import type {
  TeamCommandResult,
  TeamReportResult
} from '../db/reader-worker/orchestration-writer-protocol'

export function runTeamCommandInWorker(
  db: OrchestrationDb,
  operation: TeamOperationInput,
  caller: OrchestrationSessionCaller,
  planTeam: RepoAgentTeam | null,
  fingerprint: string,
  carriedReworkReason?: string
): TeamCommandResult {
  if (operation.operation === 'inspect' || operation.operation === 'report') {
    throw new Error(`${operation.operation} is not a team command write`)
  }
  const plan = runLifecycleWriteTransaction(db.db, 'team_command', () => {
    const current =
      operation.operation === 'plan'
        ? createTeamPlan(operation, db, caller, planTeam!)
        : requireCoordinatorPlan(operation, db, caller)
    if (operation.operation !== 'plan') {
      changeTeamPlan(operation, current, db, carriedReworkReason)
    }
    writeTeamPlanInWorker(db, current, operation.operation)
    rememberTeamRequest(db, operation.requestId, caller.sessionId, fingerprint, {
      planId: current.id
    })
    return current
  })
  return { plan }
}

export function runTeamReportInWorker(
  db: OrchestrationDb,
  operation: Extract<TeamOperationInput, { operation: 'report' }>,
  caller: OrchestrationSessionCaller,
  fingerprint: string,
  workerAutoReleaseEnabled: boolean
): TeamReportResult {
  const plan = teamPlanForTask(db, operation.taskId)
  const step = plan?.steps.find((row) => row.taskId === operation.taskId)
  const dispatch = db.getActiveDispatchForIdentity(caller.address, caller.paneKey ?? undefined)
  if (!plan || !step || plan.status !== 'active' || dispatch?.task_id !== step.taskId) {
    throw new Error('Only the current dispatched worker can report this step')
  }
  step.report = {
    outcome: operation.outcome,
    summary: operation.summary,
    artifacts: operation.artifacts
  }
  step.status = 'awaitingReview'
  const recipient = `run:${plan.runId}`
  const wakeKind = operation.outcome === 'failed' ? 'failed' : 'review'
  const wake = {
    kind: wakeKind,
    stepKey: step.key,
    from: caller.address,
    subject:
      wakeKind === 'failed' ? `Team step failed: ${step.key}` : `Team review required: ${step.key}`,
    body:
      wakeKind === 'failed'
        ? `Team step ${step.key} reported failed: ${operation.summary}\nPlan ${plan.id} needs review/rework; inspect the current revision.`
        : JSON.stringify({
            planId: plan.id,
            stepKey: step.key,
            report: step.report,
            next: 'Inspect current revision and review this structured report.'
          }),
    dispatchId: dispatch.id,
    ...(caller.paneKey ? { senderPaneKey: caller.paneKey } : {})
  } satisfies TeamWakeRequest
  db.workerAutoReleaseEnabled = () => workerAutoReleaseEnabled
  return runLifecycleWriteTransaction(db.db, 'team_report', () => {
    const settlement = db.settleWorkerReportInTransaction({
      taskId: step.taskId,
      dispatchId: dispatch.id,
      outcome: operation.outcome,
      result: JSON.stringify(step.report),
      structuredTeamReport: true
    })
    if (settlement.action !== 'settled') {
      throw new Error('Worker report settlement was refused')
    }
    const wakes = writeTeamPlanInWorker(db, plan, 'report', [wake])
    rememberTeamRequest(db, operation.requestId, caller.sessionId, fingerprint, {
      planId: plan.id,
      status: step.status
    })
    return {
      sessionId: plan.sessionId,
      planId: plan.id,
      status: step.status,
      recipient,
      dispatchId: dispatch.id,
      wakeType: wakes[0]?.type === 'escalation' ? 'escalation' : 'status'
    }
  })
}
