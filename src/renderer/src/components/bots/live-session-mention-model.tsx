import { formatAgentTypeLabel } from '../../../../shared/agent-status/presentation/agent-type-label'
import type {
  BotLiveSessionRole,
  BotLiveSessionRow
} from '../../../../shared/bots/bot-live-session'
import { botLiveSessionMentionToken } from '../../../../shared/bots/bot-live-session-mention'
import type { ExecutionHostId } from '../../../../shared/execution-host/execution-host'
import {
  liveSessionReferenceLabel,
  type LiveSessionPreferences
} from '@/lib/agent-session/live-session-preferences'
import { formatUiShortTimeAgo } from '@/i18n/short-time-ago'
import type {
  NativeChatLiveSessionMention,
  NativeChatRoomMention
} from '../native-chat/composer/native-chat-composer-types'
import { BotLiveSessionStatusIcon } from './BotLiveSessionStatusIcon'
import {
  botLiveSessionMentionKey,
  liveSessionGroupFor,
  orderBotLiveSessionRows,
  resolveCurrentProjectId
} from './live-session-mention-order'

export { botLiveSessionMentionKey, orderBotLiveSessionRows }

export type LiveSessionLabelTranslate = (
  key: string,
  fallback: string,
  values?: Readonly<Record<string, unknown>>
) => string

export const LIVE_SESSION_SHORT_ID_LENGTH = 8

function shortSessionId(sessionId: string): string {
  return sessionId.trim().slice(0, LIVE_SESSION_SHORT_ID_LENGTH)
}

function statusLabelOf(session: BotLiveSessionRow, t: LiveSessionLabelTranslate): string {
  const status = session.status.trim().toLowerCase()
  switch (status) {
    case 'working':
    case 'running':
    case 'active':
    case 'streaming':
      return t('components.liveSessionMention.statusWorking', 'Working')
    case 'waiting':
    case 'pending':
      return t('components.liveSessionMention.statusWaiting', 'Waiting')
    case 'blocked':
    case 'permission':
    case 'needs_you':
    case 'needs-you':
      return t('components.liveSessionMention.statusBlocked', 'Blocked')
    case 'done':
    case 'completed':
    case 'complete':
      return t('components.liveSessionMention.statusDone', 'Done')
    case 'idle':
    case 'ready':
    case 'sleeping':
    case 'stopped':
      return t('components.liveSessionMention.statusIdle', 'Idle')
    default:
      return session.status.trim() || t('components.liveSessionMention.statusIdle', 'Idle')
  }
}

export function roleLabelOf(
  role: BotLiveSessionRole | undefined,
  t: LiveSessionLabelTranslate
): string | undefined {
  switch (role) {
    case 'coordinator':
      return t('components.liveSessionMention.roleCoordinator', 'Coordinator')
    case 'worker':
      return t('components.liveSessionMention.roleWorker', 'Worker')
    case 'bot':
      return t('components.liveSessionMention.roleBot', 'Bot')
    case 'chat':
      return t('components.liveSessionMention.roleChat', 'Chat')
    case undefined:
      return undefined
  }
}

export function providerLabelOf(provider: string | undefined): string | undefined {
  const value = provider?.trim()
  return value ? formatAgentTypeLabel(value) : undefined
}

// 同名会话以短 ID 区分。
function duplicateKeys(
  sessions: readonly BotLiveSessionRow[],
  preferences: LiveSessionPreferences
): Set<string> {
  const counts = new Map<string, number>()
  const keys = new Map<string, string>()
  for (const session of sessions) {
    const title = preferences[session.sessionId]?.alias?.trim() || session.title.trim()
    if (!title) {
      continue
    }
    const key = `${session.workspaceName.trim().toLowerCase()}\u0000${title.toLowerCase()}`
    keys.set(session.sessionId, key)
    counts.set(key, (counts.get(key) ?? 0) + 1)
  }
  return new Set([...keys.values()].filter((key) => (counts.get(key) ?? 0) > 1))
}

// 列表只组合目录元数据，不读取会话正文。
export function buildBotLiveSessionMentions({
  hostId,
  sessions,
  preferences,
  recentKeys,
  currentWorkspaceId,
  currentProjectId,
  excludeSessionId,
  excludeSessionIds,
  translate,
  intlLocale,
  now = Date.now()
}: {
  hostId: ExecutionHostId
  sessions: readonly BotLiveSessionRow[]
  preferences: LiveSessionPreferences
  recentKeys: readonly string[]
  currentWorkspaceId?: string | null
  currentProjectId?: string | null
  excludeSessionId?: string | null
  excludeSessionIds?: readonly string[]
  translate: LiveSessionLabelTranslate
  intlLocale: string
  now?: number
}): NativeChatRoomMention[] {
  const duplicates = duplicateKeys(sessions, preferences)
  const excluded = [...(excludeSessionIds ?? []), ...(excludeSessionId ? [excludeSessionId] : [])]
  const normalizedWorkspaceId = currentWorkspaceId?.trim() || null
  const normalizedProjectId = resolveCurrentProjectId(
    sessions,
    normalizedWorkspaceId,
    currentProjectId
  )
  const recent = new Set(recentKeys)
  return orderBotLiveSessionRows(sessions, {
    preferences,
    recentKeys,
    currentWorkspaceId: normalizedWorkspaceId,
    currentProjectId: normalizedProjectId,
    excludeSessionIds: excluded
  }).map((session, order) => {
    const alias = preferences[session.sessionId]?.alias?.trim() || undefined
    const originalTitle = session.title.trim()
    const untitled = translate('components.liveSessionMention.untitled', 'Untitled session')
    const displayTitle = alias || originalTitle || untitled
    const shortId = shortSessionId(session.sessionId)
    const duplicate = duplicates.has(
      `${session.workspaceName.trim().toLowerCase()}\u0000${(alias || originalTitle).toLowerCase()}`
    )
    const referenceLabel = liveSessionReferenceLabel(
      session.workspaceName,
      alias || originalTitle,
      session.sessionId,
      duplicate
    )
    const workspaceName = session.workspaceName.trim() || session.workspaceId
    const projectName = session.projectName?.trim() || undefined
    const providerLabel = providerLabelOf(session.provider)
    const roleLabel = roleLabelOf(session.role, translate)
    const teamName = session.teamName?.trim() || undefined
    const identityLabel = roleLabel
      ? teamName
        ? `${roleLabel} · ${teamName}`
        : roleLabel
      : teamName
    const relativeTime =
      typeof session.activityAt === 'number' && Number.isFinite(session.activityAt)
        ? formatUiShortTimeAgo(session.activityAt, intlLocale, now)
        : undefined
    const place =
      projectName && projectName !== workspaceName
        ? `${workspaceName} · ${projectName}`
        : workspaceName
    const showShortId = duplicate || (!alias && !originalTitle)
    const originalTitleIfAliased =
      alias && originalTitle && alias !== originalTitle ? originalTitle : undefined
    const statusLabel = statusLabelOf(session, translate)
    const group = liveSessionGroupFor(
      session,
      preferences,
      recent,
      normalizedWorkspaceId,
      normalizedProjectId
    )
    const groupShowsPlace =
      group.kind === 'current-workspace' ||
      group.kind === 'same-project' ||
      group.kind === 'other-project'
    const secondaryLine = (includePlace: boolean) =>
      [
        showShortId ? `#${shortId}` : undefined,
        includePlace ? place : undefined,
        providerLabel,
        identityLabel,
        originalTitleIfAliased,
        relativeTime
      ]
        .filter((part): part is string => Boolean(part))
        .join(' · ')
    const secondary = secondaryLine(true)
    const rowSecondary = groupShowsPlace ? secondaryLine(false) : secondary
    const searchText = [
      alias,
      originalTitle,
      workspaceName,
      projectName,
      session.provider,
      providerLabel,
      roleLabel,
      teamName,
      shortId,
      session.sessionId
    ]
      .filter((part): part is string => Boolean(part))
      .join(' ')
    const key = botLiveSessionMentionKey(session.sessionId)
    const liveSession: NativeChatLiveSessionMention = {
      hostId,
      sessionId: session.sessionId,
      originalTitle,
      ...(alias ? { alias } : {}),
      referenceLabel,
      searchText,
      workspaceName,
      ...(projectName ? { projectName } : {}),
      ...(session.provider ? { provider: session.provider } : {}),
      ...(providerLabel ? { providerLabel } : {}),
      ...(session.role ? { role: session.role } : {}),
      ...(roleLabel ? { roleLabel } : {}),
      ...(teamName ? { teamName } : {}),
      statusLabel,
      ...(typeof session.activityAt === 'number' && Number.isFinite(session.activityAt)
        ? { activityAt: session.activityAt }
        : {}),
      ...(relativeTime ? { relativeTime } : {}),
      pinned: preferences[session.sessionId]?.pinned === true,
      duplicate,
      shortId,
      order,
      group,
      secondary,
      rowSecondary
    }
    return {
      name: displayTitle,
      key,
      recentKey: key,
      icon: <BotLiveSessionStatusIcon status={session.status} />,
      note: secondary,
      detail: searchText,
      liveSession
    }
  })
}

export function liveSessionMentionToken(
  mention: NativeChatRoomMention | undefined
): string | undefined {
  const session = mention?.liveSession
  if (!session) {
    return undefined
  }
  return botLiveSessionMentionToken({
    sessionId: session.sessionId,
    title: session.referenceLabel
  })
}
