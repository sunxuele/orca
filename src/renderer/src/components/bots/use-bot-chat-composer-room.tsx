import { useCallback, useContext, useMemo, useSyncExternalStore, type ReactNode } from 'react'
import { Users } from 'lucide-react'
import { botRefKey, isSameBot } from '@/lib/bot-hosts'
import { useBotGroups } from '@/lib/bot-group-list'
import { readLiveBotHostIds, subscribeToBotChanges } from '@/lib/bot-catalog-snapshot'
import { getRuntimeTargetHostId } from '@/runtime/rpc/targets/runtime-client-target'
import {
  LOCAL_EXECUTION_HOST_ID,
  type ExecutionHostId
} from '../../../../shared/execution-host/execution-host'
import type { Bot } from '../../../../shared/bot-types'
import { useTranslate } from '@/i18n/use-translate'
import { useBots, useBotsEnabled } from '@/lib/bot-catalog'
import { botClientMentionToken, botMentionToken } from '../../../../shared/bots/bot-mention-context'
import { botGroupChatMentionToken } from '../../../../shared/bots/bot-group-chat-mention'
import {
  botGroupDraftAudience,
  formatBotGroupAudience
} from '../../../../shared/bots/bot-group-mentions'
import { useBotLiveSessionMentions } from './use-bot-live-session-mentions'
import type {
  NativeChatBotGroupMention,
  NativeChatRoomMention
} from '../native-chat/composer/native-chat-composer-types'
import { usePairedServerClientHosts } from './use-paired-server-client-mentions'
import {
  NativeChatBotChatTitleContext,
  NativeChatMentionEveryoneContext,
  NativeChatMentionNamesContext
} from '../native-chat/native-chat-markdown-mentions'
import { useBotChatMentionTitle } from './BotChatMentionTitle'
import { useNativeChatTabOwnerWorktreeId } from '../native-chat/pane/ownership/use-native-chat-tab-owner'
import {
  NativeChatBotChatPickerContext,
  NativeChatBotChatRoomContext,
  NativeChatBotMentionTargetContext,
  type NativeChatBotChatRoom
} from '../native-chat/native-chat-room-context'
import { useBotChatPicker } from './use-bot-chat-picker'
import { NativeChatVisualOwnerContext } from '../native-chat/media/visuals/native-chat-visual-owner'
import { useBotForWorkspace } from './bot-workspace'
import { BotAvatar, CarriedBotAvatar } from './BotAvatar'
import { refreshBotPurposes, useKnownBotPurposes } from './use-bot-purposes'
import { useBotMentionTargets } from './use-bot-mention-targets'
import { BotMentionHostBadge } from './BotMentionHostBadge'
import { useBotHostLabels } from './use-bot-host-label'
import { useAppStore } from '@/store'
import { selectExecutionHostDisplayLabel } from '@/runtime/hosts/display/execution-host-display-label'
import { botMentionServer } from './bot-mention-server'

/** `@` lists the owner's bots above files, each with what it is for, sent as `[Bot: <name>](bot:<id>)`
 *  so the host tells the agent how to ask them; in a bot's own chat that bot comes first, for its other
 *  chats, where chats can be picked. A chat on this computer lists its paired servers' bots too, after
 *  its own, with the server's pill, named `(bot:<id>@<server>)`, which this computer reaches with
 *  `--on`; a server that is down dims its bots in place. A chat on a server lists that server's, then
 *  those of each host here paired to it (this computer, WSL, other servers), named for that host.
 *  Paused bots show but can't be picked. */
export function useBotChatComposerRoom(
  workspaceId: string | undefined,
  hostId: ExecutionHostId | null,
  /** Where the chat's host reads chat picks, its bot's own chats list under it. */
  selfChats = false,
  /** The chat's own real session id, excluded from live-session mentions by id. */
  sessionId: string | null = null
): NativeChatBotChatRoom | undefined {
  const t = useTranslate()
  const self = useBotForWorkspace(workspaceId ?? null, hostId ?? undefined)
  const botsEnabled = useBotsEnabled()
  const bots = useBots(botsEnabled && workspaceId !== undefined && hostId !== null)
  const {
    mentions: liveMentions,
    opened: openLiveSessions,
    token: liveToken
  } = useBotLiveSessionMentions(botsEnabled ? hostId : null, {
    workspaceId: workspaceId ?? null,
    excludeSessionId: sessionId
  })
  const groups = useBotGroups(botsEnabled && hostId !== null)
  // On a paired server: the bots of every host here its agents can message list after its own.
  const clientHosts = usePairedServerClientHosts(hostId)
  const listed = useMemo(() => {
    const here = bots.filter((bot) => bot.hostId === hostId)
    const own = self ? here.find((bot) => isSameBot(bot, self)) : undefined
    const others = here.filter((bot) => bot !== own)
    const first = [...(own && selfChats ? [own] : []), ...others]
    if (hostId === LOCAL_EXECUTION_HOST_ID) {
      return [...first, ...bots.filter(isOnPairedServer)]
    }
    return clientHosts.size > 0
      ? [...first, ...bots.filter((bot) => clientHosts.has(bot.hostId))]
      : first
  }, [bots, self, hostId, selfChats, clientHosts])
  const live = useSyncExternalStore(subscribeToBotChanges, readLiveBotHostIds, readLiveBotHostIds)
  const hostLabels = useBotHostLabels(
    listed.flatMap((bot) => (bot.hostId === hostId ? [] : [bot.hostId]))
  )
  const hostGroups = useMemo(
    () => (hostId === null ? [] : groups.filter((group) => group.hostId === hostId)),
    [groups, hostId]
  )
  const groupMentions = useMemo<NativeChatRoomMention[]>(
    () =>
      hostGroups.map((group) => {
        const hostBots = bots.filter((bot) => bot.hostId === group.hostId)
        const members = [
          ...group.members.flatMap((member) => {
            const bot = hostBots.find((entry) => entry.id === member.botId)
            return bot
              ? [
                  {
                    key: `local:${bot.id}`,
                    name: bot.name,
                    icon: <BotAvatar bot={bot} className="size-4 shrink-0" />
                  }
                ]
              : []
          }),
          ...(group.remoteMembers ?? []).map((member) => ({
            key: `remote:${member.environmentId}:${member.botId}`,
            name: member.name,
            icon: (
              <CarriedBotAvatar
                name={member.name}
                avatar={member.avatar}
                className="size-4 shrink-0"
              />
            )
          }))
        ]
        const defaultLabel = formatBotGroupAudience(
          botGroupDraftAudience('', group, hostBots),
          group,
          hostBots,
          (key, fallback, values) => t(key, fallback, values)
        )
        const memberNames = members.map((member) => member.name).join(', ')
        const groupInfo: NativeChatBotGroupMention = {
          id: group.id,
          name: group.name,
          revision: group.revision,
          icon: <Users className="size-4 shrink-0 text-muted-foreground" />,
          members,
          defaultLabel
        }
        return {
          name: group.name,
          key: `bot-group:${group.id}`,
          recentKey: `bot-group:${group.id}`,
          icon: <Users className="size-5 shrink-0 text-muted-foreground" />,
          detail: [defaultLabel, memberNames].filter(Boolean).join(' '),
          note: defaultLabel,
          group: groupInfo
        }
      }),
    [hostGroups, bots, t]
  )
  const opened = useCallback(() => {
    refreshBotPurposes()
    openLiveSessions()
  }, [openLiveSessions])
  // Badges are relative to the chat's computer, so this window's own agents take its name too.
  const localLabel = useAppStore((state) =>
    selectExecutionHostDisplayLabel(state, LOCAL_EXECUTION_HOST_ID, { t })
  )
  // What each is for is read once for every chat, and only when someone opens `@`.
  const purposes = useKnownBotPurposes()
  return useMemo(() => {
    if (!botsEnabled || hostId === null) {
      return undefined
    }
    return {
      withFiles: true,
      opened,
      mentions: [
        ...listed.map((bot) => {
          const own = self !== null && isSameBot(bot, self)
          const detail = own ? undefined : purposes.get(botRefKey(bot))
          const elsewhere = bot.hostId !== hostId
          return {
            name: bot.name,
            // Keyed by bot and computer, so same-named bots on two computers both list.
            key: botRefKey(bot),
            id: bot.id,
            recentKey: botRefKey(bot),
            icon: <BotAvatar bot={bot} className="size-5 shrink-0" />,
            ...(detail ? { detail } : {}),
            ...(elsewhere
              ? {
                  host: (
                    <BotMentionHostBadge
                      label={
                        bot.hostId === LOCAL_EXECUTION_HOST_ID
                          ? localLabel
                          : hostLabels.get(bot.hostId)
                      }
                      inline
                      offline={!live.includes(bot.hostId)}
                    />
                  )
                }
              : {}),
            ...(elsewhere && !live.includes(bot.hostId) ? { dimmed: true as const } : {}),
            ...(own ? { note: t('bots.chat.mentionOwnChats', 'Your other chats') } : {}),
            ...(bot.paused ? { unavailable: t('bots.chat.mentionPaused', 'Paused') } : {})
          }
        }),
        ...groupMentions,
        ...liveMentions
      ],
      // Every chat, a bot's own too, names a picked bot by id, so one rule covers them all.
      token: (value: string) => {
        if (value.startsWith('bot-group:')) {
          const group = hostGroups.find((entry) => `bot-group:${entry.id}` === value)
          if (group) {
            return botGroupChatMentionToken(group)
          }
        }
        const live = liveToken(value)
        if (live !== undefined) {
          return live
        }
        const bot = listed.find((entry) => botRefKey(entry) === value)
        if (!bot) {
          return undefined
        }
        if (bot.hostId === hostId) {
          return botMentionToken(bot)
        }
        // Names the agent so the server's agent can address it; delivery follows the server's switch.
        const clientInstallation = clientHosts.get(bot.hostId)
        if (clientInstallation) {
          return botClientMentionToken(bot, clientInstallation)
        }
        return botMentionToken(bot, undefined, botMentionServer(bot.hostId) ?? undefined)
      },
      placeholder: t('bots.chat.mentionPlaceholder', 'Ask anything, @ or /')
    }
  }, [
    botsEnabled,
    listed,
    groupMentions,
    liveMentions,
    hostGroups,
    opened,
    liveToken,
    purposes,
    self,
    hostId,
    live,
    hostLabels,
    localLabel,
    t,
    clientHosts
  ])
}

const isOnPairedServer = (bot: Bot): boolean => botMentionServer(bot.hostId) !== null

/** `@` lists the owner's bots, which render as chips, as in a group room. */
export function BotChatRoom({
  tabId,
  sessionId,
  children
}: {
  tabId: string
  /** The chat's session, as which its bots' chats are read (the chat itself is never listed). */
  sessionId?: string
  children: ReactNode
}): React.JSX.Element {
  const workspaceId = useNativeChatTabOwnerWorktreeId(tabId)
  // The visual owner names the host the chat's agent runs on; only that host's bots can be asked.
  const target = useContext(NativeChatVisualOwnerContext)?.target
  const hostId = target ? getRuntimeTargetHostId(target) : null
  return (
    <BotWorkspaceChatRoom
      workspaceId={workspaceId ?? undefined}
      hostId={hostId}
      sessionId={sessionId ?? null}
    >
      {children}
    </BotWorkspaceChatRoom>
  )
}

/** A bot's chat's `@` room for what writes to that chat from outside it, such as an item's comment
 *  box: the bot's workspace and host stand in for the chat tab's. */
export function BotWorkspaceChatRoom({
  workspaceId,
  hostId,
  sessionId,
  children
}: {
  workspaceId: string | undefined
  hostId: ExecutionHostId | null
  /** The chat's session, as which its bots' chats are read; null reads them as the owner. */
  sessionId: string | null
  children: ReactNode
}): React.JSX.Element {
  const self = useBotForWorkspace(workspaceId ?? null, hostId ?? undefined)
  const bots = useBots(useBotsEnabled() && hostId !== null)
  const hostBots = useMemo(() => bots.filter((bot) => bot.hostId === hostId), [bots, hostId])
  const ownBot = (self && hostBots.find((bot) => isSameBot(bot, self))) || null
  const picker = useBotChatPicker(hostId, hostBots, ownBot, sessionId)
  const room = useBotChatComposerRoom(
    workspaceId ?? undefined,
    hostId,
    picker.selfId !== null,
    sessionId
  )
  // Bots a draft names show as they are now, room or not: deleted, paused or renamed.
  const mentionTargets = useBotMentionTargets(hostId)
  const chatTitle = useBotChatMentionTitle(hostId)
  // Keyed by the names so transcript markdown keeps its extension across polls.
  const key = room?.mentions.map((mention) => mention.name).join('\n') ?? ''
  const names = useMemo(() => (key ? key.split('\n') : null), [key])
  // No group here, so `@everyone` is plain text.
  return (
    <NativeChatMentionEveryoneContext.Provider value={false}>
      <NativeChatMentionNamesContext.Provider value={names}>
        <NativeChatBotChatRoomContext.Provider value={room}>
          <NativeChatBotMentionTargetContext.Provider value={mentionTargets}>
            <NativeChatBotChatPickerContext.Provider value={picker}>
              <NativeChatBotChatTitleContext.Provider value={chatTitle}>
                {children}
              </NativeChatBotChatTitleContext.Provider>
            </NativeChatBotChatPickerContext.Provider>
          </NativeChatBotMentionTargetContext.Provider>
        </NativeChatBotChatRoomContext.Provider>
      </NativeChatMentionNamesContext.Provider>
    </NativeChatMentionEveryoneContext.Provider>
  )
}
