import { agentTeamLaunchArgs } from '@/lib/agent-session/launch/agent-team-launch-args'
import { resolveRemoteTeamLaunchSafely } from '@/lib/agent-session/launch/remote-team-launch'
import { resolveAgentTeamLaunch } from '@/lib/project-agent-team'
import { getResolvedExecutionHostIdForWorktree } from '@/lib/workspace/ownership/resolved-worktree-execution-host'
import { structuredAgentSessionTargetForHost } from '@/runtime/native-chat/session-ownership/structured-agent-session-owner'
import type { TuiAgent } from '../../../../../../shared/agent-launch/catalog/tui-agent'
import type {
  AgentTeamSelection,
  AgentTeamTemplate
} from '../../../../../../shared/repository/agent-team-template'
import type { AppState } from '@/store/types'

/** Resolve a continuation's team choice, map it on a paired host, and build its launch args. */
export async function resolveContinuationTeamLaunch(args: {
  state: AppState
  worktreeId: string
  teamSelection: AgentTeamSelection
  signal?: AbortSignal
  prompt: string
}): Promise<{
  teamLaunch: ReturnType<typeof agentTeamLaunchArgs>
  agent: TuiAgent
  selection: AgentTeamSelection
  template?: AgentTeamTemplate
} | null> {
  const resolved = resolveAgentTeamLaunch(args.state, args.worktreeId, args.teamSelection)
  if (!resolved) {
    return null
  }
  const hostId = getResolvedExecutionHostIdForWorktree(args.state, args.worktreeId) ?? undefined
  const target = hostId ? structuredAgentSessionTargetForHost(hostId) : null
  const mapped = await resolveRemoteTeamLaunchSafely({
    target,
    worktreeId: args.worktreeId,
    team: resolved.team,
    selection: args.teamSelection,
    template: resolved.template,
    ...(args.signal ? { isCancelled: () => args.signal?.aborted === true } : {})
  })
  if (!mapped) {
    return null
  }
  return {
    teamLaunch: agentTeamLaunchArgs({
      team: mapped.team,
      worktreeId: args.worktreeId,
      ...(hostId ? { executionHostId: hostId } : {}),
      prompt: args.prompt
    }),
    agent: mapped.team.coordinator.agent,
    selection: mapped.selection,
    ...(mapped.template ? { template: mapped.template } : {})
  }
}
