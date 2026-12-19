import { z } from 'zod'
import { lazyZodSchema } from '../schema/lazy-zod-schema'

export const TEAM_DASHBOARD_PLAN_STATUSES = ['active', 'completed', 'cancelled'] as const
export const TEAM_DASHBOARD_STEP_STATUSES = [
  'pending',
  'running',
  'awaitingReview',
  'accepted',
  'failed'
] as const

const nullableText = z.string().nullable()

/** One plan-card step, resolved from the plan's roster order and latest dispatch. */
export const TeamDashboardStepState = z.object({
  key: z.string(),
  memberId: z.string(),
  /** Roster position, e.g. worker-1, worker-2. */
  role: z.string(),
  agent: z.string(),
  model: nullableText,
  effort: nullableText,
  responsibility: z.string(),
  objective: z.string(),
  status: z.enum(TEAM_DASHBOARD_STEP_STATUSES),
  attempt: z.number().int().nonnegative(),
  /** 当前实际执行序号；未派发为 null。 */
  executionNumber: z.number().int().nonnegative().nullable().optional(),
  dependsOn: z.array(z.string()),
  taskId: z.string(),
  workerSessionId: nullableText,
  reportSummary: nullableText,
  error: nullableText,
  reviewDecision: z.enum(['accept', 'rework']).nullable(),
  reviewReason: nullableText
})
export type TeamDashboardStep = z.infer<typeof TeamDashboardStepState>

export const TeamDashboardProgressState = z.object({
  total: z.number().int().nonnegative(),
  accepted: z.number().int().nonnegative(),
  running: z.number().int().nonnegative(),
  awaitingReview: z.number().int().nonnegative(),
  pending: z.number().int().nonnegative(),
  failed: z.number().int().nonnegative()
})
export type TeamDashboardProgress = z.infer<typeof TeamDashboardProgressState>

/** The coordinator node a project-level team card hangs its steps from. */
export const TeamDashboardCoordinatorState = z.object({
  agent: z.string(),
  model: nullableText,
  effort: nullableText,
  responsibility: z.string(),
  sessionId: z.string()
})
export type TeamDashboardCoordinator = z.infer<typeof TeamDashboardCoordinatorState>

/** Project-level team plan card; includes active, completed and cancelled plans. */
export const TeamDashboardPlanState = z.object({
  planId: z.string(),
  /** Coordinator session ID. */
  sessionId: z.string(),
  workspaceId: z.string(),
  repoId: z.string(),
  objective: z.string(),
  status: z.enum(TEAM_DASHBOARD_PLAN_STATUSES),
  revision: z.number().int().nonnegative(),
  summary: nullableText,
  /** ISO timestamp of the plan's latest team event. */
  updatedAt: z.string(),
  progress: TeamDashboardProgressState,
  coordinator: TeamDashboardCoordinatorState,
  steps: z.array(TeamDashboardStepState)
})
export type TeamDashboardPlan = z.infer<typeof TeamDashboardPlanState>

/** A coordinator or worker chat a team-task card can focus. */
export type TeamDashboardRevealArgs = {
  worktreeId: string
  sessionId: string
}

/** 面板按计划步骤查看历史时使用的只读请求参数。 */
export const TeamStepHistoryRequestState = lazyZodSchema(() =>
  z.object({
    planId: z.string().min(1),
    stepKey: z.string().min(1)
  })
)
export type TeamStepHistoryRequest = z.infer<typeof TeamStepHistoryRequestState>

const TeamStepHistoryReportState = lazyZodSchema(() =>
  z.object({
    outcome: z.enum(['succeeded', 'failed']),
    summary: z.string(),
    artifacts: z.array(z.object({ path: z.string(), description: z.string() }))
  })
)
const TeamStepHistoryReviewState = lazyZodSchema(() =>
  z.object({
    decision: z.enum(['accept', 'rework']),
    reason: z.string()
  })
)

/** 一轮步骤执行的只读投影，旧记录缺失的审核和时间保持 null。 */
export const TeamStepHistoryEntryState = lazyZodSchema(() =>
  z.object({
    taskId: z.string(),
    attempt: z.number().int().nonnegative(),
    status: z.string(),
    assignedAt: nullableText,
    reportedAt: nullableText,
    reviewedAt: nullableText,
    report: TeamStepHistoryReportState.nullable(),
    review: TeamStepHistoryReviewState.nullable(),
    error: nullableText,
    executionNumber: z.number().int().nonnegative().nullable().optional(),
    startedAt: nullableText.optional(),
    workerSessionId: nullableText.optional(),
    terminationReason: nullableText.optional(),
    resetByStepKey: nullableText.optional()
  })
)
export type TeamStepHistoryEntry = z.infer<typeof TeamStepHistoryEntryState>
