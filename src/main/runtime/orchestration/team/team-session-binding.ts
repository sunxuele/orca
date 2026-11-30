import type { AgentSessionExecutionLocation } from '../../../../shared/agent-session/lifecycle/agent-session-record'
import {
  resolveAgentTeamChoice,
  type AgentTeamSelection,
  type AgentTeamTemplate,
  type WorktreeAgentTeamSetting
} from '../../../../shared/repository/agent-team-template'
import type { RepoAgentTeam } from '../../../../shared/repository/repo-agent-team'
import { getRepoIdFromWorktreeId } from '../../../../shared/worktree/id'
import { parseWorkspaceKey } from '../../../../shared/workspace/identity/workspace-scope'
import type { OrcaRuntimeService } from '../../orca-runtime'
import { writeTeamSessionBinding, type TeamSessionBinding } from './team-store'

/** Resolve one structured create's team into the frozen binding the session will carry. */
export function resolveTeamSessionBinding(input: {
  sessionId: string
  workspaceId: string
  repoId: string
  provider: string
  selection: AgentTeamSelection
  templates: readonly AgentTeamTemplate[] | undefined
  /** Client-resolved content for the selected template; a paired host need not share that client's settings. */
  template?: AgentTeamTemplate
  worktreeTeam?: WorktreeAgentTeamSetting
  repo: {
    agentTeam?: RepoAgentTeam | null
    defaultAgentTeamTemplateId?: string | null
  } | null
}): TeamSessionBinding {
  const choice = resolveAgentTeamChoice({
    selection: input.selection,
    templates: withClientTemplate(input.templates, input.template),
    ...(input.worktreeTeam ? { inherited: input.worktreeTeam } : {}),
    repo: input.repo,
    missingTemplate: 'error'
  })
  if (input.template && (choice.mode !== 'team' || choice.templateId !== input.template.id)) {
    throw new Error('The delivered agent team template does not match the selected team.')
  }
  if (choice.mode === 'team' && choice.team.coordinator.agent !== input.provider) {
    throw new Error(
      `This conversation started as ${input.provider}, but the selected team coordinator is ${choice.team.coordinator.agent}.`
    )
  }
  return {
    sessionId: input.sessionId,
    workspaceId: input.workspaceId,
    repoId: input.repoId,
    provider: input.provider,
    mode: choice.mode,
    team: choice.mode === 'team' ? choice.team : null,
    templateId: choice.mode === 'team' ? choice.templateId : null
  }
}

/** The create's delivered template wins over a same-id copy in host settings. */
function withClientTemplate(
  templates: readonly AgentTeamTemplate[] | undefined,
  delivered: AgentTeamTemplate | undefined
): readonly AgentTeamTemplate[] | undefined {
  if (!delivered) {
    return templates
  }
  return [delivered, ...(templates ?? []).filter(({ id }) => id !== delivered.id)]
}

/** A frozen binding decides new plans; only a session created before bindings uses the legacy project team. */
export function requirePlanTeam(input: {
  binding: TeamSessionBinding | null
  sessionId: string
  workspaceId: string
  provider: string
  legacyTeam: RepoAgentTeam | null
}): RepoAgentTeam {
  const { binding } = input
  if (binding) {
    if (
      binding.sessionId !== input.sessionId ||
      binding.workspaceId !== input.workspaceId ||
      binding.provider !== input.provider
    ) {
      throw new Error('The frozen project team does not match this session')
    }
    if (binding.mode === 'none' || !binding.team) {
      throw new Error('This conversation was started without a project team')
    }
    if (binding.team.coordinator.agent !== input.provider) {
      throw new Error('Only the configured coordinator agent can submit a project team plan')
    }
    return binding.team
  }
  if (!input.legacyTeam || input.legacyTeam.coordinator.agent !== input.provider) {
    throw new Error('Only the configured coordinator agent can submit a project team plan')
  }
  return input.legacyTeam
}

/** Freeze the selected team into the session before its first turn can submit a plan. */
export async function bindTeamSessionAtCreate(args: {
  runtime: Pick<OrcaRuntimeService, 'listRepos' | 'requireStore' | 'getOrchestrationDb'>
  sessionId: string
  location: AgentSessionExecutionLocation
  /** The provider the host actually resolved, never a client claim. */
  provider: string
  selection: AgentTeamSelection
  /** The client resolved this content from its own settings; the host validates and freezes it. */
  template?: AgentTeamTemplate
}): Promise<TeamSessionBinding> {
  const store = args.runtime.requireStore()
  const workspaceId = args.location.workspaceId
  const repoId = getRepoIdFromWorktreeId(workspaceId)
  const meta =
    store.getWorktreeMetaForHost?.(workspaceId, args.location.executionHostId) ??
    store.getWorktreeMeta(workspaceId)
  // A project-group folder workspace persists its own default instead of a git worktree row.
  const folderScope = parseWorkspaceKey(workspaceId)
  const folderTeam =
    folderScope?.type === 'folder'
      ? store.getFolderWorkspaces?.().find((row) => row.id === folderScope.folderWorkspaceId)
          ?.agentTeam
      : undefined
  const worktreeTeam = meta?.agentTeam ?? folderTeam
  return writeTeamSessionBinding(
    args.runtime.getOrchestrationDb(),
    resolveTeamSessionBinding({
      sessionId: args.sessionId,
      workspaceId,
      repoId,
      provider: args.provider,
      selection: args.selection,
      templates: store.getSettings().agentTeamTemplates,
      ...(args.template ? { template: args.template } : {}),
      ...(worktreeTeam ? { worktreeTeam } : {}),
      repo: args.runtime.listRepos().find((row) => row.id === repoId) ?? null
    })
  )
}

/** A prepared create's team fields, so its call site stays independent of the binding shape. */
export async function bindTeamSessionForPreparedCreate(
  args: {
    runtime: Pick<OrcaRuntimeService, 'listRepos' | 'requireStore' | 'getOrchestrationDb'>
    envelope: { sessionId: string }
    agentTeam?: AgentTeamSelection
    agentTeamTemplate?: AgentTeamTemplate
  },
  resolved: { location: AgentSessionExecutionLocation; provider: string }
): Promise<TeamSessionBinding | null> {
  // No choice means an older client or an internal create; leave it unbound so its legacy
  // project team still authorizes plans exactly as before templates existed.
  if (!args.agentTeam) {
    return null
  }
  return bindTeamSessionAtCreate({
    runtime: args.runtime,
    sessionId: args.envelope.sessionId,
    location: resolved.location,
    provider: resolved.provider,
    selection: args.agentTeam,
    ...(args.agentTeamTemplate ? { template: args.agentTeamTemplate } : {})
  })
}
