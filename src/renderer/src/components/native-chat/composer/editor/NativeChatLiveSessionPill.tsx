import { NodeViewWrapper, type NodeViewProps } from '@tiptap/react'
import { botLiveSessionMentionLabel } from '../../../../../../shared/bots/bot-live-session-mention'
import { LiveSessionReference } from '../../LiveSessionReference'

/** 输入框里的存活对话引用：复用共用标签展示与跳转，草稿保留原 token。 */
export function NativeChatLiveSessionPill({ node }: NodeViewProps): React.JSX.Element {
  const token = String(node.attrs.token)
  const sessionId = String(node.attrs.sessionId)
  return (
    <NodeViewWrapper
      as="span"
      className="inline"
      contentEditable={false}
      data-native-chat-live-session={sessionId}
      onMouseDown={(event) => event.preventDefault()}
    >
      <LiveSessionReference sessionId={sessionId} label={botLiveSessionMentionLabel(token)} />
    </NodeViewWrapper>
  )
}
