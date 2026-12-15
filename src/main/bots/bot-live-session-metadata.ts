import type { ExecutionHostId } from '../../shared/execution-host/execution-host'
import { getRepoIdFromWorktreeId } from '../../shared/worktree/id'
import { parseWorkspaceKey } from '../../shared/workspace/identity/workspace-scope'
import {
  readSessionParties,
  type SessionPartyReader
} from '../runtime/orchestration/addressing/session-party-reader'
import type { OrchestrationDb } from '../runtime/orchestration/db/orchestration-db'
import {
  installTeamBindingStore,
  installTeamStore,
  TeamSessionBindingState,
  type TeamSessionBinding
} from '../runtime/orchestration/team/team-store'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'

type RuntimeStore = ReturnType<OrcaRuntimeService['requireStore']>

export type WorkspaceMetadata = {
  workspaceName: string
  projectName?: string
  projectId?: string
}

export type LiveSessionMetadata = {
  store: RuntimeStore
  bots: readonly { folderWorkspaceId: string }[]
  projects: readonly { id: string; displayName: string; sourceRepoIds: string[] }[]
  coordinatorSessions: ReadonlySet<string>
  teamNameBySession: ReadonlyMap<string, string>
  workerTeamNameBySession: ReadonlyMap<string, string>
  party: SessionPartyReader | null
  workspaceCache: Map<string, WorkspaceMetadata>
}

function readTeamBindingsFor(
  db: OrchestrationDb,
  sessionIds: readonly string[]
): Map<string, TeamSessionBinding> {
  const bindings = new Map<string, TeamSessionBinding>()
  installTeamBindingStore(db)
  const ids = [...new Set(sessionIds)]
  for (let start = 0; start < ids.length; start += 400) {
    const batch = ids.slice(start, start + 400)
    const placeholders = batch.map(() => '?').join(',')
    const rows: unknown[] = db.db
      .prepare(
        `SELECT session_id, state FROM team_session_bindings WHERE session_id IN (${placeholders})`
      )
      .all(...batch)
    for (const row of rows) {
      if (typeof row !== 'object' || row === null) {
        continue
      }
      if (!('session_id' in row) || !('state' in row)) {
        continue
      }
      if (typeof row.session_id !== 'string' || typeof row.state !== 'string') {
        continue
      }
      bindings.set(row.session_id, TeamSessionBindingState.parse(JSON.parse(row.state)))
    }
  }
  return bindings
}

function readTeamPlanCoordinatorSessions(
  db: OrchestrationDb,
  sessionIds: readonly string[]
): Set<string> {
  const sessions = new Set<string>()
  installTeamStore(db)
  const ids = [...new Set(sessionIds)]
  for (let start = 0; start < ids.length; start += 400) {
    const batch = ids.slice(start, start + 400)
    const placeholders = batch.map(() => '?').join(',')
    const rows: unknown[] = db.db
      .prepare(`SELECT DISTINCT session_id FROM team_plans WHERE session_id IN (${placeholders})`)
      .all(...batch)
    for (const row of rows) {
      if (typeof row === 'object' && row !== null && 'session_id' in row) {
        if (typeof row.session_id === 'string') {
          sessions.add(row.session_id)
        }
      }
    }
  }
  return sessions
}

function readWorkerCoordinatorSessions(
  db: OrchestrationDb,
  sessionIds: readonly string[]
): Map<string, string> {
  const sessions = new Map<string, string>()
  installTeamStore(db)
  const ids = [...new Set(sessionIds)]
  for (let start = 0; start < ids.length; start += 400) {
    const batch = ids.slice(start, start + 400)
    const placeholders = batch.map(() => '?').join(',')
    const rows: unknown[] = db.db
      .prepare(
        `SELECT d.assignee_orca_session_id AS session_id,
                p.session_id AS coordinator_session_id
           FROM dispatch_contexts d
           JOIN team_tasks t ON t.task_id = d.task_id
           JOIN team_plans p ON p.id = t.plan_id
          WHERE d.assignee_orca_session_id IN (${placeholders})
          ORDER BY d.rowid`
      )
      .all(...batch)
    for (const row of rows) {
      if (typeof row !== 'object' || row === null) {
        continue
      }
      if (!('session_id' in row) || !('coordinator_session_id' in row)) {
        continue
      }
      if (typeof row.session_id !== 'string' || typeof row.coordinator_session_id !== 'string') {
        continue
      }
      sessions.set(row.session_id, row.coordinator_session_id)
    }
  }
  return sessions
}

export function liveSessionMetadata(
  runtime: OrcaRuntimeService,
  sessionIds: readonly string[]
): LiveSessionMetadata {
  const store = runtime.requireStore()
  const db = runtime.getExistingOrchestrationDb()
  const coordinatorSessions = new Set<string>()
  const workerCoordinatorBySession = new Map<string, string>()
  if (db && sessionIds.length > 0) {
    for (const sessionId of readTeamPlanCoordinatorSessions(db, sessionIds)) {
      coordinatorSessions.add(sessionId)
    }
    for (const [sessionId, coordinatorSessionId] of readWorkerCoordinatorSessions(db, sessionIds)) {
      workerCoordinatorBySession.set(sessionId, coordinatorSessionId)
    }
  }
  const bindingIds = new Set(sessionIds)
  for (const coordinatorSessionId of workerCoordinatorBySession.values()) {
    bindingIds.add(coordinatorSessionId)
  }
  const bindings =
    db && bindingIds.size > 0
      ? readTeamBindingsFor(db, [...bindingIds])
      : new Map<string, TeamSessionBinding>()
  const templates = new Map(
    (store.getSettings?.().agentTeamTemplates ?? []).map((template) => [
      template.id,
      template.name.trim()
    ])
  )
  const teamNameBySession = new Map<string, string>()
  for (const [sessionId, binding] of bindings) {
    if (binding.mode !== 'team') {
      continue
    }
    coordinatorSessions.add(sessionId)
    const name = binding.templateId ? templates.get(binding.templateId) : undefined
    if (name) {
      teamNameBySession.set(sessionId, name)
    }
  }
  const workerTeamNameBySession = new Map<string, string>()
  for (const [sessionId, coordinatorSessionId] of workerCoordinatorBySession) {
    const name = teamNameBySession.get(coordinatorSessionId)
    if (name) {
      workerTeamNameBySession.set(sessionId, name)
    }
  }
  return {
    store,
    bots: store.getBots?.() ?? [],
    projects: store.getProjects?.() ?? [],
    coordinatorSessions,
    teamNameBySession,
    workerTeamNameBySession,
    party: db && sessionIds.length > 0 ? readSessionParties(db, sessionIds) : null,
    workspaceCache: new Map()
  }
}

export function workspaceMetadata(
  metadata: LiveSessionMetadata,
  workspaceId: string,
  executionHostId: ExecutionHostId
): WorkspaceMetadata {
  const key = `${executionHostId}\u0000${workspaceId}`
  const cached = metadata.workspaceCache.get(key)
  if (cached) {
    return cached
  }
  const store = metadata.store
  const scope = parseWorkspaceKey(workspaceId)
  let value: WorkspaceMetadata
  if (scope?.type === 'folder') {
    const folder =
      store.getFolderWorkspace?.(scope.folderWorkspaceId) ??
      store.getFolderWorkspaces?.().find((entry) => entry.id === scope.folderWorkspaceId)
    const group = folder?.projectGroupId
      ? (store.getProjectGroup?.(folder.projectGroupId) ??
        store.getProjectGroups?.().find((entry) => entry.id === folder.projectGroupId))
      : undefined
    const project = folder?.projectId
      ? metadata.projects.find((entry) => entry.id === folder.projectId)
      : undefined
    const workspaceName = folder?.name?.trim() || workspaceId
    const projectName = project?.displayName?.trim() || group?.name?.trim() || folder?.name?.trim()
    const projectId = project?.id ?? folder?.projectId ?? folder?.projectGroupId
    value = {
      workspaceName,
      ...(projectName && projectName !== workspaceName ? { projectName } : {}),
      ...(projectId ? { projectId } : {})
    }
  } else {
    const worktreeId = scope?.type === 'worktree' ? scope.worktreeId : workspaceId
    const repoId = getRepoIdFromWorktreeId(worktreeId)
    const repo = store.getRepo?.(repoId) ?? store.getRepos?.().find((entry) => entry.id === repoId)
    const meta =
      store.getWorktreeMetaForHost?.(worktreeId, executionHostId) ??
      store.getWorktreeMeta?.(worktreeId)
    const project = meta?.projectId
      ? metadata.projects.find((entry) => entry.id === meta.projectId)
      : metadata.projects.find((entry) => entry.sourceRepoIds.includes(repoId))
    const workspaceName =
      meta?.displayName?.trim() ||
      project?.displayName?.trim() ||
      repo?.displayName?.trim() ||
      workspaceId
    const projectName = project?.displayName?.trim() || repo?.displayName?.trim()
    const projectId = project?.id ?? meta?.projectId ?? repo?.id
    value = {
      workspaceName,
      ...(projectName && projectName !== workspaceName ? { projectName } : {}),
      ...(projectId ? { projectId } : {})
    }
  }
  metadata.workspaceCache.set(key, value)
  return value
}
