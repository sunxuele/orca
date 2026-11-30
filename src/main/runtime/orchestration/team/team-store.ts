import { z } from 'zod'
import type { OrchestrationDb } from '../db/orchestration-db'
import { repoAgentTeamSchema } from '../../../../shared/repository/repo-agent-team'
import { runLifecycleWriteTransaction } from '../db/lifecycle-write-transaction-runner'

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
      execution: z.enum(['auto', 'fresh', 'reuse']).default('auto'),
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

function installTeamBindingStore(db: OrchestrationDb) {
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
export function writeTeamSessionBinding(db: OrchestrationDb, binding: TeamSessionBinding) {
  installTeamBindingStore(db)
  const normalized = TeamSessionBindingState.parse(binding)
  runLifecycleWriteTransaction(db.db, 'team_session_binding', () => {
    db.db
      .prepare(
        'INSERT INTO team_session_bindings(session_id, state) VALUES(?,?) ON CONFLICT(session_id) DO NOTHING'
      )
      .run(normalized.sessionId, JSON.stringify(normalized))
  })
  const stored = readTeamSessionBinding(db, normalized.sessionId)
  if (!stored || JSON.stringify(stored) !== JSON.stringify(normalized)) {
    throw new Error('This session already started with a different project team')
  }
  return stored
}

export function writeTeamPlan(db: OrchestrationDb, plan: TeamPlan, event: string) {
  installTeamStore(db)
  runLifecycleWriteTransaction(db.db, 'team_plan_write', () => {
    const next = { ...plan, revision: plan.revision + 1 }
    const result = db.db
      .prepare(
        "INSERT INTO team_plans(id, session_id, state) VALUES(?,?,?) ON CONFLICT(id) DO UPDATE SET state=excluded.state WHERE json_extract(team_plans.state, '$.revision') = ?"
      )
      .run(plan.id, plan.sessionId, JSON.stringify(next), plan.revision)
    if (result.changes !== 1) {
      throw new Error('Team plan changed concurrently')
    }
    plan.revision = next.revision
    db.db
      .prepare('INSERT INTO team_events(plan_id,revision,event) VALUES(?,?,?)')
      .run(plan.id, plan.revision, event)
  })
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
