import type { ReactNode } from 'react'
import { useAppStore } from '@/store'
import { getKnownExecutionHostIdForWorktree } from '@/lib/workspace/ownership/worktree-runtime-owner'
import { useNativeChatVisualOwner } from '../../media/visuals/native-chat-visual-owner'
import { useNativeChatTabOwnerWorktreeId } from '../../pane/ownership/use-native-chat-tab-owner'
import {
  LiveSessionReferenceHostContext,
  liveSessionHostIdForTarget
} from '../../live-session-reference-host'

/** 草稿引用只认真实聊天/群主机；群聊输入框不在 transcript scope 内时回退到标签所属工作区。 */
export function NativeChatLiveSessionHostProvider({
  positionTarget,
  children
}: {
  positionTarget?: string
  children: ReactNode
}): React.JSX.Element {
  const visualHostId = liveSessionHostIdForTarget(useNativeChatVisualOwner()?.target)
  const tabOwnerWorktreeId = useNativeChatTabOwnerWorktreeId(positionTarget ?? '')
  const tabHostId = useAppStore((state) =>
    visualHostId === null && tabOwnerWorktreeId !== null
      ? getKnownExecutionHostIdForWorktree(state, tabOwnerWorktreeId)
      : null
  )
  return (
    <LiveSessionReferenceHostContext.Provider value={visualHostId ?? tabHostId}>
      {children}
    </LiveSessionReferenceHostContext.Provider>
  )
}
