// Worker-side team reads: the main store owns Zod validation; persisted rows here are written by
// that store and are read structurally to keep the DB worker's startup graph Zod-free.
import type { OrchestrationDb } from '../db/orchestration-db'
import type { TeamPlan, TeamSessionBinding } from './team-plan-types'
import {
  readTeamPlanRows,
  readTeamPlanStateForTask,
  readTeamSessionBindingState
} from './team-store-db'

export {
  installTeamBindingStore,
  installTeamStore,
  registerTeamTask,
  rememberTeamRequest
} from './team-store-db'

export function readTeamPlans(db: OrchestrationDb, sessionId?: string): TeamPlan[] {
  return readTeamPlanRows(db, sessionId).flatMap((row) =>
    typeof row.state === 'string' ? [JSON.parse(row.state) as TeamPlan] : []
  )
}

export function readTeamSessionBinding(
  db: OrchestrationDb,
  sessionId: string
): TeamSessionBinding | null {
  const state = readTeamSessionBindingState(db, sessionId)
  return typeof state === 'string' ? (JSON.parse(state) as TeamSessionBinding) : null
}

export function teamPlanForTask(db: OrchestrationDb, taskId: string): TeamPlan | undefined {
  const state = readTeamPlanStateForTask(db, taskId)
  return typeof state === 'string' ? (JSON.parse(state) as TeamPlan) : undefined
}
