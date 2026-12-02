import { z } from 'zod'
import type { OrchestrationDb } from '../db/orchestration-db'

const PresenceRestSchema = z.looseObject({
  requestError: z
    .looseObject({
      text: z.string().optional(),
      detail: z.string().optional(),
      facts: z.looseObject({ requestId: z.string().optional() }).optional()
    })
    .optional(),
  lastOutput: z.string().optional()
})

export type PresenceRest = z.infer<typeof PresenceRestSchema>

export type RecoveryStage = 'retry' | 'retry_sent' | 'fresh' | 'done'

export type RecoveryRow = {
  dispatchId: string
  planId: string
  stepKey: string
  taskId: string
  failureKey: string
  generation: number
  fence: string | null
  stage: RecoveryStage
  freshTaskId: string | null
  dueAt: number | null
}

export function readRecovery(db: OrchestrationDb, dispatchId: string): RecoveryRow | undefined {
  const row = db.db
    .prepare('SELECT * FROM team_worker_recoveries WHERE dispatch_id = ?')
    .get(dispatchId)
  return row ? recoveryRow(row) : undefined
}

export function readRecoveryByFreshTask(
  db: OrchestrationDb,
  taskId: string
): RecoveryRow | undefined {
  const row = db.db
    .prepare('SELECT * FROM team_worker_recoveries WHERE fresh_task_id = ?')
    .get(taskId)
  return row ? recoveryRow(row) : undefined
}

export function readRecoveryByTask(db: OrchestrationDb, taskId: string): RecoveryRow | undefined {
  const row = db.db
    .prepare('SELECT * FROM team_worker_recoveries WHERE task_id = ? ORDER BY updated_at DESC')
    .get(taskId)
  return row ? recoveryRow(row) : undefined
}

export function recoveryRow(raw: Record<string, unknown>): RecoveryRow | undefined {
  if (
    typeof raw.dispatch_id !== 'string' ||
    typeof raw.plan_id !== 'string' ||
    typeof raw.step_key !== 'string' ||
    typeof raw.task_id !== 'string' ||
    typeof raw.failure_key !== 'string' ||
    typeof raw.generation !== 'number' ||
    (raw.stage !== 'retry' &&
      raw.stage !== 'retry_sent' &&
      raw.stage !== 'fresh' &&
      raw.stage !== 'done')
  ) {
    return undefined
  }
  return {
    dispatchId: raw.dispatch_id,
    planId: raw.plan_id,
    stepKey: raw.step_key,
    taskId: raw.task_id,
    failureKey: raw.failure_key,
    generation: raw.generation,
    fence: typeof raw.fence === 'string' ? raw.fence : null,
    stage: raw.stage,
    freshTaskId: typeof raw.fresh_task_id === 'string' ? raw.fresh_task_id : null,
    dueAt: typeof raw.due_at === 'number' ? raw.due_at : null
  }
}

export function parseRest(raw: string): PresenceRest | undefined {
  try {
    const parsed = PresenceRestSchema.safeParse(JSON.parse(raw))
    return parsed.success ? parsed.data : undefined
  } catch {
    return undefined
  }
}

export function unrefTimer(run: () => void, delayMs: number): { cancel: () => void } {
  const timer = setTimeout(run, delayMs)
  timer.unref?.()
  return { cancel: () => clearTimeout(timer) }
}
