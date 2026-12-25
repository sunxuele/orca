import type { RepoAgentTeam } from '../../../../shared/repository/repo-agent-team'
import {
  readStructuredAgentSessionRecord,
  resolveStructuredWorkerIdentity,
  structuredWorkerSession
} from '../terminal-authority/structured-sessions/structured-worker-authority'
import type { OrchestrationDb } from '../db/orchestration-db'
import type { DispatchContextRow, DispatchStatus } from '../db/orchestration-records'
import type { TeamPlan } from './team-plan-types'

export type TeamReuseTarget = {
  plan: TeamPlan
  step: TeamPlan['steps'][number]
  dispatch: DispatchContextRow
}

const SETTLED: readonly DispatchStatus[] = ['completed', 'failed', 'circuit_broken']

/** Check every identity fact the session itself records, not a caller's claim or task wording. */
export function assertTeamReuseTarget(
  db: OrchestrationDb,
  plan: TeamPlan,
  step: TeamPlan['steps'][number],
  target: TeamReuseTarget,
  options: { allowFailed?: boolean } = {}
) {
  const { dispatch } = target
  const allowed: readonly DispatchStatus[] = options.allowFailed ? SETTLED : ['completed']
  if (!allowed.includes(dispatch.status)) {
    throw new Error('The selected worker dispatch has not completed')
  }
  if (!dispatch.assignee_handle) {
    throw new Error('The selected worker dispatch has no terminal conversation')
  }
  if (!dispatch.assignee_orca_session_id) {
    throw new Error('The selected worker dispatch has no recorded Orca session')
  }
  const member = findWorker(plan.team, step.memberId)
  if (!member) {
    throw new Error('The plan has no configured team member for this step')
  }
  const identity = resolveStructuredWorkerIdentity(dispatch.assignee_handle, db)
  if (!identity) {
    throw new Error('The selected worker conversation is not a structured agent session')
  }
  const running = structuredWorkerSession(identity)
  const runningSessionId = running.kind === 'here' ? running.sessionId : identity.sessionId
  const record = readStructuredAgentSessionRecord(runningSessionId)
  const coordinator = readStructuredAgentSessionRecord(plan.sessionId)
  if (!record) {
    throw new Error('The selected worker conversation cannot be recovered on this host')
  }
  if (!coordinator) {
    throw new Error('The coordinator session cannot be verified on this host')
  }
  if (
    dispatch.assignee_orca_session_id !== identity.sessionId &&
    dispatch.assignee_orca_session_id !== record.sessionId
  ) {
    throw new Error('The selected dispatch session no longer matches its conversation')
  }
  if (record.provider !== member.agent) {
    throw new Error('The selected conversation uses a different agent than this step')
  }
  if (record.location.workspaceId !== plan.workspaceId) {
    throw new Error('The selected conversation runs in a different workspace')
  }
  if (
    record.location.executionHostId !== coordinator.location.executionHostId ||
    record.location.wslDistro !== coordinator.location.wslDistro
  ) {
    throw new Error('The selected conversation runs on a different execution host')
  }
  if (member.model) {
    if (record.options?.model !== member.model) {
      throw new Error('The selected conversation uses a different model than this step')
    }
    // 同模型显式清除 effort 后，旧会话仍保留旧思考强度，不能继续复用。
    if (record.options?.effort !== member.effort) {
      throw new Error('The selected conversation uses a different thinking effort than this step')
    }
  } else if (member.effort && record.options?.effort !== member.effort) {
    throw new Error('The selected conversation uses a different thinking effort than this step')
  }
  if (!db.getWorkerTerminalResourceByHandle(dispatch.assignee_handle)) {
    throw new Error('The selected worker conversation has no retained terminal resource')
  }
  const paneKey = dispatch.assignee_pane_key ?? undefined
  if (db.getActiveDispatchForIdentity(dispatch.assignee_handle, paneKey)) {
    throw new Error('The selected worker conversation is busy')
  }
  if (db.getLatestDispatchForTerminal(dispatch.assignee_handle, paneKey)?.id !== dispatch.id) {
    throw new Error('The selected conversation has a newer dispatch. Select its latest dispatch.')
  }
}

function findWorker(team: RepoAgentTeam, memberId: string) {
  return team.workers.find((row) => row.id === memberId)
}
