import { activateStructuredAgentSessionById } from '@/lib/agent-session/structured-agent-session-tab-activation'
import { structuredChatWorkspacesBySessionId } from '@/lib/agent-session/tab-identity/structured-chat-tab-index'
import { activateAndRevealWorkspace } from '@/lib/workspace/activation/worktree-activation'
import { useAppStore } from '@/store/index'
import type { TeamDashboardRevealArgs } from '../../../../../shared/orchestration/team-dashboard-plans'

/** Focus a coordinator or worker chat; the session may live in a sibling worktree of the plan. */
export function revealTeamSession(args: TeamDashboardRevealArgs): boolean {
  const state = useAppStore.getState()
  const sessionWorkspaces = structuredChatWorkspacesBySessionId(
    state.unifiedTabsByWorktree,
    args.sessionId
  )
  const worktreeId =
    sessionWorkspaces.find((candidate) => candidate === args.worktreeId) ??
    sessionWorkspaces[0] ??
    args.worktreeId
  if (activateAndRevealWorkspace(worktreeId) === false) {
    return false
  }
  return activateStructuredAgentSessionById({ worktreeId, sessionId: args.sessionId })
}
