import { z } from 'zod'
import type { OrchestrationDb } from '../db/orchestration-db'
import { orchestrationDbWorker } from '../db/reader-worker/orchestration-reader-client'
import { repoAgentTeamSchema } from '../../../../shared/repository/repo-agent-team'

export const TeamPlanState = z.object({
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
      report: z
        .object({
          outcome: z.enum(['succeeded', 'failed']),
          summary: z.string(),
          artifacts: z.array(z.object({ path: z.string(), description: z.string() }))
        })
        .optional(),
      error: z.string().optional(),
      history: z.array(
        z.object({ taskId: z.string(), status: z.string(), report: z.unknown().optional() })
      ),
      review: z.object({ decision: z.enum(['accept', 'rework']), reason: z.string() }).optional()
    })
  )
})
export type TeamPlan = z.infer<typeof TeamPlanState>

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
export type TeamSessionBinding = z.infer<typeof TeamSessionBindingState>

const initialized = new WeakSet<OrchestrationDb>()
const bindingsInitialized = new WeakSet<OrchestrationDb>()

export function installTeamBindingStore(db: OrchestrationDb) {
  if (bindingsInitialized.has(db)) {
    return
  }
  db.db.exec(
    'CREATE TABLE IF NOT EXISTS team_session_bindings (session_id TEXT PRIMARY KEY, state TEXT NOT NULL);'
  )
  bindingsInitialized.add(db)
}

export function installTeamStore(db: OrchestrationDb) {
  if (initialized.has(db)) {
    return
  }
  db.db
    .exec(`CREATE TABLE IF NOT EXISTS team_plans (id TEXT PRIMARY KEY, session_id TEXT NOT NULL, state TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS team_plans_session ON team_plans(session_id);
    CREATE TABLE IF NOT EXISTS team_tasks (task_id TEXT PRIMARY KEY, plan_id TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS team_requests (request_id TEXT PRIMARY KEY, owner TEXT NOT NULL, fingerprint TEXT NOT NULL, response TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS team_worker_recoveries (
      dispatch_id TEXT PRIMARY KEY,
      plan_id TEXT NOT NULL,
      step_key TEXT NOT NULL,
      task_id TEXT NOT NULL,
      failure_key TEXT NOT NULL,
      generation INTEGER NOT NULL,
      fence TEXT,
      stage TEXT NOT NULL CHECK(stage IN ('retry', 'retry_sent', 'fresh', 'done')),
      fresh_task_id TEXT,
      due_at INTEGER,
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS team_worker_recoveries_fresh ON team_worker_recoveries(fresh_task_id);
    CREATE TABLE IF NOT EXISTS team_events (id INTEGER PRIMARY KEY, plan_id TEXT NOT NULL, revision INTEGER NOT NULL, event TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);`)
  initialized.add(db)
}

export function readTeamPlans(db: OrchestrationDb, sessionId?: string): TeamPlan[] {
  installTeamStore(db)
  const rows =
    sessionId === undefined
      ? db.db.prepare('SELECT state FROM team_plans').all()
      : db.db.prepare('SELECT state FROM team_plans WHERE session_id = ?').all(sessionId)
  return z
    .array(z.object({ state: z.string() }))
    .parse(rows)
    .map((row) => TeamPlanState.parse(JSON.parse(row.state)))
}

export function readTeamSessionBinding(
  db: OrchestrationDb,
  sessionId: string
): TeamSessionBinding | null {
  installTeamBindingStore(db)
  const row = z
    .object({ state: z.string() })
    .optional()
    .parse(
      db.db.prepare('SELECT state FROM team_session_bindings WHERE session_id = ?').get(sessionId)
    )
  return row ? TeamSessionBindingState.parse(JSON.parse(row.state)) : null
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

export async function writeTeamPlan(
  db: OrchestrationDb,
  plan: TeamPlan,
  event: string
): Promise<void> {
  const result = z
    .object({ revision: z.number() })
    .parse(await orchestrationDbWorker().writeTeam(db, { op: 'writePlan', plan, event }))
  plan.revision = result.revision
  db.sessionWorkersListener?.(plan.sessionId)
}

export function teamPlanForTask(db: OrchestrationDb, taskId: string) {
  installTeamStore(db)
  const row = db.db
    .prepare(
      'SELECT p.state FROM team_tasks t JOIN team_plans p ON p.id = t.plan_id WHERE t.task_id = ?'
    )
    .get(taskId)
  return typeof row?.state === 'string' ? TeamPlanState.parse(JSON.parse(row.state)) : undefined
}

export function registerTeamTask(db: OrchestrationDb, taskId: string, planId: string) {
  installTeamStore(db)
  db.db.prepare('INSERT INTO team_tasks (task_id, plan_id) VALUES (?, ?)').run(taskId, planId)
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

export function rememberTeamRequest(
  db: OrchestrationDb,
  requestId: string,
  owner: string,
  fingerprint: string,
  response: unknown
) {
  db.db
    .prepare('INSERT INTO team_requests VALUES(?,?,?,?)')
    .run(requestId, owner, fingerprint, JSON.stringify(response))
}
