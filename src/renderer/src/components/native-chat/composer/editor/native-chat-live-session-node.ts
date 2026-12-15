import { Node, ReactNodeViewRenderer } from '@tiptap/react'
import { NativeChatLiveSessionPill } from './NativeChatLiveSessionPill'
import { LIVE_SESSION_MENTION_NODE } from './native-chat-prompt-document-text'

/** 草稿里的存活对话引用：标签展示标题，序列化始终返回原始 token。 */
export const NativeChatLiveSessionMention = Node.create({
  name: LIVE_SESSION_MENTION_NODE,
  group: 'inline',
  inline: true,
  atom: true,
  selectable: true,
  addNodeView: () => ReactNodeViewRenderer(NativeChatLiveSessionPill),
  // token 原样保存，避免双重转义或凭展示标题改 sessionId。
  addAttributes: () => ({ token: { default: '' }, sessionId: { default: '' } }),
  renderText: ({ node }) => String(node.attrs.token),
  renderHTML: ({ node }) => [
    'span',
    { 'data-native-chat-live-session': node.attrs.sessionId },
    node.attrs.token
  ]
})
