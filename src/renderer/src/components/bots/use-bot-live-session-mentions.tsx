import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { callBotRpc } from '@/lib/bot-hosts'
import { useIntlLocale, useTranslate } from '@/i18n/use-translate'
import { useLiveSessionPreferences } from '@/lib/agent-session/live-session-preferences'
import {
  parseRoutableExecutionHostId,
  type ExecutionHostId
} from '../../../../shared/execution-host/execution-host'
import type { BotLiveSessionRow } from '../../../../shared/bots/bot-live-session'
import { BOT_LIVE_SESSION_MENTION_PREFIX } from '../../../../shared/bots/bot-live-session-mention'
import { useNativeChatRecentMentions } from '../native-chat/native-chat-recent-mentions'
import type { NativeChatRoomMention } from '../native-chat/composer/native-chat-composer-types'
import { buildBotLiveSessionMentions, liveSessionMentionToken } from './live-session-mention-model'

type Loaded = { hostId: ExecutionHostId; sessions: readonly BotLiveSessionRow[] }

export type BotLiveSessionMentionOptions = {
  /** The chat's current workspace, for its own priority group. */
  workspaceId?: string | null
  /** The chat's current project when known before the session list arrives. */
  projectId?: string | null
  /** The chat's own real session id, excluded by id rather than by title. */
  excludeSessionId?: string | null
  /** Group rooms can exclude their member sessions by real session id. */
  excludeSessionIds?: readonly string[]
}

const NO_SESSIONS: readonly BotLiveSessionRow[] = []

/** `@` on the current host: live sessions are read only when the menu opens, never on draft edits,
 *  and picking one adds its reference without reading any session content. */
export function useBotLiveSessionMentions(
  hostId: ExecutionHostId | null,
  options?: BotLiveSessionMentionOptions
): {
  mentions: NativeChatRoomMention[]
  opened: () => void
  token: (value: string) => string | undefined
} {
  const t = useTranslate()
  const intlLocale = useIntlLocale()
  const parsed = hostId === null ? null : parseRoutableExecutionHostId(hostId)
  const readableHostId = parsed?.kind === 'local' || parsed?.kind === 'runtime' ? parsed.id : null
  const preferences = useLiveSessionPreferences(readableHostId)
  const recentKeys = useNativeChatRecentMentions()
  const workspaceId = options?.workspaceId?.trim() || null
  const projectId = options?.projectId?.trim() || null
  const excludeSessionId = options?.excludeSessionId?.trim() || null
  const excludeSessionIds = options?.excludeSessionIds

  const [loaded, setLoaded] = useState<Loaded | null>(null)
  const request = useRef(0)
  const host = useRef<ExecutionHostId | null>(readableHostId)

  useEffect(() => {
    host.current = readableHostId
    request.current += 1
  }, [readableHostId])

  const opened = useCallback(() => {
    if (readableHostId === null) {
      return
    }
    const asked = ++request.current
    void callBotRpc<{ sessions: BotLiveSessionRow[] }>(
      { hostId: readableHostId },
      'bots.liveSessions.list',
      null
    )
      .then(({ sessions }) => {
        if (request.current !== asked || host.current !== readableHostId) {
          return
        }
        setLoaded({ hostId: readableHostId, sessions })
      })
      .catch(() => {
        if (request.current !== asked || host.current !== readableHostId) {
          return
        }
        setLoaded(null)
      })
  }, [readableHostId])

  const sessions = loaded?.hostId === readableHostId ? loaded.sessions : NO_SESSIONS
  const mentions = useMemo<NativeChatRoomMention[]>(
    () =>
      readableHostId === null
        ? []
        : buildBotLiveSessionMentions({
            hostId: readableHostId,
            sessions,
            preferences,
            recentKeys,
            currentWorkspaceId: workspaceId,
            currentProjectId: projectId,
            excludeSessionId,
            excludeSessionIds,
            translate: (key, fallback, values) => t(key, fallback, values),
            intlLocale
          }),
    [
      excludeSessionId,
      intlLocale,
      preferences,
      projectId,
      readableHostId,
      recentKeys,
      sessions,
      t,
      workspaceId,
      excludeSessionIds
    ]
  )

  const token = useCallback(
    (value: string) => {
      if (!value.startsWith(BOT_LIVE_SESSION_MENTION_PREFIX)) {
        return undefined
      }
      return liveSessionMentionToken(mentions.find((mention) => mention.key === value))
    },
    [mentions]
  )

  return { mentions, opened, token }
}
