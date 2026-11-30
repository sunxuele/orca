// Worker-only: team plan and session-binding writes share the lifecycle transaction with their
// read-back checks, so only the worker thread opens the synchronous SQLite connection for them.
import type { OrchestrationDb } from '../db/orchestration-db'
import { runLifecycleWriteTransaction } from '../db/lifecycle-write-transaction-runner'
import {
  installTeamBindingStore,
  installTeamStore,
  readTeamSessionBinding,
  TeamSessionBindingState,
  type TeamPlan,
  type TeamSessionBinding
} from './team-store'

/** First write wins: a retry of the same create must replay the team the session started with. */
export function writeTeamSessionBindingInWorker(
  db: OrchestrationDb,
  binding: TeamSessionBinding
): TeamSessionBinding {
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

export function writeTeamPlanInWorker(db: OrchestrationDb, plan: TeamPlan, event: string): void {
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
    if (next.status === 'completed' || next.status === 'cancelled') {
      db.db
        .prepare(
          `UPDATE dispatch_contexts SET follow_up_mail_at = NULL
           WHERE follow_up_mail_at IS NOT NULL
             AND task_id IN (SELECT task_id FROM team_tasks WHERE plan_id = ?)`
        )
        .run(plan.id)
    }
    plan.revision = next.revision
    db.db
      .prepare('INSERT INTO team_events(plan_id,revision,event) VALUES(?,?,?)')
      .run(plan.id, plan.revision, event)
  })
}
