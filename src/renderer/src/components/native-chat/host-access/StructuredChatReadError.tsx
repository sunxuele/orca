import { NativeChatEmptyState } from './NativeChatEmptyState'
import type { StructuredAgentSessionReadFailureNotice } from '../messages/notices/structured-agent-session-read-failure-notice'

export function StructuredChatReadError({
  failure
}: {
  failure?: StructuredAgentSessionReadFailureNotice | null
}) {
  return (
    <NativeChatEmptyState
      kind="error"
      retrying={!failure?.final}
      headline={failure?.named ? failure.text : undefined}
    />
  )
}
