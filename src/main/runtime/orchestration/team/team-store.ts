import { z } from 'zod'
import { lazyZodSchema } from '../../../../shared/schema/lazy-zod-schema'
import type { OrchestrationDb } from '../db/orchestration-db'
import { orchestrationDbWorker } from '../db/reader-worker/orchestration-reader-client'
import type {
  OrchestrationTeamWrite,
  TeamRemapResult
} from '../db/reader-worker/orchestration-writer-protocol'
import { repoAgentTeamSchema } from '../../../../shared/repository/repo-agent-team'
import { TeamSessionRemapResultState } from './team-session-remap-result'
import type { TeamPlan, TeamSessionBinding } from './team-plan-types'
import type { TeamWakeNotice, TeamWakeRequest } from './team-wake'
import {
  installTeamStore,
  readTeamPlanRows,
  readTeamPlanStateForTask,
  readTeamSessionBindingState
} from './team-store-db'

export type { TeamPlan, TeamSessionBinding } from './team-plan-types'

export {
  installTeamBindingStore,
  installTeamStore,
  registerTeamTask,
  rememberTeamRequest
} from './team-store-db'

const TeamStepReportState = lazyZodSchema(() =>
  z.object({
    outcome: z.enum(['succeeded', 'failed']),
    summary: z.string(),
    artifacts: z.array(z.object({ path: z.string(), description: z.string() }))
  })
)

const TeamStepReviewState = lazyZodSchema(() =>
  z.object({
    decision: z.enum(['accept', 'rework']),
    reason: z.string()
  })
)

/** 旧存档缺少新增时间与审核字段时仍可读取。 */
const TeamStepHistoryState = lazyZodSchema(() =>
  z.object({
    taskId: z.string(),
    status: z.string(),
    attempt: z.number().optional(),
    report: TeamStepReportState.optional(),
    error: z.string().optional(),
    review: TeamStepReviewState.optional(),
    assignedAt: z.string().optional(),
    reportedAt: z.string().optional(),
    reviewedAt: z.string().optional()
  })
)

export const TeamPlanState = lazyZodSchema(() =>
  z.object({
    id: z.string(),
    sessionId: z.string(),
    workspaceId: z.string(),
    runId: z.string(),
    objective: z.string(),
    revision: z.number(),
    status: z.enum(['active', 'completed', 'cancelled']),
    summary: z.string().optional(),
    team: repoAgentTeamSchema,
    steps: z.array(
      z.object({
        key: z.string(),
        memberId: z.string(),
        topic: z.string().optional(),
        /** A new plan stores fresh; rerun/rework may keep auto to prefer this step's prior session. */
        execution: z.enum(['auto', 'fresh', 'reuse']).default('auto'),
        /** Explicit source relation; both are present when reuse crosses plans or steps. */
        reusePlanId: z.string().optional(),
        reuseStepKey: z.string().optional(),
        reuseDispatchId: z.string().optional(),
        objective: z.string(),
        acceptance: z.array(z.string()),
        dependsOn: z.array(z.string()),
        taskId: z.string(),
        attempt: z.number(),
        status: z.enum(['pending', 'running', 'awaitingReview', 'accepted', 'failed']),
        report: TeamStepReportState.optional(),
        error: z.string().optional(),
        history: z.array(TeamStepHistoryState).default([]),
        review: TeamStepReviewState.optional(),
        assignedAt: z.string().optional(),
        reportedAt: z.string().optional(),
        reviewedAt: z.string().optional()
      })
    )
  })
)

export const TeamSessionBindingState = z.object({
  sessionId: z.string(),
  workspaceId: z.string(),
  repoId: z.string(),
  /** The provider the created session actually runs; the plan must be submitted by it. */
  provider: z.string(),
  mode: z.enum(['team', 'none']),
  team: repoAgentTeamSchema.nullable(),
  /** Chosen template for diagnostics; the resolved team above is authoritative. */
  templateId: z.string().nullable().optional()
})

export { parseTeamSessionRemapResult } from './team-session-remap-result'

const TeamRemapWriteResultState = lazyZodSchema(() =>
  z.object({ replayed: z.boolean(), response: TeamSessionRemapResultState })
)

export function readTeamPlans(db: OrchestrationDb, sessionId?: string): TeamPlan[] {
  return readTeamPlanRows(db, sessionId).flatMap((row) =>
    typeof row.state === 'string' ? [TeamPlanState.parse(JSON.parse(row.state))] : []
  )
}

export function readTeamSessionBinding(
  db: OrchestrationDb,
  sessionId: string
): TeamSessionBinding | null {
  const state = readTeamSessionBindingState(db, sessionId)
  return typeof state === 'string' ? TeamSessionBindingState.parse(JSON.parse(state)) : null
}

/** First write wins: a retry of the same create must replay the team the session started with. */
export async function writeTeamSessionBinding(
  db: OrchestrationDb,
  binding: TeamSessionBinding
): Promise<TeamSessionBinding> {
  const stored = await orchestrationDbWorker().writeTeam(db, {
    op: 'writeSessionBinding',
    binding
  })
  return TeamSessionBindingState.parse(stored)
}

/** Persist the plan revision and the event wakes it caused in one transaction. */
export async function writeTeamPlan(
  db: OrchestrationDb,
  plan: TeamPlan,
  event: string,
  wakes: readonly TeamWakeRequest[] = []
): Promise<TeamWakeNotice[]> {
  const result = z
    .object({
      revision: z.number(),
      wakes: z
        .array(
          z.object({
            messageId: z.string(),
            recipient: z.string(),
            type: z.enum(['status', 'worker_done', 'question', 'escalation']),
            planId: z.string(),
            stepKey: z.string()
          })
        )
        .default([])
    })
    .parse(
      await orchestrationDbWorker().writeTeam(db, {
        op: 'writePlan',
        plan,
        event,
        ...(wakes.length ? { wakes } : {})
      })
    )
  plan.revision = result.revision
  db.sessionWorkersListener?.(plan.sessionId)
  return result.wakes
}

/** 会话模型重新匹配：一次事务更新冻结团队、活跃计划与事件，并通知侧栏重新读取。 */
export async function writeTeamSessionRemap(
  db: OrchestrationDb,
  write: Omit<Extract<OrchestrationTeamWrite, { op: 'remap' }>, 'op'>
): Promise<TeamRemapResult> {
  const result: TeamRemapResult = TeamRemapWriteResultState.parse(
    await orchestrationDbWorker().writeTeam(db, { op: 'remap', ...write })
  )
  if (!result.replayed && result.response.changed) {
    db.sessionWorkersListener?.(result.response.sessionId)
  }
  return result
}

export function teamPlanForTask(db: OrchestrationDb, taskId: string) {
  const state = readTeamPlanStateForTask(db, taskId)
  return typeof state === 'string' ? TeamPlanState.parse(JSON.parse(state)) : undefined
}

export function replayTeamRequest(
  db: OrchestrationDb,
  requestId: string,
  owner: string,
  fingerprint: string
): unknown {
  installTeamStore(db)
  const row = z
    .object({ owner: z.string(), fingerprint: z.string(), response: z.string() })
    .optional()
    .parse(
      db.db
        .prepare('SELECT owner,fingerprint,response FROM team_requests WHERE request_id=?')
        .get(requestId)
    )
  if (!row) {
    return undefined
  }
  if (row.owner !== owner || row.fingerprint !== fingerprint) {
    throw new Error('Request ID was already used for a different operation')
  }
  return JSON.parse(row.response)
}
