// 纯文本消息/群回复里的会话引用切成可点标签，其余文字原样保留。
import { useMemo, type ReactNode } from 'react'
import {
  botLiveSessionMentionLabel,
  botLiveSessionMentions
} from '../../../../shared/bots/bot-live-session-mention'
import type { ExecutionHostId } from '../../../../shared/execution-host/execution-host'
import { LiveSessionReference } from './LiveSessionReference'
import { useLiveSessionReferenceHost } from './live-session-reference-host'

export type LiveSessionReferenceToken = {
  sessionId: string
  label: string
  start: number
  end: number
}

export function liveSessionReferenceTokens(text: string): LiveSessionReferenceToken[] {
  return botLiveSessionMentions(text)
    .map((mention) => {
      const label = botLiveSessionMentionLabel(text.slice(mention.start, mention.end))
      return { ...mention, label: label || mention.sessionId }
    })
    .filter((mention) => mention.label.length > 0)
}

export function LiveSessionReferenceText({
  text,
  hostId
}: {
  text: string
  hostId?: ExecutionHostId | null
}): React.JSX.Element {
  const resolvedHostId = useLiveSessionReferenceHost(hostId)
  const tokens = useMemo(() => liveSessionReferenceTokens(text), [text])
  if (tokens.length === 0) {
    return <>{text}</>
  }
  const parts: ReactNode[] = []
  let at = 0
  for (const token of tokens) {
    if (token.start > at) {
      parts.push(text.slice(at, token.start))
    }
    parts.push(
      <LiveSessionReference
        key={`${token.start}:${token.sessionId}`}
        sessionId={token.sessionId}
        label={token.label}
        hostId={resolvedHostId}
      />
    )
    at = token.end
  }
  if (at < text.length) {
    parts.push(text.slice(at))
  }
  return <>{parts}</>
}
