import type { AgentSessionConversationView } from '../../shared/agent-session/lifecycle/leases/agent-session-conversation-view'
import { isOrcaSessionId } from '../../shared/agent-session/identity/orca-session-address'
import { isBotGroupMemberSession } from '../../shared/bots/bot-group'
import { botOfHomeWorkspace } from '../../shared/bots/bot-homes'
import type { BotLiveSessionRole } from '../../shared/bots/bot-live-session'
import { canonicalOrcaSessionId } from '../runtime/orchestration/addressing/session-lineage/canonical-orca-session-id'
import { structuredWorkerProcessIncarnation } from '../runtime/orchestration/terminal-authority/structured-sessions/structured-worker-incarnation'
import { structuredWorkerHostScope } from '../runtime/orchestration/terminal-authority/structured-sessions/structured-worker-identity'
import type { LiveSessionMetadata } from './bot-live-session-metadata'

function isWorkerSession(
  metadata: LiveSessionMetadata,
  record: AgentSessionConversationView
): boolean {
  const party = metadata.party
  const scope = structuredWorkerHostScope(record.location)
  if (!party || !scope) {
    return false
  }
  const sessionId = isOrcaSessionId(record.sessionId)
    ? canonicalOrcaSessionId(record.sessionId)
    : record.sessionId
  const incarnation = structuredWorkerProcessIncarnation(sessionId)
  const resource = party.getWorkerTerminalResourceByProcessIncarnation(incarnation)
  return (
    resource?.host_scope === JSON.stringify(scope) ||
    party.hasRecordedStructuredWorkerSession(sessionId, incarnation)
  )
}

export function sessionRole(
  metadata: LiveSessionMetadata,
  record: AgentSessionConversationView,
  sessionId: string
): BotLiveSessionRole {
  if (metadata.coordinatorSessions.has(sessionId)) {
    return 'coordinator'
  }
  if (isWorkerSession(metadata, record)) {
    return 'worker'
  }
  if (
    isBotGroupMemberSession(sessionId) ||
    botOfHomeWorkspace(metadata.bots, record.location.workspaceId)
  ) {
    return 'bot'
  }
  return 'chat'
}
