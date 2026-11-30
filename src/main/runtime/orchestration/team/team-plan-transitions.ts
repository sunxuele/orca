import { randomUUID } from 'node:crypto'
import type { RpcContext } from '../../rpc/core'
import type { OrchestrationSessionCaller } from '../addressing/orchestration-caller-identity'
import type { RepoAgentTeam } from '../../../../shared/repository/repo-agent-team'
import {
  orderedTeamSteps,
  type TeamOperationInput
} from '../../../../shared/rpc-contract/orchestration/team-params'
import { generateId } from '../db/generated-id'
import { getActiveDispatchForTask } from '../db/dispatch-context/task-dispatch-reconciliation'
import type { OrchestrationDb } from '../db/orchestration-db'
import { readTeamPlans, registerTeamTask, type TeamPlan } from './team-store'

export function createTeamPlan(
  operation: Extract<TeamOperationInput, { operation: 'plan' }>,
  ctx: RpcContext,
  caller: OrchestrationSessionCaller,
  team: RepoAgentTeam
): TeamPlan {
  const db = ctx.runtime.getOrchestrationDb()
  if (db.getActiveDispatchForIdentity(caller.address, caller.paneKey ?? undefined)) {
    throw new Error('Workers cannot create team plans')
  }
  if (readTeamPlans(db, caller.sessionId).some((plan) => plan.status === 'active')) {
    throw new Error('Finish or cancel the current plan before submitting another')
  }
  const steps = orderedTeamSteps(operation.steps)
  for (const step of steps) {
    validateConversationChoice(step)
  }
  if (steps.some((step) => !team.workers.some((member) => member.id === step.memberId))) {
    throw new Error('Every step must reference a configured team member')
  }
  const runId =
    db.getCurrentRunForCoordinator(caller)?.id ?? createTeamRun(db, caller, operation.objective)
  const plan: TeamPlan = {
    id: `team_${randomUUID()}`,
    sessionId: caller.sessionId,
    workspaceId: caller.workspaceId,
    runId,
    objective: operation.objective,
    revision: 0,
    status: 'active',
    team,
    steps: steps.map((step) => ({
      ...step,
      taskId: generateId('task'),
      attempt: 1,
      status: 'pending',
      history: []
    }))
  }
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
  parentId?: string
) {
  registerTeamTask(db, step.taskId, plan.id)
  const member = plan.team.workers.find((row) => row.id === step.memberId)!
  const context = step.dependsOn.map((key) => {
    const dependency = plan.steps.find((row) => row.key === key)!
    return { key, report: dependency.report }
  })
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
      context,
      teamPlanId: plan.id,
      memberId: member.id,
      review: step.review,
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
  db: OrchestrationDb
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
  validateConversationChoice(operation)
  if (operation.operation === 'review' && operation.decision === 'accept' && operation.execution) {
    throw new Error('A conversation can only be selected when scheduling work')
  }
  if (operation.operation === 'review') {
    step.review = { decision: operation.decision, reason: operation.reason }
  }
  if (operation.operation === 'review' && operation.decision === 'accept') {
    if (step.report?.outcome !== 'succeeded') {
      throw new Error('Failed results require rework')
    }
    step.status = 'accepted'
    return
  }
  resetTeamSteps(db, plan, step.key)
  if (operation.execution) {
    step.execution = operation.execution
    step.reuseDispatchId = operation.reuseDispatchId
  }
}

/** 指定复用时必须提供目标派发。已有计划的复用模式仍可从存储中读取。 */
function validateConversationChoice(choice: {
  execution?: 'auto' | 'fresh' | 'reuse'
  reuseDispatchId?: string
}) {
  if ((choice.execution === 'reuse') !== Boolean(choice.reuseDispatchId)) {
    throw new Error('Specify reuseDispatchId only with execution: reuse')
  }
}

/** 重跑会同时废弃所有下游验收，保留每次执行的任务和结果。 */
function resetTeamSteps(db: OrchestrationDb, plan: TeamPlan, key: string) {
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
    step.history.push({ taskId: previous, status: step.status, report: step.report })
    step.taskId = generateId('task')
    step.attempt += 1
    step.status = 'pending'
    delete step.report
    delete step.error
    createStepTask(db, plan, step, previous)
  }
  plan.status = 'active'
  delete plan.summary
}
