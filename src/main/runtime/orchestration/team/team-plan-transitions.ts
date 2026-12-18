import { randomUUID } from 'node:crypto'
import type { OrchestrationSessionCaller } from '../addressing/orchestration-caller-identity'
import type { RepoAgentTeam } from '../../../../shared/repository/repo-agent-team'
import { orderedTeamSteps } from '../../../../shared/rpc-contract/orchestration/team-step-order'
import type { TeamOperationInput } from '../../../../shared/rpc-contract/orchestration/team-params'
import { generateId } from '../db/generated-id'
import { getActiveDispatchForTask } from '../db/dispatch-context/task-dispatch-reconciliation'
import type { OrchestrationDb } from '../db/orchestration-db'
import type { TeamPlan } from './team-plan-types'
import { readTeamPlans, registerTeamTask } from './team-store-worker'
import {
  pinTeamReuseStep,
  resolveNewPlanStepReuse,
  resolveTeamReuseSelection,
  validateTeamReuseRequest
} from './team-reuse'
import { retireTeamWakeForAttemptsInTransaction } from './team-wake'

export function createTeamPlan(
  operation: Extract<TeamOperationInput, { operation: 'plan' }>,
  db: OrchestrationDb,
  caller: OrchestrationSessionCaller,
  team: RepoAgentTeam
): TeamPlan {
  if (db.getActiveDispatchForIdentity(caller.address, caller.paneKey ?? undefined)) {
    throw new Error('Workers cannot create team plans')
  }
  const steps = orderedTeamSteps(operation.steps)
  for (const step of steps) {
    validateTeamReuseRequest(step, { samePlanStep: true })
  }
  if (steps.some((step) => !team.workers.some((member) => member.id === step.memberId))) {
    throw new Error('Every step must reference a configured team member')
  }
  const plan: TeamPlan = {
    id: `team_${randomUUID()}`,
    sessionId: caller.sessionId,
    workspaceId: caller.workspaceId,
    runId: '',
    objective: operation.objective,
    revision: 0,
    status: 'active',
    team,
    steps: steps.map((step) => ({
      ...step,
      // A new plan never guesses a prior workspace conversation; omitted/auto means fresh.
      execution: step.execution === 'auto' ? 'fresh' : step.execution,
      taskId: generateId('task'),
      attempt: 1,
      status: 'pending',
      history: []
    }))
  }
  for (const step of plan.steps) {
    const reuse = resolveNewPlanStepReuse(db, plan, step)
    if (reuse) {
      pinTeamReuseStep(step, reuse)
    }
  }
  plan.runId =
    db.getCurrentRunForCoordinator(caller)?.id ?? createTeamRun(db, caller, operation.objective)
  for (const step of plan.steps) {
    createStepTask(db, plan, step)
  }
  return plan
}

function createTeamRun(db: OrchestrationDb, caller: OrchestrationSessionCaller, objective: string) {
  const runId = generateId('run')
  db.insertRunRow(runId, {
    objective,
    coordinatorHandle: caller.terminalHandle,
    coordinatorPaneKey: caller.paneKey,
    coordinatorOrcaSessionId: caller.orcaSessionId
  })
  return runId
}

function createStepTask(
  db: OrchestrationDb,
  plan: TeamPlan,
  step: TeamPlan['steps'][number],
  parentId?: string,
  reworkReason?: string
) {
  registerTeamTask(db, step.taskId, plan.id)
  step.assignedAt = new Date().toISOString()
  const member = plan.team.workers.find((row) => row.id === step.memberId)!
  const dependencies = step.dependsOn.map((key) => ({
    key,
    taskId: plan.steps.find((row) => row.key === key)!.taskId
  }))
  db.createTask({
    id: step.taskId,
    runId: plan.runId,
    parentId,
    taskTitle: step.key,
    displayName: `${member.agent} · ${step.key}`,
    spec: JSON.stringify({
      objective: step.objective,
      responsibility: member.responsibility,
      acceptance: step.acceptance,
      ...(dependencies.length ? { dependencies } : {}),
      ...(reworkReason ? { reworkReason } : {}),
      teamPlanId: plan.id,
      memberId: member.id,
      report: {
        command: 'orca orchestration team --spec-file <file> --json',
        body: {
          operation: 'report',
          requestId: '<new UUID>',
          taskId: step.taskId,
          outcome: 'succeeded|failed',
          summary: '<result and verification>',
          artifacts: [{ path: '<file>', description: '<deliverable>' }]
        }
      }
    })
  })
}

export function requireCoordinatorPlan(
  operation: Exclude<TeamOperationInput, { operation: 'plan' | 'inspect' | 'report' }>,
  db: OrchestrationDb,
  caller: OrchestrationSessionCaller
) {
  const plan = readTeamPlans(db, caller.sessionId).find((row) => row.id === operation.planId)
  if (!plan) {
    throw new Error('Only the owning coordinator can change this plan')
  }
  if (plan.revision !== operation.expectedRevision) {
    throw new Error('Plan revision changed. Inspect before retrying')
  }
  if (operation.operation !== 'rerun' && plan.status !== 'active') {
    throw new Error('Plan is already closed')
  }
  return plan
}

export function changeTeamPlan(
  operation: Exclude<TeamOperationInput, { operation: 'plan' | 'inspect' | 'report' }>,
  plan: TeamPlan,
  db: OrchestrationDb,
  carriedReworkReason?: string
) {
  if (operation.operation === 'cancel') {
    plan.status = 'cancelled'
    plan.summary = operation.reason
    return
  }
  if (operation.operation === 'finalize') {
    if (plan.steps.some((step) => step.status !== 'accepted')) {
      throw new Error('Every step must be accepted before finalizing')
    }
    plan.status = 'completed'
    plan.summary = operation.summary
    return
  }
  const step = plan.steps.find((row) => row.key === operation.stepKey)
  if (!step) {
    throw new Error('Unknown team step')
  }
  if (operation.operation === 'review' && step.status !== 'awaitingReview') {
    throw new Error('Step has no structured report to review')
  }
  validateTeamReuseRequest(operation)
  if (
    operation.operation === 'review' &&
    operation.decision === 'accept' &&
    (operation.execution ||
      operation.reusePlanId ||
      operation.reuseStepKey ||
      operation.reuseDispatchId)
  ) {
    throw new Error('A conversation can only be selected when scheduling work')
  }
  if (operation.operation === 'review') {
    step.review = { decision: operation.decision, reason: operation.reason }
    step.reviewedAt = new Date().toISOString()
  }
  if (operation.operation === 'review' && operation.decision === 'accept') {
    if (step.report?.outcome !== 'succeeded') {
      throw new Error('Failed results require rework')
    }
    step.status = 'accepted'
    return
  }
  const execution = operation.execution ?? 'auto'
  const reuse =
    execution === 'reuse' ? resolveTeamReuseSelection(db, plan, step, operation) : undefined
  resetTeamSteps(
    db,
    plan,
    step.key,
    carriedReworkReason ?? (operation.operation === 'review' ? operation.reason : undefined)
  )
  step.execution = execution
  if (reuse) {
    pinTeamReuseStep(step, reuse)
  } else {
    delete step.reusePlanId
    delete step.reuseStepKey
    delete step.reuseDispatchId
  }
}

/** 重跑会同时废弃所有下游验收，保留每次执行的任务和结果。 */
function resetTeamSteps(db: OrchestrationDb, plan: TeamPlan, key: string, reworkReason?: string) {
  const affected = new Set([key])
  for (const step of plan.steps) {
    if (step.dependsOn.some((dependency) => affected.has(dependency))) {
      affected.add(step.key)
    }
  }
  if (
    plan.steps.some((step) => affected.has(step.key) && getActiveDispatchForTask(db, step.taskId))
  ) {
    throw new Error('Wait for affected workers to settle before rerunning')
  }
  for (const step of plan.steps) {
    if (!affected.has(step.key)) {
      continue
    }
    const previous = step.taskId
    // The replaced attempt's unread/queued wake must not be reviewed again after recovery.
    retireTeamWakeForAttemptsInTransaction(db, plan.id, [previous])
    step.history.push({
      taskId: previous,
      status: step.status,
      attempt: step.attempt,
      ...(step.report ? { report: step.report } : {}),
      ...(step.error ? { error: step.error } : {}),
      ...(step.review ? { review: step.review } : {}),
      ...(step.assignedAt ? { assignedAt: step.assignedAt } : {}),
      ...(step.reportedAt ? { reportedAt: step.reportedAt } : {}),
      ...(step.reviewedAt ? { reviewedAt: step.reviewedAt } : {})
    })
    step.taskId = generateId('task')
    step.attempt += 1
    step.status = 'pending'
    delete step.report
    delete step.error
    // 上轮审核随历史归档，新一轮不继承；返工原因仍经新任务 spec 传给执行方。
    delete step.review
    delete step.assignedAt
    delete step.reportedAt
    delete step.reviewedAt
    // A same-plan dependency will be accepted again; select its new attempt at scheduling.
    if (step.reusePlanId === plan.id) {
      delete step.reuseDispatchId
    }
    // Only the reviewed step carries this attempt's rework opinion; downstream resets stay self-contained.
    createStepTask(db, plan, step, previous, step.key === key ? reworkReason : undefined)
  }
  plan.status = 'active'
  delete plan.summary
}
