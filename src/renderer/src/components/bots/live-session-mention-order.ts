import { BOT_LIVE_SESSION_MENTION_PREFIX } from '../../../../shared/bots/bot-live-session-mention'
import type { BotLiveSessionRow } from '../../../../shared/bots/bot-live-session'
import type { LiveSessionPreferences } from '@/lib/agent-session/live-session-preferences'
import type { NativeChatLiveSessionGroup } from '../native-chat/composer/native-chat-composer-types'

export function botLiveSessionMentionKey(sessionId: string): string {
  return `${BOT_LIVE_SESSION_MENTION_PREFIX}${sessionId}`
}

function sessionActivityAt(session: BotLiveSessionRow): number {
  return typeof session.activityAt === 'number' && Number.isFinite(session.activityAt)
    ? session.activityAt
    : 0
}

// 排序优先级：固定、最近、当前工作区、同项目其他工作区、其他项目。
function priorityBucket(
  session: BotLiveSessionRow,
  preferences: LiveSessionPreferences,
  recent: ReadonlySet<string>,
  currentWorkspaceId: string | null,
  currentProjectId: string | null
): number {
  if (preferences[session.sessionId]?.pinned === true) {
    return 0
  }
  if (recent.has(botLiveSessionMentionKey(session.sessionId))) {
    return 1
  }
  if (currentWorkspaceId !== null && session.workspaceId === currentWorkspaceId) {
    return 2
  }
  if (
    currentProjectId !== null &&
    session.projectId === currentProjectId &&
    session.workspaceId !== currentWorkspaceId
  ) {
    return 3
  }
  return 4
}

export function resolveCurrentProjectId(
  sessions: readonly BotLiveSessionRow[],
  currentWorkspaceId: string | null,
  currentProjectId?: string | null
): string | null {
  return (
    currentProjectId?.trim() ||
    (currentWorkspaceId
      ? (sessions.find((session) => session.workspaceId === currentWorkspaceId)?.projectId ?? null)
      : null)
  )
}

function workspaceKeyOf(session: BotLiveSessionRow): string {
  return session.workspaceId || session.workspaceName
}

function projectKeyOf(session: BotLiveSessionRow): string {
  return session.projectId?.trim() || session.projectName?.trim() || workspaceKeyOf(session)
}

// 可见分组提示与排序桶一致，工作区/项目组以稳定 key 作为分界。
export function liveSessionGroupFor(
  session: BotLiveSessionRow,
  preferences: LiveSessionPreferences,
  recent: ReadonlySet<string>,
  currentWorkspaceId: string | null,
  currentProjectId: string | null
): NativeChatLiveSessionGroup {
  const bucket = priorityBucket(session, preferences, recent, currentWorkspaceId, currentProjectId)
  const workspaceName = session.workspaceName.trim() || session.workspaceId
  const projectName = session.projectName?.trim() || undefined
  const base = {
    workspaceName,
    ...(projectName ? { projectName } : {})
  }
  if (bucket === 0) {
    return { kind: 'pinned', key: 'pinned', ...base }
  }
  if (bucket === 1) {
    return { kind: 'recent', key: 'recent', ...base }
  }
  const workspaceKey = workspaceKeyOf(session)
  const projectKey = projectKeyOf(session)
  if (bucket === 2) {
    return { kind: 'current-workspace', key: `current:${workspaceKey}`, ...base }
  }
  if (bucket === 3) {
    return {
      kind: 'same-project',
      key: `same-project:${projectKey}:${workspaceKey}`,
      ...base
    }
  }
  return {
    kind: 'other-project',
    key: `other-project:${projectKey}:${workspaceKey}`,
    ...base
  }
}

type SessionGroup = {
  rows: BotLiveSessionRow[]
  maxActivity: number
  firstIndex: number
}

function groupBy(
  rows: readonly BotLiveSessionRow[],
  keyOf: (row: BotLiveSessionRow) => string,
  indexOf: (row: BotLiveSessionRow) => number
): SessionGroup[] {
  const groups = new Map<string, SessionGroup>()
  for (const row of rows) {
    const key = keyOf(row)
    const activity = sessionActivityAt(row)
    const index = indexOf(row)
    const existing = groups.get(key)
    if (!existing) {
      groups.set(key, { rows: [row], maxActivity: activity, firstIndex: index })
      continue
    }
    existing.rows.push(row)
    existing.maxActivity = Math.max(existing.maxActivity, activity)
    existing.firstIndex = Math.min(existing.firstIndex, index)
  }
  return [...groups.values()].sort(
    (left, right) => right.maxActivity - left.maxActivity || left.firstIndex - right.firstIndex
  )
}

function sortRowsInGroup(
  rows: readonly BotLiveSessionRow[],
  indexOf: (row: BotLiveSessionRow) => number
): BotLiveSessionRow[] {
  return [...rows].sort(
    (left, right) =>
      sessionActivityAt(right) - sessionActivityAt(left) || indexOf(left) - indexOf(right)
  )
}

export function orderBotLiveSessionRows(
  sessions: readonly BotLiveSessionRow[],
  args: {
    preferences: LiveSessionPreferences
    recentKeys: readonly string[]
    currentWorkspaceId?: string | null
    currentProjectId?: string | null
    excludeSessionIds?: readonly string[]
  }
): BotLiveSessionRow[] {
  const excluded = new Set(args.excludeSessionIds ?? [])
  const recent = new Set(args.recentKeys)
  const currentWorkspaceId = args.currentWorkspaceId?.trim() || null
  const currentProjectId = resolveCurrentProjectId(
    sessions,
    currentWorkspaceId,
    args.currentProjectId
  )
  const seen = new Set<string>()
  const eligible = sessions.filter((session) => {
    if (excluded.has(session.sessionId) || seen.has(session.sessionId)) {
      return false
    }
    seen.add(session.sessionId)
    return true
  })
  const indexOf = new Map(eligible.map((session, index) => [session.sessionId, index]))
  const index = (row: BotLiveSessionRow): number => indexOf.get(row.sessionId) ?? 0
  const buckets = new Map<number, BotLiveSessionRow[]>()
  for (const session of eligible) {
    const bucket = priorityBucket(
      session,
      args.preferences,
      recent,
      currentWorkspaceId,
      currentProjectId
    )
    const rows = buckets.get(bucket)
    if (rows) {
      rows.push(session)
    } else {
      buckets.set(bucket, [session])
    }
  }
  const ordered: BotLiveSessionRow[] = []
  for (const bucket of [0, 1, 2, 3, 4]) {
    const rows = buckets.get(bucket)
    if (!rows || rows.length === 0) {
      continue
    }
    const projects = groupBy(
      rows,
      (row) =>
        row.projectId?.trim() || row.projectName?.trim() || row.workspaceId || row.workspaceName,
      index
    )
    for (const project of projects) {
      const workspaces = groupBy(project.rows, (row) => row.workspaceId || row.workspaceName, index)
      for (const workspace of workspaces) {
        ordered.push(...sortRowsInGroup(workspace.rows, index))
      }
    }
  }
  return ordered
}
