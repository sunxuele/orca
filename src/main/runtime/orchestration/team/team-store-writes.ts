// Worker-only: team plan and session-binding writes share the lifecycle transaction with their
// read-back checks, so only the worker thread opens the synchronous SQLite connection for them.
import type { RepoAgentTeam } from '../../../../shared/repository/repo-agent-team'
import type { TeamSessionRemapResult } from '../../../../shared/rpc-contract/orchestration/team-params'
import type { TeamRemapResult } from '../db/reader-worker/orchestration-writer-protocol'
import type { OrchestrationDb } from '../db/orchestration-db'
import { runLifecycleWriteTransaction } from '../db/lifecycle-write-transaction-runner'
import type { TeamPlan, TeamSessionBinding } from './team-plan-types'
import {
  installTeamBindingStore,
  installTeamStore,
  readTeamPlans,
  readTeamSessionBinding,
  rememberTeamRequest
} from './team-store-worker'
import { insertTeamWakeInTransaction, type TeamWakeNotice, type TeamWakeRequest } from './team-wake'
import { preservesRemapTeamStructure, sameRemapTeam } from './team-remap-team'
import { parseTeamSessionRemapResult } from './team-session-remap-result'

/** First write wins: a retry of the same create must replay the team the session started with. */
export function writeTeamSessionBindingInWorker(
  db: OrchestrationDb,
  binding: TeamSessionBinding
): TeamSessionBinding {
  installTeamBindingStore(db)
  const normalized = binding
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

/** Wakes are part of the same transaction as the plan revision that caused them. */
export function writeTeamPlanInWorker(
  db: OrchestrationDb,
  plan: TeamPlan,
  event: string,
  wakes: readonly TeamWakeRequest[] = []
): TeamWakeNotice[] {
  installTeamStore(db)
  const notices: TeamWakeNotice[] = []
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
      // A closed plan's unread wakes would replay stale review/failure work.
      db.db
        .prepare(
          `UPDATE messages SET read = 1
           WHERE read = 0 AND json_valid(payload)
             AND json_extract(payload, '$.teamPlanId') = ?
             AND (type IN ('worker_done', 'escalation', 'question')
                  OR (type = 'status' AND priority = 'high'))`
        )
        .run(plan.id)
    }
    db.db
      .prepare('INSERT INTO team_events(plan_id,revision,event) VALUES(?,?,?)')
      .run(plan.id, next.revision, event)
    for (const wake of wakes) {
      const step = next.steps.find((row) => row.key === wake.stepKey)
      if (!step) {
        throw new Error(`Team wake names unknown step ${wake.stepKey}`)
      }
      const notice = insertTeamWakeInTransaction(db, next, step, wake)
      if (notice) {
        notices.push(notice)
      }
    }
    plan.revision = next.revision
  })
  return notices
}

/** One transaction updates the frozen binding, active plans, event log and request replay together. */
export function writeTeamSessionRemapInWorker(
  db: OrchestrationDb,
  write: {
    requestId: string
    owner: string
    fingerprint: string
    expected: {
      sessionId: string
      workspaceId: string
      provider: string
      team: RepoAgentTeam
      templateId?: string | null
    }
    nextTeam: RepoAgentTeam
    coordinator: TeamSessionRemapResult['coordinator']
    coordinatorChanged: boolean
  }
): TeamRemapResult {
  installTeamBindingStore(db)
  installTeamStore(db)
  return runLifecycleWriteTransaction(db.db, 'team_session_remap', () => {
    const replay = db.db
      .prepare('SELECT owner, fingerprint, response FROM team_requests WHERE request_id = ?')
      .get(write.requestId)
    if (replay) {
      if (replay.owner !== write.owner || replay.fingerprint !== write.fingerprint) {
        throw new Error('Request ID was already used for a different operation')
      }
      return {
        replayed: true,
        response: parseTeamSessionRemapResult(JSON.parse(String(replay.response)))
      }
    }
    const expected = write.expected
    const binding = readTeamSessionBinding(db, expected.sessionId)
    if (
      !binding ||
      binding.sessionId !== expected.sessionId ||
      binding.workspaceId !== expected.workspaceId ||
      binding.provider !== expected.provider
    ) {
      throw new Error('The frozen project team does not match this session')
    }
    if (binding.mode !== 'team' || !binding.team) {
      throw new Error('This conversation was started without a project team')
    }
    if (
      expected.templateId !== undefined &&
      (binding.templateId ?? null) !== (expected.templateId ?? null)
    ) {
      throw new Error('The session team template changed. Reload the team before remapping.')
    }
    if (!sameRemapTeam(binding.team, expected.team)) {
      throw new Error('The session team changed. Reload the team before remapping.')
    }
    if (
      !preservesRemapTeamStructure(binding.team, write.nextTeam) ||
      write.nextTeam.coordinator.agent !== binding.provider
    ) {
      throw new Error(
        'The remapped team must preserve member identity, responsibility, and concurrency'
      )
    }
    const updatedPlans: TeamSessionRemapResult['plans'] = []
    for (const plan of readTeamPlans(db, expected.sessionId)) {
      if (plan.status !== 'active') {
        continue
      }
      if (plan.workspaceId !== expected.workspaceId) {
        throw new Error('An active plan workspace no longer matches this session')
      }
      if (!sameRemapTeam(plan.team, expected.team)) {
        throw new Error('An active plan team no longer matches the session team. Reload and retry.')
      }
      if (sameRemapTeam(plan.team, write.nextTeam)) {
        continue
      }
      const next: TeamPlan = { ...plan, revision: plan.revision + 1, team: write.nextTeam }
      const result = db.db
        .prepare(
          "UPDATE team_plans SET state = ? WHERE id = ? AND json_extract(state, '$.revision') = ?"
        )
        .run(JSON.stringify(next), plan.id, plan.revision)
      if (result.changes !== 1) {
        throw new Error('Team plan changed concurrently')
      }
      db.db
        .prepare('INSERT INTO team_events(plan_id,revision,event) VALUES(?,?,?)')
        .run(plan.id, next.revision, 'session-remap')
      updatedPlans.push({ id: plan.id, revision: next.revision })
    }
    let teamChanged = false
    if (!sameRemapTeam(binding.team, write.nextTeam)) {
      const nextBinding: TeamSessionBinding = { ...binding, team: write.nextTeam }
      const result = db.db
        .prepare('UPDATE team_session_bindings SET state = ? WHERE session_id = ?')
        .run(JSON.stringify(nextBinding), expected.sessionId)
      if (result.changes !== 1) {
        throw new Error('The session team changed concurrently')
      }
      teamChanged = true
    }
    const response: TeamSessionRemapResult = {
      sessionId: expected.sessionId,
      team: write.nextTeam,
      plans: updatedPlans,
      coordinator: write.coordinator,
      changed: teamChanged || updatedPlans.length > 0 || write.coordinatorChanged
    }
    rememberTeamRequest(db, write.requestId, write.owner, write.fingerprint, response)
    return { replayed: false, response }
  })
}
