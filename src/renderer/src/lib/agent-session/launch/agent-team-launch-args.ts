import { projectAgentTeamPrompt, projectCoordinatorLaunchOptions } from '../../project-agent-team'
import { getRepoIdFromWorktreeId } from '../../../../../shared/worktree/id'
import type { ExecutionHostId } from '../../../../../shared/execution-host/execution-host'
import type { RepoAgentTeam } from '../../../../../shared/repository/repo-agent-team'

/** A team chat's launch: coordinator surface/options, roster prompt, and submit-after-ready delivery. */
export function agentTeamLaunchArgs(input: {
  team: RepoAgentTeam
  worktreeId: string
  executionHostId?: ExecutionHostId
  prompt?: string
  draftPrompt?: string
}) {
  return {
    requestedSurface: 'chat' as const,
    ...(input.executionHostId ? { selectedExecutionHostId: input.executionHostId } : {}),
    ...projectCoordinatorLaunchOptions(input.team),
    prompt: projectAgentTeamPrompt(
      input.team,
      getRepoIdFromWorktreeId(input.worktreeId),
      input.prompt ?? input.draftPrompt
    ),
    promptDelivery: 'submit-after-ready' as const
  }
}
