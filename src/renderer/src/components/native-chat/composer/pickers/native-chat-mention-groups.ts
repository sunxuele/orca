import { BOT_LIVE_SESSION_MENTION_PREFIX } from '../../../../../../shared/bots/bot-live-session-mention'
import {
  nativeChatMentionValue,
  type NativeChatBotGroupMention,
  type NativeChatComposerRoom,
  type NativeChatRoomMention
} from '../native-chat-composer-types'

export type NativeChatMentionCategory = 'bot' | 'group' | 'live'

/** The bot group metadata behind one `@` menu value, when the row opens group recipients. */
export function nativeChatGroupMentionOf(
  room: NativeChatComposerRoom | undefined,
  value: string
): NativeChatBotGroupMention | undefined {
  return room?.mentions.find((mention) => nativeChatMentionValue(mention) === value)?.group
}

/** Live session rows keep their own prefix; group-internal `bot-group:` member keys stay bots. */
export function isNativeChatLiveSessionMention(value: string): boolean {
  return value.startsWith(BOT_LIVE_SESSION_MENTION_PREFIX)
}

export function nativeChatMentionCategory(
  room: NativeChatComposerRoom | undefined,
  value: string
): NativeChatMentionCategory {
  if (nativeChatGroupMentionOf(room, value)) {
    return 'group'
  }
  return isNativeChatLiveSessionMention(value) ? 'live' : 'bot'
}

/** 含空格的 `@` 查询继续匹配存活对话的别名、标题、工作区、项目或智能体。 */
export function nativeChatLiveSessionDetailMatches(
  mentions: readonly NativeChatRoomMention[] | undefined,
  query: string
): boolean {
  const trimmed = query.trim().toLowerCase()
  if (!trimmed || !mentions) {
    return false
  }
  const live = mentions.filter((mention) => mention.liveSession && !mention.unavailable)
  if (live.length === 0) {
    return false
  }
  if (
    /\s$/.test(query) &&
    live.some((mention) => {
      const title = mention.liveSession?.originalTitle.trim().toLowerCase()
      return mention.name.trim().toLowerCase() === trimmed || title === trimmed
    })
  ) {
    return false
  }
  const words = trimmed.split(/\s+/).filter(Boolean)
  return live.some((mention) => {
    const haystack = (mention.liveSession?.searchText ?? '').toLowerCase()
    return words.every((word) => haystack.includes(word))
  })
}

/** Count recent leading rows that are bots, leaving live sessions in their own section. */
export function nativeChatRecentBotCount(
  room: NativeChatComposerRoom | undefined,
  matches: readonly { value: string; unavailable: boolean }[],
  recentCount: number
): number {
  if (!room || recentCount <= 0) {
    return 0
  }
  return matches
    .slice(0, recentCount)
    .filter((match) => !match.unavailable && nativeChatMentionCategory(room, match.value) === 'bot')
    .length
}

/** The mention value arrow keys act on while the `@` list is open; null when nothing can be picked. */
export function highlightedNativeChatMentionValue(
  files: readonly string[],
  query: string | null,
  activeSuggestion: number
): string | null {
  return query !== null && files.length > 0
    ? (files[Math.min(activeSuggestion, files.length - 1)] ?? '')
    : null
}

/** Keep each `@` section contiguous in the order the menu renders it. */
export function orderNativeChatMentionValues(
  values: readonly string[],
  room: NativeChatComposerRoom | undefined
): string[] {
  if (!room) {
    return [...values]
  }
  const bots: string[] = []
  const groups: string[] = []
  const sessions: string[] = []
  for (const value of values) {
    const category = nativeChatMentionCategory(room, value)
    if (category === 'group') {
      groups.push(value)
    } else if (category === 'live') {
      sessions.push(value)
    } else {
      bots.push(value)
    }
  }
  if (sessions.length > 1) {
    const order = new Map(
      room.mentions.flatMap((mention) =>
        mention.liveSession
          ? [[nativeChatMentionValue(mention), mention.liveSession.order] as const]
          : []
      )
    )
    sessions.sort(
      (left, right) =>
        (order.get(left) ?? Number.MAX_SAFE_INTEGER) - (order.get(right) ?? Number.MAX_SAFE_INTEGER)
    )
  }
  return [...bots, ...groups, ...sessions]
}
