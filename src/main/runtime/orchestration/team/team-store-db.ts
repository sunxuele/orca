// Zod-free team SQL primitives shared by main and its orchestration DB worker.
import type { OrchestrationDb } from '../db/orchestration-db'

const initialized = new WeakSet<OrchestrationDb>()
const bindingsInitialized = new WeakSet<OrchestrationDb>()

export function installTeamBindingStore(db: OrchestrationDb): void {
  if (bindingsInitialized.has(db)) {
    return
  }
  db.db.exec(
    'CREATE TABLE IF NOT EXISTS team_session_bindings (session_id TEXT PRIMARY KEY, state TEXT NOT NULL);'
  )
  bindingsInitialized.add(db)
}

export function installTeamStore(db: OrchestrationDb): void {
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

export function readTeamPlanRows(db: OrchestrationDb, sessionId?: string): { state: unknown }[] {
  installTeamStore(db)
  const rows =
    sessionId === undefined
      ? db.db.prepare('SELECT state FROM team_plans').all()
      : db.db.prepare('SELECT state FROM team_plans WHERE session_id = ?').all(sessionId)
  return rows.map((row) => ({ state: 'state' in row ? row.state : undefined }))
}

export function readTeamPlanStateForTask(db: OrchestrationDb, taskId: string): unknown {
  installTeamStore(db)
  const row = db.db
    .prepare(
      'SELECT p.state FROM team_tasks t JOIN team_plans p ON p.id = t.plan_id WHERE t.task_id = ?'
    )
    .get(taskId)
  return row?.state
}

export function readTeamSessionBindingState(db: OrchestrationDb, sessionId: string): unknown {
  installTeamBindingStore(db)
  return db.db
    .prepare('SELECT state FROM team_session_bindings WHERE session_id = ?')
    .get(sessionId)?.state
}

export function registerTeamTask(db: OrchestrationDb, taskId: string, planId: string): void {
  installTeamStore(db)
  db.db.prepare('INSERT INTO team_tasks (task_id, plan_id) VALUES (?, ?)').run(taskId, planId)
}

export function rememberTeamRequest(
  db: OrchestrationDb,
  requestId: string,
  owner: string,
  fingerprint: string,
  response: unknown
): void {
  db.db
    .prepare('INSERT INTO team_requests VALUES(?,?,?,?)')
    .run(requestId, owner, fingerprint, JSON.stringify(response))
}
