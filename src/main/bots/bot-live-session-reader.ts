// Read-only view of live native chats on this host: human-visible tabs only, never closed or foreign-host rows.
import type { AgentJournalCursor } from '../../shared/agent-session/journal/agent-session-journal-identity'
import type { AgentJournalRenderItem } from '../../shared/agent-session/journal/agent-session-journal-types'
import type { AgentSessionConversationView } from '../../shared/agent-session/lifecycle/leases/agent-session-conversation-view'
import { projectStructuredItemToNativeChat } from '../../shared/agent-session/view/structured-agent-session-projection'
import {
  AGENT_SESSION_HISTORY_DEFAULT_LIMIT,
  AGENT_SESSION_HISTORY_MAX_LIMIT,
  type AgentSessionStatusSummary
} from '../../shared/agent-session/agent-session-wire'
import type { BotLiveSessionPreview, BotLiveSessionRow } from '../../shared/bots/bot-live-session'
import { redactBotText } from '../../shared/bots/bot-text-scan'
import type { NativeChatMessage } from '../../shared/native-chat/native-chat-types'
import { isNativeChatOrcaCard } from '../../shared/native-chat/native-chat-orca-card'
import { nativeChatFindSource } from '../../shared/native-chat/find/native-chat-find-text'
import { sliceAtCodeUnitLimit } from '../../shared/text/surrogate-safe-text-slice'
import { agentSessionRecordShownName } from '../runtime/agent-session/records/agent-session-record-shown-name'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import { liveSessionMetadata, workspaceMetadata } from './bot-live-session-metadata'
import { sessionRole } from './bot-live-session-role'
import { requireStructuredHost } from './bot-structured-host'

type LiveSessionItem = { role: string; text: string }

const PREVIEW_HISTORY_LIMIT = 40
const PREVIEW_MAX_CHARS = 240

function encodeCursor(cursor: AgentJournalCursor): string {
  return Buffer.from(JSON.stringify(cursor), 'utf8').toString('base64url')
}

function decodeCursor(value: string): AgentJournalCursor {
  let parsed: unknown
  try {
    parsed = JSON.parse(Buffer.from(value, 'base64url').toString('utf8'))
  } catch {
    throw new Error('invalid_live_session_cursor')
  }
  if (
    typeof parsed !== 'object' ||
    parsed === null ||
    !('epoch' in parsed) ||
    !('sequence' in parsed) ||
    typeof parsed.epoch !== 'string' ||
    typeof parsed.sequence !== 'number' ||
    !Number.isInteger(parsed.sequence) ||
    parsed.sequence < 0
  ) {
    throw new Error('invalid_live_session_cursor')
  }
  return { epoch: parsed.epoch, sequence: parsed.sequence }
}

function liveStatus(
  host: Awaited<ReturnType<typeof requireStructuredHost>>,
  record: AgentSessionConversationView,
  summary: AgentSessionStatusSummary | undefined
): string {
  if (summary?.status === 'working') {
    return 'working'
  }
  if (summary?.status === 'attention') {
    return 'waiting'
  }
  if (summary?.status === 'idle') {
    return 'idle'
  }
  return host.agentRunning(record.sessionId) ? 'working' : 'idle'
}

function liveSessionEntry(
  host: Awaited<ReturnType<typeof requireStructuredHost>>,
  sessionId: string,
  metadata: ReturnType<typeof liveSessionMetadata>
): BotLiveSessionRow | null {
  const store = host.deps.store
  if (!store.isSessionTabVisible(sessionId) || store.isSessionUnreadable(sessionId)) {
    return null
  }
  const record = store.getConversation(sessionId)
  if (!record || record.location.executionHostId !== store.hostId) {
    return null
  }
  const summary = host.readStatusSummary(sessionId)
  const workspace = workspaceMetadata(
    metadata,
    record.location.workspaceId,
    record.location.executionHostId
  )
  const role = sessionRole(metadata, record, sessionId)
  const teamName =
    role === 'coordinator'
      ? metadata.teamNameBySession.get(sessionId)
      : role === 'worker'
        ? metadata.workerTeamNameBySession.get(sessionId)
        : undefined
  const provider = record.provider.trim()
  return {
    sessionId,
    title: agentSessionRecordShownName(store, record)?.trim() ?? '',
    workspaceId: record.location.workspaceId,
    workspaceName: workspace.workspaceName,
    ...(workspace.projectName ? { projectName: workspace.projectName } : {}),
    ...(workspace.projectId ? { projectId: workspace.projectId } : {}),
    status: liveStatus(host, record, summary),
    ...(provider ? { provider } : {}),
    activityAt: summary?.statusStartedAt ?? record.lastTurn?.at ?? record.updatedAt,
    role,
    ...(teamName ? { teamName } : {})
  }
}

function liveSessionEntries(
  host: Awaited<ReturnType<typeof requireStructuredHost>>,
  sessionIds: readonly string[],
  metadata: ReturnType<typeof liveSessionMetadata>
): BotLiveSessionRow[] {
  return sessionIds
    .flatMap((sessionId) => {
      const entry = liveSessionEntry(host, sessionId, metadata)
      return entry ? [entry] : []
    })
    .sort((left, right) => (right.activityAt ?? 0) - (left.activityAt ?? 0))
}

type ProjectedVisibleMessage = {
  role: 'user' | 'assistant'
  projected: NativeChatMessage
  text: string
}

function projectedVisibleMessage(item: AgentJournalRenderItem): ProjectedVisibleMessage | null {
  if (
    item.body.kind !== 'message' ||
    (item.body.role !== 'user' && item.body.role !== 'assistant')
  ) {
    return null
  }
  const projected = projectStructuredItemToNativeChat(item)
  if (!projected) {
    return null
  }
  const text = nativeChatFindSource(projected)?.trim()
  return text ? { role: item.body.role, projected, text } : null
}

function visibleMessage(
  item: AgentJournalRenderItem
): { role: 'user' | 'assistant'; text: string } | null {
  const message = projectedVisibleMessage(item)
  return message ? { role: message.role, text: redactBotText(message.text).text } : null
}

function visibleRecords(items: readonly AgentJournalRenderItem[]): LiveSessionItem[] {
  return items.flatMap((item) => {
    const message = visibleMessage(item)
    if (message) {
      return [message]
    }
    if (item.body.kind !== 'tool-call' && item.body.kind !== 'diff') {
      return []
    }
    const projected = projectStructuredItemToNativeChat(item)
    if (!projected) {
      return []
    }
    const call = projected.blocks.find((block) => block.type === 'tool-call')
    const toolName = call?.type === 'tool-call' ? call.name : 'tool'
    return projected.blocks.flatMap((block) => {
      if (block.type !== 'tool-result') {
        return []
      }
      const output = block.output.trim()
      if (!output) {
        return []
      }
      const text = redactBotText(`${toolName}${block.isError ? ' error' : ''}\n${output}`).text
      return [{ role: 'tool', text }]
    })
  })
}

function previewMessage(
  item: AgentJournalRenderItem
): { role: 'user' | 'assistant'; text: string } | null {
  const message = projectedVisibleMessage(item)
  if (
    !message ||
    isNativeChatOrcaCard(message.projected) ||
    (message.projected.role === 'user' && message.projected.from) ||
    message.projected.blocks.some(
      (block) => block.type === 'tool-call' || block.type === 'tool-result'
    )
  ) {
    return null
  }
  return { role: message.role, text: redactBotText(message.text).text }
}

function previewExcerpt(text: string): string | undefined {
  const line = text.replace(/\s+/g, ' ').trim()
  return line ? sliceAtCodeUnitLimit(line, PREVIEW_MAX_CHARS) : undefined
}

export async function listBotLiveSessions(
  runtime: OrcaRuntimeService
): Promise<BotLiveSessionRow[]> {
  const host = await requireStructuredHost(runtime)
  const sessionIds = host.deps.store.listVisibleSessionIds()
  return liveSessionEntries(host, sessionIds, liveSessionMetadata(runtime, sessionIds))
}

export async function readBotLiveSession(
  runtime: OrcaRuntimeService,
  sessionId: string,
  options?: { before?: string; limit?: number }
): Promise<{
  session: BotLiveSessionRow
  items: { role: string; text: string }[]
  nextBefore?: string
}> {
  const host = await requireStructuredHost(runtime)
  const metadata = liveSessionMetadata(runtime, [sessionId])
  const session = liveSessionEntry(host, sessionId, metadata)
  if (!session) {
    throw new Error('live_session_not_found')
  }
  const cursor = options?.before ? decodeCursor(options.before) : undefined
  const limit = Math.min(
    Math.max(options?.limit ?? AGENT_SESSION_HISTORY_DEFAULT_LIMIT, 1),
    AGENT_SESSION_HISTORY_MAX_LIMIT
  )
  const result = await host.history({
    sessionId,
    direction: cursor ? 'before' : 'tail',
    ...(cursor ? { cursor } : {}),
    limit
  })
  const nextBefore = result.page.hasOlder ? encodeCursor(result.page.window.nextCursor) : undefined
  return {
    session,
    items: visibleRecords(result.page.items),
    ...(nextBefore ? { nextBefore } : {})
  }
}

export async function readBotLiveSessionPreview(
  runtime: OrcaRuntimeService,
  sessionId: string
): Promise<BotLiveSessionPreview> {
  const host = await requireStructuredHost(runtime)
  const metadata = liveSessionMetadata(runtime, [sessionId])
  const session = liveSessionEntry(host, sessionId, metadata)
  if (!session) {
    throw new Error('live_session_not_found')
  }
  const result = await host.history({
    sessionId,
    direction: 'tail',
    limit: PREVIEW_HISTORY_LIMIT
  })
  let lastUser: string | undefined
  let lastAssistant: string | undefined
  for (
    let index = result.page.items.length - 1;
    index >= 0 && (lastUser === undefined || lastAssistant === undefined);
    index -= 1
  ) {
    const message = previewMessage(result.page.items[index]!)
    const text = message ? previewExcerpt(message.text) : undefined
    if (!message || !text) {
      continue
    }
    if (message.role === 'user') {
      lastUser ??= text
    } else {
      lastAssistant ??= text
    }
  }
  return {
    session,
    ...(lastUser !== undefined ? { lastUser } : {}),
    ...(lastAssistant !== undefined ? { lastAssistant } : {})
  }
}
