import { repoMatchesHostIdentity } from '@/store/repos/repo-host-identity'
import { getKnownExecutionHostIdForWorktree } from '@/lib/workspace/ownership/worktree-runtime-owner'
import {
  selectFolderWorkspaces,
  selectWorktreesByRepo
} from '@/store/workspaces/catalog/workspace-record-fields'
import { findFolderWorkspaceRecord } from '@/store/folder-workspaces/folder-workspace-record-index'
import { parseWorkspaceKey } from '../../../shared/workspace/identity/workspace-scope'
import type { useAppStore } from '@/store'
import type { Repo } from '../../../shared/repository/repo-types'
import {
  EMPTY_AGENT_TEAM_TEMPLATES,
  findAgentTeamTemplate,
  resolveAgentTeamChoice,
  type AgentTeamSelection,
  type AgentTeamTemplate,
  type AgentTeamTemplates,
  type WorktreeAgentTeamSetting
} from '../../../shared/repository/agent-team-template'
import { getRepoIdFromWorktreeId } from '../../../shared/worktree/id'
import { decideAgentTeamLaunch } from './agent-team-launch-decision'
import type { RepoAgentTeam } from '../../../shared/repository/repo-agent-team'
import { projectAgentTeamPrompt } from '../../../shared/orchestration/agent-team-prompt'

export { projectAgentTeamPrompt }
export type { AgentTeamSelection, AgentTeamTemplate, AgentTeamTemplates, WorktreeAgentTeamSetting }

export function repoForWorktree(
  state: ReturnType<typeof useAppStore.getState>,
  worktreeId: string
): Repo | null {
  const hostId = getKnownExecutionHostIdForWorktree(state, worktreeId)
  if (!hostId) {
    return null
  }
  const repoId = getRepoIdFromWorktreeId(worktreeId)
  return state.repos.find((repo) => repoMatchesHostIdentity(repo, repoId, hostId)) ?? null
}

export function agentTeamTemplates(
  state: ReturnType<typeof useAppStore.getState>
): AgentTeamTemplates {
  const templates = state.settings?.agentTeamTemplates
  return Array.isArray(templates) ? templates : EMPTY_AGENT_TEAM_TEMPLATES
}

function worktreeRow(state: ReturnType<typeof useAppStore.getState>, worktreeId: string) {
  return (
    selectWorktreesByRepo(state)[getRepoIdFromWorktreeId(worktreeId)]?.find(
      (row) => row.id === worktreeId
    ) ?? null
  )
}

/** Project-group folder workspaces keep their default on their own persisted row, not a git worktree. */
function folderWorkspaceRow(state: ReturnType<typeof useAppStore.getState>, worktreeId: string) {
  const scope = parseWorkspaceKey(worktreeId)
  if (scope?.type !== 'folder') {
    return null
  }
  const rows = selectFolderWorkspaces(state) ?? []
  const hostId = getKnownExecutionHostIdForWorktree(state, worktreeId)
  return (
    findFolderWorkspaceRecord(rows, scope.folderWorkspaceId, hostId ?? undefined) ??
    findFolderWorkspaceRecord(rows, scope.folderWorkspaceId) ??
    null
  )
}

function savedWorktreeAgentTeam(
  state: ReturnType<typeof useAppStore.getState>,
  worktreeId: string
): WorktreeAgentTeamSetting | undefined {
  return (
    folderWorkspaceRow(state, worktreeId)?.agentTeam ?? worktreeRow(state, worktreeId)?.agentTeam
  )
}

const INHERIT_AGENT_TEAM: AgentTeamSelection = { mode: 'inherit' }

/** Worktrees store no inherit row, so a project default change reaches every inherited workspace. */
export function savedAgentTeamSelection(
  state: ReturnType<typeof useAppStore.getState>,
  worktreeId: string
): AgentTeamSelection {
  return savedWorktreeAgentTeam(state, worktreeId) ?? INHERIT_AGENT_TEAM
}

/** Resolved launch team plus the template it came from, which a paired host may not know by id. */
export type ResolvedAgentTeamLaunch = {
  team: RepoAgentTeam
  template: AgentTeamTemplate | null
}

/** Resolve one launch's team: explicit override, then the worktree's saved choice, then the project. */
export function resolveAgentTeam(
  state: ReturnType<typeof useAppStore.getState>,
  worktreeId: string,
  override?: AgentTeamSelection
): RepoAgentTeam | null {
  return resolveAgentTeamLaunch(state, worktreeId, override)?.team ?? null
}

export type AgentMenuTeamLaunch = {
  team: RepoAgentTeam | null
  launchTeam: AgentTeamSelection | null
}

/** One menu launch's team: a default inherit with no team launches ordinary; a vanished picked template refuses. */
export function resolveAgentMenuTeamLaunch(args: {
  state: ReturnType<typeof useAppStore.getState>
  worktreeId: string
  rowKind: 'chat' | 'cli' | 'terminal'
  supportsTemplates: boolean
  teamSelection: AgentTeamSelection | false
}): AgentMenuTeamLaunch | null {
  const explicitChoice = args.teamSelection !== false
  const selection =
    args.teamSelection === false
      ? args.rowKind === 'chat' && args.supportsTemplates
        ? savedAgentTeamSelection(args.state, args.worktreeId)
        : null
      : args.teamSelection
  const team = selection ? resolveAgentTeam(args.state, args.worktreeId, selection) : null
  const decision = decideAgentTeamLaunch({ explicitChoice, selection, team })
  return decision.kind === 'refuse' ? null : { team, launchTeam: decision.teamSelection }
}

export function resolveAgentTeamLaunch(
  state: ReturnType<typeof useAppStore.getState>,
  worktreeId: string,
  override?: AgentTeamSelection
): ResolvedAgentTeamLaunch | null {
  return resolveAgentTeamLaunchForProject(
    state,
    repoForWorktree(state, worktreeId),
    override ?? savedAgentTeamSelection(state, worktreeId),
    savedWorktreeAgentTeam(state, worktreeId)
  )
}

export function resolveAgentTeamForProject(
  state: ReturnType<typeof useAppStore.getState>,
  repo: Repo | null,
  selection: AgentTeamSelection,
  inherited?: WorktreeAgentTeamSetting
): RepoAgentTeam | null {
  return resolveAgentTeamLaunchForProject(state, repo, selection, inherited)?.team ?? null
}

export function resolveAgentTeamLaunchForProject(
  state: ReturnType<typeof useAppStore.getState>,
  repo: Repo | null,
  selection: AgentTeamSelection,
  inherited?: WorktreeAgentTeamSetting
): ResolvedAgentTeamLaunch | null {
  const choice = resolveAgentTeamChoice({
    selection,
    templates: agentTeamTemplates(state),
    ...(inherited ? { inherited } : {}),
    repo,
    missingTemplate: 'none'
  })
  if (choice.mode === 'none') {
    return null
  }
  return {
    team: choice.team,
    template: findAgentTeamTemplate(agentTeamTemplates(state), choice.templateId)
  }
}

/** Persist only explicit worktree choices; inherit stays absent so project edits reach it. */
export function worktreeAgentTeamSetting(
  selection: AgentTeamSelection
): WorktreeAgentTeamSetting | undefined {
  return selection.mode === 'inherit' ? undefined : selection
}

export function projectCoordinatorLaunchOptions(team: RepoAgentTeam) {
  const { model, effort } = team.coordinator
  if (!model) {
    return {}
  }
  const options = { model, ...(effort ? { effort } : {}) }
  return { sessionOptions: options, chatSessionOptions: options }
}
