// 只激活当前窗口里同主机、同工作区的既有会话 tab，不新建会话也不回退到本机。
import {
  activateStructuredAgentSessionTab,
  findStructuredAgentSessionTab
} from '@/lib/agent-session/structured-agent-session-tab-activation'
import { structuredChatWorkspacesBySessionId } from '@/lib/agent-session/tab-identity/structured-chat-tab-index'
import { activateAndRevealWorkspace } from '@/lib/workspace/activation/worktree-activation'
import {
  executionHostIdForStructuredTarget,
  structuredAgentSessionTargetForHost
} from '@/runtime/native-chat/session-ownership/structured-agent-session-owner'
import { useAppStore } from '@/store/index'
import type { ExecutionHostId } from '../../../../shared/execution-host/execution-host'

export function activateLiveSessionReference(hostId: ExecutionHostId, sessionId: string): boolean {
  const target = structuredAgentSessionTargetForHost(hostId)
  if (!target) {
    return false
  }
  const owner = executionHostIdForStructuredTarget(target)
  const state = useAppStore.getState()
  for (const workspaceId of structuredChatWorkspacesBySessionId(
    state.unifiedTabsByWorktree,
    sessionId
  )) {
    const tab = findStructuredAgentSessionTab(state.unifiedTabsByWorktree, {
      workspaceId,
      sessionId,
      target
    })
    if (!tab) {
      continue
    }
    if (activateAndRevealWorkspace(workspaceId, { executionHostId: owner }) === false) {
      return false
    }
    return activateStructuredAgentSessionTab({
      worktreeId: workspaceId,
      tabId: tab.id,
      target,
      flashPane: true
    })
  }
  return false
}
