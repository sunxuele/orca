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
import type { BotLiveSessionRow } from '../../shared/bots/bot-live-session'
import type { ExecutionHostId } from '../../shared/execution-host/execution-host'
import { redactBotText } from '../../shared/bots/bot-text-scan'
import { nativeChatFindSource } from '../../shared/native-chat/find/native-chat-find-text'
import { getRepoIdFromWorktreeId } from '../../shared/worktree/id'
import { parseWorkspaceKey } from '../../shared/workspace/identity/workspace-scope'
import { agentSessionRecordShownName } from '../runtime/agent-session/records/agent-session-record-shown-name'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import { requireStructuredHost } from './bot-structured-host'

type LiveSessionEntry = {
  row: BotLiveSessionRow
  activityAt: number
}

type LiveSessionItem = { role: string; text: string }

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

function workspaceNames(
  runtime: OrcaRuntimeService,
  workspaceId: string,
  executionHostId: ExecutionHostId
): { workspaceName: string; projectName?: string } {
  const store = runtime.requireStore()
  const scope = parseWorkspaceKey(workspaceId)
  if (scope?.type === 'folder') {
    const folder =
      store.getFolderWorkspace?.(scope.folderWorkspaceId) ??
      store.getFolderWorkspaces?.().find((entry) => entry.id === scope.folderWorkspaceId)
    const group = folder?.projectGroupId
      ? (store.getProjectGroup?.(folder.projectGroupId) ??
        store.getProjectGroups?.().find((entry) => entry.id === folder.projectGroupId))
      : undefined
    const workspaceName = folder?.name?.trim() || workspaceId
    const projectName = group?.name?.trim()
    return {
      workspaceName,
      ...(projectName && projectName !== workspaceName ? { projectName } : {})
    }
  }
  const worktreeId = scope?.type === 'worktree' ? scope.worktreeId : workspaceId
  const repoId = getRepoIdFromWorktreeId(worktreeId)
  const repo = store.getRepo?.(repoId) ?? store.getRepos?.().find((entry) => entry.id === repoId)
  const meta =
    store.getWorktreeMetaForHost?.(worktreeId, executionHostId) ??
    store.getWorktreeMeta?.(worktreeId)
  const workspaceName = meta?.displayName?.trim() || repo?.displayName?.trim() || workspaceId
  const projectName = repo?.displayName?.trim()
  return {
    workspaceName,
    ...(projectName && projectName !== workspaceName ? { projectName } : {})
  }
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
  runtime: OrcaRuntimeService,
  sessionId: string
): LiveSessionEntry | null {
  const store = host.deps.store
  if (!store.isSessionTabVisible(sessionId) || store.isSessionUnreadable(sessionId)) {
    return null
  }
  const record = store.getConversation(sessionId)
  if (!record || record.location.executionHostId !== store.hostId) {
    return null
  }
  const summary = host.readStatusSummary(sessionId)
  const { workspaceName, projectName } = workspaceNames(
    runtime,
    record.location.workspaceId,
    record.location.executionHostId
  )
  return {
    row: {
      sessionId,
      title: agentSessionRecordShownName(store, record)?.trim() ?? '',
      workspaceId: record.location.workspaceId,
      workspaceName,
      ...(projectName ? { projectName } : {}),
      status: liveStatus(host, record, summary)
    },
    activityAt: summary?.statusStartedAt ?? record.lastTurn?.at ?? record.updatedAt
  }
}

function liveSessionEntries(
  host: Awaited<ReturnType<typeof requireStructuredHost>>,
  runtime: OrcaRuntimeService
): LiveSessionEntry[] {
  return host.deps.store
    .listVisibleSessionIds()
    .flatMap((sessionId) => {
      const entry = liveSessionEntry(host, runtime, sessionId)
      return entry ? [entry] : []
    })
    .sort((left, right) => right.activityAt - left.activityAt)
}

function visibleRecords(items: readonly AgentJournalRenderItem[]): LiveSessionItem[] {
  return items.flatMap((item) => {
    if (
      item.body.kind === 'message' &&
      (item.body.role === 'user' || item.body.role === 'assistant')
    ) {
      const projected = projectStructuredItemToNativeChat(item)
      const text = projected ? nativeChatFindSource(projected)?.trim() : undefined
      return text ? [{ role: item.body.role, text: redactBotText(text).text }] : []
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

export async function listBotLiveSessions(
  runtime: OrcaRuntimeService
): Promise<BotLiveSessionRow[]> {
  const host = await requireStructuredHost(runtime)
  return liveSessionEntries(host, runtime).map(({ row }) => row)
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
  const entry = liveSessionEntry(host, runtime, sessionId)
  if (!entry) {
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
    session: entry.row,
    items: visibleRecords(result.page.items),
    ...(nextBefore ? { nextBefore } : {})
  }
}
