import { useAppStore } from '../../../store/index'
import { useLiveSessionPreferences } from '@/lib/agent-session/live-session-preferences'
import { resolveWorktreeDisplayName } from '@/lib/workspace/display/worktree-default-display-name'
import { stripLeadingAgentTitleDecoration } from '../../../../../shared/agent-status/title/agent-title-decoration'
import { structuredAgentSessionOwnerForTab } from '@/runtime/native-chat/session-ownership/structured-agent-session-owner'
import type { ExecutionHostId } from '../../../../../shared/execution-host/execution-host'
import type { LiveSessionTabInfo } from '../terminal-tabs/sortable-tab-props'

type LiveSessionTabSource = {
  worktreeId: string
  executionHostId?: ExecutionHostId
  entityId: string
  customLabel?: string | null
  label: string
}

/** 解析原生聊天标签页的存活会话主机、工作区、别名与引用信息。 */
export function useLiveSessionTabInfo(
  tab: LiveSessionTabSource | undefined,
  conversationName: string | null,
  userNamed: boolean
): {
  liveAlias: string | undefined
  customLabel: string | null
  title: string
  liveSession: LiveSessionTabInfo | undefined
} {
  const hostId = useAppStore((state) =>
    tab ? structuredAgentSessionOwnerForTab(state, tab) : null
  )
  const workspaceName = useAppStore((state) => {
    if (!tab || !hostId) {
      return ''
    }
    const worktree = state.getKnownWorktreeById(tab.worktreeId, hostId)
    return worktree ? resolveWorktreeDisplayName(worktree) : ''
  })
  const preferences = useLiveSessionPreferences(hostId)
  const liveAlias = tab ? preferences[tab.entityId]?.alias?.trim() || undefined : undefined
  const customLabel = userNamed && conversationName ? null : (tab?.customLabel ?? null)
  const title = tab
    ? (customLabel ?? stripLeadingAgentTitleDecoration(conversationName ?? tab.label))
    : ''
  const liveSession =
    tab && hostId
      ? {
          hostId,
          sessionId: tab.entityId,
          workspaceName,
          title: title.trim() || tab.entityId
        }
      : undefined
  return { liveAlias, customLabel, title, liveSession }
}
