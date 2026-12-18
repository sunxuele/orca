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

const latestEvent = z.object({
  plan_id: z.string(),
  created_at: z.string()
})

const dispatchAssignee = z.object({
  task_id: z.string(),
  assignee_orca_session_id: z.string().nullable().optional()
})

/** All persisted team plans, newest event first, projected for the project-level dashboard cards. */
export function readTeamDashboardPlans(db: OrchestrationDb): TeamDashboardPlan[] {
  const plans = readTeamPlans(db)
  if (plans.length === 0) {
    return []
  }
  const events = readLatestPlanEvents(db)
  const workerSessions = readWorkerSessionIds(db, [
    ...new Set(plans.flatMap((plan) => plan.steps.map((step) => step.taskId)))
  ])
  return plans
    .map((plan) => projectPlan(plan, events.get(plan.id), workerSessions))
    .sort(
      (left, right) =>
        Date.parse(right.updatedAt) - Date.parse(left.updatedAt) ||
        left.planId.localeCompare(right.planId)
    )
}

type TeamPlanReview = NonNullable<TeamPlan['steps'][number]['review']>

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
  const entries: TeamStepHistoryEntry[] = step.history.map((entry, index) => ({
    taskId: entry.taskId,
    attempt: entry.attempt ?? Math.max(1, step.attempt - (step.history.length - index)),
    status: entry.status,
    assignedAt: entry.assignedAt ?? null,
    reportedAt: entry.reportedAt ?? null,
    reviewedAt: entry.reviewedAt ?? null,
    report: entry.report ?? null,
    // 旧版审核没有 reviewedAt，无法确认归属轮次，不填充到历史项。
    review: entry.reviewedAt ? (entry.review ?? null) : null,
    error: entry.error ?? null
  }))
  entries.push({
    taskId: step.taskId,
    attempt: step.attempt,
    status: step.status,
    assignedAt: step.assignedAt ?? null,
    reportedAt: step.reportedAt ?? null,
    reviewedAt: step.reviewedAt ?? null,
    report: step.report ?? null,
    review: currentStepReview(step),
    error: step.error ?? null
  })
  return entries
}

/** 旧版重跑/返工后残留的 review 没有 reviewedAt；只信任带时间的新审核或已接受轮的 accept。 */
function currentStepReview(step: TeamPlan['steps'][number]): TeamPlanReview | null {
  if (!step.review) {
    return null
  }
  if (step.reviewedAt) {
    return step.review
  }
  return step.status === 'accepted' && step.review.decision === 'accept' ? step.review : null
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
  workerSessions: ReadonlyMap<string, string>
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
        dependsOn: step.dependsOn,
        taskId: step.taskId,
        workerSessionId: workerSessions.get(step.taskId) ?? null,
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

/** Chunked so a large dashboard does not exceed SQLite's variable limit. */
function readWorkerSessionIds(
  db: OrchestrationDb,
  taskIds: readonly string[]
): Map<string, string> {
  const sessions = new Map<string, string>()
  for (let start = 0; start < taskIds.length; start += 400) {
    const batch = taskIds.slice(start, start + 400)
    const placeholders = batch.map(() => '?').join(',')
    const rows = z.array(dispatchAssignee).parse(
      db.db
        .prepare(
          `SELECT task_id, assignee_orca_session_id FROM dispatch_contexts
             WHERE task_id IN (${placeholders}) ORDER BY rowid`
        )
        .all(...batch)
    )
    for (const row of rows) {
      if (row.assignee_orca_session_id) {
        sessions.set(row.task_id, row.assignee_orca_session_id)
      }
    }
  }
  return sessions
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

/** team_events uses SQLite's UTC `YYYY-MM-DD HH:MM:SS`; the card contract uses ISO. */
function toIsoTimestamp(value: string | undefined): string {
  if (!value) {
    return new Date(0).toISOString()
  }
  const iso = value.includes('T') ? value : `${value.replace(' ', 'T')}Z`
  const withZone = /(?:Z|[+-]\d{2}:?\d{2})$/.test(iso) ? iso : `${iso}Z`
  const epoch = Date.parse(withZone)
  return Number.isNaN(epoch) ? new Date(0).toISOString() : new Date(epoch).toISOString()
}
