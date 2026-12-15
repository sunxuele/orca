import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { callBotRpc } from '@/lib/bot-hosts'
import { useTranslate } from '@/i18n/use-translate'
import {
  parseRoutableExecutionHostId,
  type ExecutionHostId
} from '../../../../shared/execution-host/execution-host'
import type { BotLiveSessionRow } from '../../../../shared/bots/bot-live-session'
import {
  BOT_LIVE_SESSION_MENTION_PREFIX,
  botLiveSessionMentionToken
} from '../../../../shared/bots/bot-live-session-mention'
import type { NativeChatRoomMention } from '../native-chat/composer/native-chat-composer-types'
import { BotLiveSessionStatusIcon, botLiveSessionStatusKind } from './BotLiveSessionStatusIcon'

type Loaded = { hostId: ExecutionHostId; sessions: readonly BotLiveSessionRow[] }

const NO_SESSIONS: readonly BotLiveSessionRow[] = []

/** `@` on the current host: live sessions are read only when the menu opens, never on draft edits,
 *  and picking one adds its reference without reading any session content. */
export function useBotLiveSessionMentions(hostId: ExecutionHostId | null): {
  mentions: NativeChatRoomMention[]
  opened: () => void
  token: (value: string) => string | undefined
} {
  const t = useTranslate()
  const parsed = hostId === null ? null : parseRoutableExecutionHostId(hostId)
  const readableHostId = parsed?.kind === 'local' || parsed?.kind === 'runtime' ? parsed.id : null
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
      sessions.map((session) => {
        const key = `${BOT_LIVE_SESSION_MENTION_PREFIX}${session.sessionId}`
        const kind = botLiveSessionStatusKind(session.status)
        const statusLabel =
          kind === 'working'
            ? t('components.liveSessionMention.statusWorking', 'Working')
            : kind === 'waiting'
              ? t('components.liveSessionMention.statusWaiting', 'Waiting')
              : kind === 'blocked'
                ? t('components.liveSessionMention.statusBlocked', 'Blocked')
                : kind === 'done'
                  ? t('components.liveSessionMention.statusDone', 'Done')
                  : kind === 'idle'
                    ? t('components.liveSessionMention.statusIdle', 'Idle')
                    : session.status.trim() || t('components.liveSessionMention.statusIdle', 'Idle')
        const title =
          session.title.trim() || t('components.liveSessionMention.untitled', 'Untitled session')
        const workspace = session.workspaceName.trim() || session.workspaceId
        const project = session.projectName?.trim()
        const place = project && project !== workspace ? `${workspace} · ${project}` : workspace
        return {
          name: title,
          key,
          recentKey: key,
          icon: <BotLiveSessionStatusIcon status={session.status} />,
          note: `${place} · ${statusLabel}`,
          detail: [workspace, project, session.status.trim(), statusLabel].filter(Boolean).join(' ')
        }
      }),
    [sessions, t]
  )

  const token = useCallback(
    (value: string) => {
      if (!value.startsWith(BOT_LIVE_SESSION_MENTION_PREFIX)) {
        return undefined
      }
      const session = sessions.find(
        (entry) => `${BOT_LIVE_SESSION_MENTION_PREFIX}${entry.sessionId}` === value
      )
      return session ? botLiveSessionMentionToken(session) : undefined
    },
    [sessions]
  )

  return { mentions, opened, token }
}
