import type { OrchestrationDb } from '../db/orchestration-db'
import type { DispatchContextRow, DispatchStatus } from '../db/orchestration-records'
import type { TeamPlan } from './team-plan-types'

export function stepTaskIds(step: TeamPlan['steps'][number]) {
  return [...step.history.map((attempt) => attempt.taskId), step.taskId]
}

export function latestDispatch(
  db: OrchestrationDb,
  taskIds: readonly string[],
  statuses: readonly DispatchStatus[]
) {
  if (!taskIds.length) {
    return undefined
  }
  const row = db.db
    .prepare(
      `SELECT * FROM dispatch_contexts WHERE task_id IN (${taskIds.map(() => '?').join(',')})
       AND status IN (${statuses.map(() => '?').join(',')}) ORDER BY rowid DESC LIMIT 1`
    )
    .get(...taskIds, ...statuses)
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: SELECT * returns the schema-owned Dispatch row.
  return row as DispatchContextRow | undefined
}

export function sourceDispatchForStep(
  db: OrchestrationDb,
  step: TeamPlan['steps'][number],
  dispatchId: string
) {
  const dispatch = db.getDispatchContextById(dispatchId)
  if (!dispatch) {
    throw new Error('The selected worker dispatch does not exist')
  }
  if (!stepTaskIds(step).includes(dispatch.task_id)) {
    throw new Error('The selected dispatch does not belong to the source step')
  }
  return dispatch
}
