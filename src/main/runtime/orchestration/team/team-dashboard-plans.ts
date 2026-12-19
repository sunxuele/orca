import { z } from 'zod'
import type { OrchestrationDb } from '../db/orchestration-db'
import type { RepoAgentTeam } from '../../../../shared/repository/repo-agent-team'
import {
  TeamDashboardPlanState,
  type TeamDashboardPlan,
  type TeamDashboardProgress,
  type TeamStepHistoryEntry
} from '../../../../shared/orchestration/team-dashboard-plans'
import { getRepoIdFromWorktreeId } from '../../../../shared/worktree/id'
import {
  normalizeWorkspaceSessionKeyToWorkspaceId,
  parseWorkspaceKey
} from '../../../../shared/workspace/identity/workspace-scope'
import { TeamPlanState, installTeamStore, readTeamPlans, type TeamPlan } from './team-store'
import {
  currentExecutionNumber,
  currentStepReview,
  dependencyResetSource,
  hasExecutionEvidence,
  historyEntryReview,
  readTaskExecutions,
  readTaskSpecs,
  toIsoTimestamp,
  type StepExecutionFacts
} from './team-dashboard-step-execution'

const latestEvent = z.object({
  plan_id: z.string(),
  created_at: z.string()
})

/** All persisted team plans, newest event first, projected for the project-level dashboard cards. */
export function readTeamDashboardPlans(db: OrchestrationDb): TeamDashboardPlan[] {
  const plans = readTeamPlans(db)
  if (plans.length === 0) {
    return []
  }
  const events = readLatestPlanEvents(db)
  const taskIds = [
    ...new Set(
      plans.flatMap((plan) =>
        plan.steps.flatMap((step) => [...step.history.map((entry) => entry.taskId), step.taskId])
      )
    )
  ]
  const executions = readTaskExecutions(db, taskIds)
  return plans
    .map((plan) => projectPlan(plan, events.get(plan.id), executions))
    .sort(
      (left, right) =>
        Date.parse(right.updatedAt) - Date.parse(left.updatedAt) ||
        left.planId.localeCompare(right.planId)
    )
}

/** 按计划步骤只读投影旧到新的历史轮次（含当前轮）；旧记录缺失的字段不推断、不伪造。 */
export function readTeamStepHistory(
  db: OrchestrationDb,
  planId: string,
  stepKey: string
): TeamStepHistoryEntry[] {
  const plan = readTeamPlan(db, planId)
  const step = plan?.steps.find((row) => row.key === stepKey)
  if (!step) {
    return []
  }
  const taskIds = [...step.history.map((entry) => entry.taskId), step.taskId]
  const executions = readTaskExecutions(db, taskIds)
  const taskSpecs = step.history.length > 0 ? readTaskSpecs(db, taskIds) : new Map<string, string>()
  let executionNumber = 0
  const entries = step.history.map((entry, index): TeamStepHistoryEntry => {
    const review = historyEntryReview(entry)
    const executed = hasExecutionEvidence(entry, review, entry.taskId, executions)
    if (executed) {
      executionNumber += 1
    }
    const facts = executed ? executions.get(entry.taskId) : undefined
    const nextTaskId = step.history[index + 1]?.taskId ?? step.taskId
    return {
      taskId: entry.taskId,
      attempt: entry.attempt ?? Math.max(1, step.attempt - (step.history.length - index)),
      status: entry.status,
      assignedAt: entry.assignedAt ?? null,
      reportedAt: entry.reportedAt ?? null,
      reviewedAt: entry.reviewedAt ?? null,
      report: entry.report ?? null,
      review,
      error: entry.error ?? null,
      executionNumber: executed ? executionNumber : null,
      startedAt: facts?.startedAt ?? null,
      workerSessionId: facts?.workerSessionId ?? null,
      terminationReason: facts?.terminationReason ?? null,
      resetByStepKey: dependencyResetSource(entry.taskId, nextTaskId, taskSpecs, step.dependsOn)
    }
  })
  const review = currentStepReview(step)
  const executed = hasExecutionEvidence(step, review, step.taskId, executions)
  const facts = executed ? executions.get(step.taskId) : undefined
  entries.push({
    taskId: step.taskId,
    attempt: step.attempt,
    status: step.status,
    assignedAt: step.assignedAt ?? null,
    reportedAt: step.reportedAt ?? null,
    reviewedAt: step.reviewedAt ?? null,
    report: step.report ?? null,
    review,
    error: step.error ?? null,
    executionNumber: executed ? executionNumber + 1 : null,
    startedAt: facts?.startedAt ?? null,
    workerSessionId: facts?.workerSessionId ?? null,
    terminationReason: facts?.terminationReason ?? null,
    resetByStepKey: null
  })
  return entries
}

/** 历史按需读取只查单条计划，复用现有表安装与计划校验。 */
function readTeamPlan(db: OrchestrationDb, planId: string): TeamPlan | undefined {
  installTeamStore(db)
  const row = z
    .object({ state: z.unknown() })
    .optional()
    .parse(db.db.prepare('SELECT state FROM team_plans WHERE id = ?').get(planId))
  return typeof row?.state === 'string' ? TeamPlanState.parse(JSON.parse(row.state)) : undefined
}

function projectPlan(
  plan: TeamPlan,
  updatedAt: string | undefined,
  executions: ReadonlyMap<string, StepExecutionFacts>
): TeamDashboardPlan {
  const progress: TeamDashboardProgress = {
    total: plan.steps.length,
    accepted: 0,
    running: 0,
    awaitingReview: 0,
    pending: 0,
    failed: 0
  }
  for (const step of plan.steps) {
    progress[step.status] += 1
  }
  return TeamDashboardPlanState.parse({
    planId: plan.id,
    sessionId: plan.sessionId,
    workspaceId: plan.workspaceId,
    repoId: repoIdForWorkspace(plan.workspaceId),
    objective: plan.objective,
    status: plan.status,
    revision: plan.revision,
    summary: plan.summary ?? null,
    updatedAt: toIsoTimestamp(updatedAt),
    progress,
    coordinator: {
      agent: plan.team.coordinator.agent,
      model: plan.team.coordinator.model ?? null,
      effort: plan.team.coordinator.effort ?? null,
      responsibility: plan.team.coordinator.responsibility,
      sessionId: plan.sessionId
    },
    steps: plan.steps.map((step) => {
      const role = workerRole(plan.team, step.memberId)
      const review = currentStepReview(step)
      return {
        key: step.key,
        memberId: step.memberId,
        role: role.role,
        agent: role.member?.agent ?? 'unknown',
        model: role.member?.model ?? null,
        effort: role.member?.effort ?? null,
        responsibility: role.member?.responsibility ?? '',
        objective: step.objective,
        status: step.status,
        attempt: step.attempt,
        executionNumber: currentExecutionNumber(step, executions),
        dependsOn: step.dependsOn,
        taskId: step.taskId,
        workerSessionId: executions.get(step.taskId)?.workerSessionId ?? null,
        reportSummary: step.report?.summary ?? null,
        error: step.error ?? null,
        reviewDecision: review?.decision ?? null,
        reviewReason: review?.reason ?? null
      }
    })
  })
}

function readLatestPlanEvents(db: OrchestrationDb): Map<string, string> {
  const rows = z
    .array(latestEvent)
    .parse(
      db.db
        .prepare('SELECT plan_id, MAX(created_at) AS created_at FROM team_events GROUP BY plan_id')
        .all()
    )
  return new Map(rows.map((row) => [row.plan_id, row.created_at]))
}

function workerRole(team: RepoAgentTeam, memberId: string) {
  const index = team.workers.findIndex((worker) => worker.id === memberId)
  return index === -1
    ? { role: 'worker', member: undefined }
    : { role: `worker-${index + 1}`, member: team.workers[index] }
}

/** Folder workspaces keep their folder id; worktrees and host-qualified ids keep their repo id. */
function repoIdForWorkspace(workspaceId: string): string {
  const normalized = normalizeWorkspaceSessionKeyToWorkspaceId(workspaceId)
  const scope = parseWorkspaceKey(normalized)
  return scope?.type === 'folder' ? scope.folderWorkspaceId : getRepoIdFromWorktreeId(normalized)
}
