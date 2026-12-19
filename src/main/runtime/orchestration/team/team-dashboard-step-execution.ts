import { z } from 'zod'
import { lazyZodSchema } from '../../../../shared/schema/lazy-zod-schema'
import type { OrchestrationDb } from '../db/orchestration-db'
import type { TeamPlan } from './team-store'

export type TeamPlanStep = TeamPlan['steps'][number]
export type TeamPlanHistoryEntry = TeamPlanStep['history'][number]
export type TeamPlanReview = NonNullable<TeamPlanStep['review']>
export type StepExecutionFacts = {
  startedAt: string | null
  workerSessionId: string | null
  terminationReason: string | null
}

const dispatchContextFacts = lazyZodSchema(() =>
  z.object({
    task_id: z.string(),
    status: z.string(),
    assignee_orca_session_id: z.string().nullable().optional(),
    termination_reason: z.string().nullable().optional(),
    dispatched_at: z.string().nullable().optional(),
    worker_state: z.string().nullable().optional(),
    worker_stage: z.string().nullable().optional()
  })
)

const taskSpecRow = lazyZodSchema(() =>
  z.object({
    id: z.string(),
    spec: z.string().nullable()
  })
)

const taskDependencySpec = lazyZodSchema(() =>
  z.object({
    dependencies: z.array(z.object({ key: z.string(), taskId: z.string() })).optional()
  })
)

/** 旧版审核没有 reviewedAt，无法确认归属轮次，不填充到历史项。 */
export function historyEntryReview(entry: TeamPlanHistoryEntry): TeamPlanReview | null {
  return entry.reviewedAt ? (entry.review ?? null) : null
}

/** 旧版重跑/返工后残留的 review 没有 reviewedAt；只信任带时间的新审核或已接受轮的 accept。 */
export function currentStepReview(step: TeamPlanStep): TeamPlanReview | null {
  if (!step.review) {
    return null
  }
  if (step.reviewedAt) {
    return step.review
  }
  return step.status === 'accepted' && step.review.decision === 'accept' ? step.review : null
}

/** 真实执行的派发，或可靠报告/审核/完成状态，才计入执行；running、failed+error 单独出现不算。 */
export function hasExecutionEvidence(
  evidence: { status: string; report?: unknown; error?: string },
  review: TeamPlanReview | null,
  taskId: string,
  executions: ReadonlyMap<string, StepExecutionFacts>
): boolean {
  return (
    executions.has(taskId) ||
    evidence.report !== undefined ||
    review !== null ||
    evidence.status === 'accepted' ||
    evidence.status === 'completed'
  )
}

export function currentExecutionNumber(
  step: TeamPlanStep,
  executions: ReadonlyMap<string, StepExecutionFacts>
): number | null {
  let executionNumber = 0
  for (const entry of step.history) {
    if (hasExecutionEvidence(entry, historyEntryReview(entry), entry.taskId, executions)) {
      executionNumber += 1
    }
  }
  return hasExecutionEvidence(step, currentStepReview(step), step.taskId, executions)
    ? executionNumber + 1
    : null
}

/** 仅当相邻两轮任务都记录了同一依赖且其 taskId 发生变化时，才认定该依赖重置了此轮。 */
export function dependencyResetSource(
  previousTaskId: string,
  nextTaskId: string,
  taskSpecs: ReadonlyMap<string, string>,
  dependsOn: readonly string[]
): string | null {
  if (dependsOn.length === 0) {
    return null
  }
  const previous = dependencyRefs(taskSpecs.get(previousTaskId))
  const next = dependencyRefs(taskSpecs.get(nextTaskId))
  const changed = dependsOn.filter((key) => {
    const before = previous.get(key)
    const after = next.get(key)
    return before !== undefined && after !== undefined && before !== after
  })
  return changed.length === 1 ? changed[0]! : null
}

function dependencyRefs(spec: string | undefined): Map<string, string> {
  if (!spec) {
    return new Map()
  }
  try {
    const parsed = taskDependencySpec.parse(JSON.parse(spec))
    return new Map((parsed.dependencies ?? []).map((ref) => [ref.key, ref.taskId]))
  } catch {
    return new Map()
  }
}

/** 仅收集真实执行派发；同 task 多派发以最后一次真实派发的会话、时间、原因为准，不跨派发拼接。 */
export function readTaskExecutions(
  db: OrchestrationDb,
  taskIds: readonly string[]
): Map<string, StepExecutionFacts> {
  const executions = new Map<string, StepExecutionFacts>()
  for (let start = 0; start < taskIds.length; start += 400) {
    const batch = taskIds.slice(start, start + 400)
    const placeholders = batch.map(() => '?').join(',')
    const rows = z.array(dispatchContextFacts).parse(
      db.db
        .prepare(
          `SELECT d.task_id, d.status, d.assignee_orca_session_id, d.termination_reason,
                  d.dispatched_at, w.state AS worker_state, w.stage AS worker_stage
             FROM dispatch_contexts d
             LEFT JOIN worker_dispatches w ON w.dispatch_id = d.id
            WHERE d.task_id IN (${placeholders})
            ORDER BY d.rowid`
        )
        .all(...batch)
    )
    for (const row of rows) {
      if (!isExecutedDispatch(row)) {
        continue
      }
      executions.set(row.task_id, {
        startedAt: toOptionalIsoTimestamp(row.dispatched_at),
        workerSessionId: row.assignee_orca_session_id ?? null,
        terminationReason: row.termination_reason ?? null
      })
    }
  }
  return executions
}

/** pending 只是开始尝试；failed/circuit_broken 需有输入已接受或执行后失败/退出证据。 */
function isExecutedDispatch(row: {
  status: string
  termination_reason?: string | null
  worker_state?: string | null
  worker_stage?: string | null
}): boolean {
  if (row.status === 'dispatched' || row.status === 'completed') {
    return true
  }
  if (row.status !== 'failed' && row.status !== 'circuit_broken') {
    return false
  }
  return (
    row.termination_reason != null ||
    row.worker_state === 'ready' ||
    row.worker_state === 'succeeded' ||
    row.worker_stage === 'input_accepted' ||
    row.worker_stage === 'remote_input_accepted' ||
    row.worker_stage === 'restart_resumed' ||
    (row.worker_state === 'failed' &&
      (row.worker_stage === 'process_exited' || row.worker_stage === 'settled'))
  )
}

export function readTaskSpecs(
  db: OrchestrationDb,
  taskIds: readonly string[]
): Map<string, string> {
  const specs = new Map<string, string>()
  for (let start = 0; start < taskIds.length; start += 400) {
    const batch = taskIds.slice(start, start + 400)
    const placeholders = batch.map(() => '?').join(',')
    const rows = z
      .array(taskSpecRow)
      .parse(
        db.db.prepare(`SELECT id, spec FROM tasks WHERE id IN (${placeholders})`).all(...batch)
      )
    for (const row of rows) {
      if (row.spec !== null) {
        specs.set(row.id, row.spec)
      }
    }
  }
  return specs
}

/** team_events and dispatch_contexts use SQLite's UTC `YYYY-MM-DD HH:MM:SS`; the contract uses ISO. */
export function toIsoTimestamp(value: string | undefined): string {
  const epoch = value ? parseUtcTimestamp(value) : null
  return new Date(epoch ?? 0).toISOString()
}

export function toOptionalIsoTimestamp(value: string | null | undefined): string | null {
  if (!value) {
    return null
  }
  const epoch = parseUtcTimestamp(value)
  return epoch === null ? null : new Date(epoch).toISOString()
}

function parseUtcTimestamp(value: string): number | null {
  const iso = value.includes('T') ? value : `${value.replace(' ', 'T')}Z`
  const withZone = /(?:Z|[+-]\d{2}:?\d{2})$/.test(iso) ? iso : `${iso}Z`
  const epoch = Date.parse(withZone)
  return Number.isNaN(epoch) ? null : epoch
}
