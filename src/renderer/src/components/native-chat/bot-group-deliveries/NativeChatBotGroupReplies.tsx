import { useCallback, useEffect, useMemo, useSyncExternalStore } from 'react'
import { Users } from 'lucide-react'
import type { RuntimeClientTarget } from '../../../../../shared/remote-runtime/host-catalog/runtime-client-target'
import { getRuntimeTargetHostId } from '@/runtime/rpc/targets/runtime-client-target'
import type { BotGroupRemoteAsk, BotGroupTurn } from '../../../../../shared/bots/bot-group'
import { botCodedText } from '../../../../../shared/bots/bot-failure-copy'
import { botGroupSavedTurnNoReplyKind } from '../../../../../shared/bots/bot-group'
import { botGroupRoomConcerned } from '../../../../../shared/bots/bot-change-scope'
import { useTranslate } from '@/i18n/use-translate'
import { onBotsChanged } from '@/lib/bots-changed-window-event'
import { BotAvatar, CarriedBotAvatar } from '../../bots/BotAvatar'
import {
  nativeChatBotGroupRooms,
  nativeChatBotGroupSourceKey,
  readNativeChatBotGroupPosts,
  readNativeChatBotGroupPostsNow,
  subscribeNativeChatBotGroupPosts,
  type NativeChatBotGroupPost
} from './native-chat-bot-group-bridge'
import { LiveSessionReferenceText } from '../live-session-reference-text'
import type { ExecutionHostId } from '../../../../../shared/execution-host/execution-host'

function useNativeChatBotGroupReplies({
  target,
  sessionId,
  isVisible
}: {
  target: RuntimeClientTarget
  sessionId: string
  isVisible: boolean
}): readonly NativeChatBotGroupPost[] {
  const sourceKey = nativeChatBotGroupSourceKey(target, sessionId)
  const read = useCallback(() => readNativeChatBotGroupPosts(sourceKey), [sourceKey])
  const posts = useSyncExternalStore(subscribeNativeChatBotGroupPosts, read, read)
  const roomsKey = useMemo(
    () =>
      [
        ...new Set(
          posts.map((post) => JSON.stringify([post.hostId, post.groupId, post.threadId ?? null]))
        )
      ].join('|'),
    [posts]
  )
  useEffect(() => {
    if (!isVisible) {
      return
    }
    const rooms = nativeChatBotGroupRooms(sourceKey)
    if (rooms.length === 0) {
      return
    }
    const readNow = (): void => {
      void readNativeChatBotGroupPostsNow(sourceKey)
    }
    readNow()
    const hosts = [...new Set(rooms.map((room) => room.hostId))]
    const stops = hosts.map((hostId) =>
      onBotsChanged(
        (_host, scope) => {
          if (
            rooms.some(
              (room) => room.hostId === hostId && botGroupRoomConcerned(scope, room.groupId)
            )
          ) {
            readNow()
          }
        },
        hostId,
        { kinds: ['groups'] }
      )
    )
    return () => {
      for (const stop of stops) {
        stop()
      }
    }
  }, [isVisible, roomsKey, sourceKey])
  return posts
}

function TurnReply({
  turn,
  hostId
}: {
  turn: BotGroupTurn
  hostId: ExecutionHostId
}): React.JSX.Element {
  const t = useTranslate()
  if (turn.error !== undefined) {
    return (
      <p role="alert" className="text-sm text-chat-warning [overflow-wrap:anywhere]">
        {botCodedText(turn.error, turn.failure, t)}
      </p>
    )
  }
  if (turn.revoked) {
    return (
      <p className="text-muted-foreground">{t('bots.groups.memberRemoved', 'Member removed')}</p>
    )
  }
  if (turn.reply !== undefined) {
    if (turn.reply?.trim()) {
      return (
        <p className="whitespace-pre-wrap text-sm text-foreground [overflow-wrap:anywhere]">
          <LiveSessionReferenceText text={turn.reply} hostId={hostId} />
        </p>
      )
    }
    return (
      <p className="text-muted-foreground">
        {botGroupSavedTurnNoReplyKind(turn) === 'stopped'
          ? t('components.native-chat.subagents.stoppedBeforeReply', 'Stopped before replying')
          : t('components.native-chat.subagents.noReply', 'Ended without a reply')}
      </p>
    )
  }
  return <p className="text-muted-foreground">{t('bots.groups.starting', 'Starting…')}</p>
}

function RemoteAskReply({
  ask,
  hostId
}: {
  ask: BotGroupRemoteAsk
  hostId: ExecutionHostId
}): React.JSX.Element {
  const t = useTranslate()
  if (ask.reply?.kind === 'answer') {
    return (
      <p className="whitespace-pre-wrap text-sm text-foreground [overflow-wrap:anywhere]">
        <LiveSessionReferenceText text={ask.reply.text} hostId={hostId} />
      </p>
    )
  }
  return (
    <p className="text-muted-foreground">
      {ask.reply?.kind === 'notice'
        ? t('components.native-chat.subagents.noReply', 'Ended without a reply')
        : ask.state === 'failed'
          ? (ask.error ?? t('bots.groups.notStarted', 'Not started'))
          : ask.state === 'unknown'
            ? t('bots.groups.deliveryUnconfirmed', 'Delivery unconfirmed')
            : t('bots.groups.starting', 'Starting…')}
    </p>
  )
}

export function NativeChatBotGroupReplies({
  target,
  sessionId,
  isVisible
}: {
  target: RuntimeClientTarget
  sessionId: string
  isVisible: boolean
}): React.JSX.Element | null {
  const t = useTranslate()
  const hostId = getRuntimeTargetHostId(target)
  const posts = useNativeChatBotGroupReplies({ target, sessionId, isVisible })
  if (posts.length === 0) {
    return null
  }
  return (
    <div
      className="@container shrink-0 bg-chat-pane px-3 pt-2 sm:px-4"
      data-native-chat-bot-group-replies=""
    >
      <div className="mx-auto w-full max-w-(--chat-content-max-width) rounded-lg border border-border bg-muted/50 text-xs text-muted-foreground shadow-xs">
        <div className="scrollbar-sleek max-h-64 divide-y divide-border/60 overflow-y-auto">
          {posts.map((post) => (
            <article
              key={post.messageId}
              data-native-chat-bot-group-post={post.messageId}
              className="px-2.5 py-2"
            >
              <header className="flex min-w-0 items-center gap-1.5">
                <Users aria-hidden className="size-3.5 shrink-0" />
                <span className="min-w-0 truncate font-medium text-foreground">
                  {post.groupName}
                </span>
                <span className="shrink-0">· {t('bots.groups.repliesPrefix', 'Replies:')}</span>
              </header>
              {post.text ? (
                <p className="mt-1 line-clamp-2 whitespace-pre-wrap text-sm text-foreground [overflow-wrap:anywhere]">
                  <LiveSessionReferenceText text={post.text} hostId={hostId} />
                </p>
              ) : null}
              <ul className="mt-1.5 space-y-1.5">
                {post.turns.map((turn) => (
                  <li
                    key={turn.operationId}
                    data-bot-group-turn={turn.operationId}
                    className="min-w-0"
                  >
                    <div className="flex min-w-0 items-center gap-1.5">
                      <BotAvatar
                        bot={{
                          hostId: post.hostId,
                          id: turn.botId,
                          name: turn.botName,
                          avatar: turn.avatar,
                          avatarColor: turn.avatarColor,
                          avatarOutfit: turn.avatarOutfit
                        }}
                        className="size-4 rounded text-3xs"
                      />
                      <span className="min-w-0 truncate font-medium text-foreground">
                        {turn.botName}
                      </span>
                    </div>
                    <div className="mt-0.5 pl-5.5">
                      <TurnReply turn={turn} hostId={hostId} />
                    </div>
                  </li>
                ))}
                {post.remoteAsks?.map((ask) => (
                  <li
                    key={`remote:${ask.environmentId}:${ask.botId}:${ask.requestId}`}
                    data-bot-group-remote-ask={ask.requestId}
                    className="min-w-0"
                  >
                    <div className="flex min-w-0 items-center gap-1.5">
                      <CarriedBotAvatar
                        name={ask.name}
                        avatar={ask.avatar}
                        className="size-4 rounded text-3xs"
                      />
                      <span className="min-w-0 truncate font-medium text-foreground">
                        {ask.name}
                      </span>
                    </div>
                    <div className="mt-0.5 pl-5.5">
                      <RemoteAskReply ask={ask} hostId={hostId} />
                    </div>
                  </li>
                ))}
              </ul>
            </article>
          ))}
        </div>
      </div>
    </div>
  )
}
