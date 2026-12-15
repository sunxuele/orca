// A normal chat's explicit bot-group reference posts straight to that group instead of its agent;
// the post stays tied to this conversation so the members' turns come back here.
import type { RuntimeClientTarget } from '../../../../../shared/remote-runtime/host-catalog/runtime-client-target'
import type { ExecutionHostId } from '../../../../../shared/execution-host/execution-host'
import type {
  BotGroup,
  BotGroupMessage,
  BotGroupRemoteAsk,
  BotGroupTurn
} from '../../../../../shared/bots/bot-group'
import {
  botGroupChatMentions,
  type BotGroupChatMention
} from '../../../../../shared/bots/bot-group-chat-mention'
import { botFailure, botFailureText } from '../../../../../shared/bots/bot-failure-copy'
import { createNonSecureContextUuid } from '../../../../../shared/identifiers/non-secure-context-uuid'
import type { BotGroupTranscript } from '../../../../../shared/bots/bot-group-transcript'
import { botErrorText } from '@/components/bots/bot-presentation'
import { translate } from '@/i18n/i18n'
import { readBotGroups } from '@/lib/bot-group-catalog-snapshot'
import { callBotRpc } from '@/lib/bot-hosts'
import { getRuntimeTargetHostId } from '@/runtime/rpc/targets/runtime-client-target'

export type NativeChatBotGroupPost = {
  sourceKey: string
  groupId: string
  groupName: string
  hostId: ExecutionHostId
  threadId?: string
  messageId: string
  sequence: number
  text: string
  createdAt: number
  turns: readonly BotGroupTurn[]
  remoteAsks?: readonly BotGroupRemoteAsk[]
}

export type NativeChatBotGroupDeliveryResult =
  | { accepted: true; message: BotGroupMessage }
  | { accepted: false; error: string }

export type NativeChatBotGroupDeliveryPlan =
  | { group: BotGroup; revision: number; text: string }
  | { error: string }

const EMPTY_POSTS: readonly NativeChatBotGroupPost[] = []
const postsBySource = new Map<string, readonly NativeChatBotGroupPost[]>()
const listeners = new Set<() => void>()

function changed(): void {
  for (const listener of listeners) {
    listener()
  }
}

/** The conversation identity group deliveries belong to: its own host and session, not the tab. */
export function nativeChatBotGroupSourceKey(
  target: RuntimeClientTarget,
  sessionId: string
): string {
  return `${getRuntimeTargetHostId(target)}\u0000${sessionId}`
}

function botGroupDeliveryFailure(
  code: 'groupChangedBeforeSend' | 'groupMentionUnavailable'
): string {
  return botFailureText(botFailure(code), translate)
}

type TextRange = { start: number; end: number }

const UNREADABLE_GROUP_TEXT = [
  /```[\s\S]*?(?:```|(?![\s\S]))/g,
  /~~~[\s\S]*?(?:~~~|(?![\s\S]))/g,
  /`[^`\n]*`/g,
  /^[ \t]*>.*$/gm,
  /\u201c[^\u201d]*\u201d|"[^"\n]*"/g
]

/** Spans that quote or illustrate text, never address its target: code, quotes, and quoted history. */
function unreadableGroupTextRanges(text: string): TextRange[] {
  const ranges: TextRange[] = []
  for (const pattern of UNREADABLE_GROUP_TEXT) {
    for (const match of text.matchAll(pattern)) {
      ranges.push({ start: match.index, end: match.index + match[0].length })
    }
  }
  return ranges
}

/** Group references a person typed as the message's own target, not examples or quoted prose. */
export function explicitBotGroupChatMentions(text: string): BotGroupChatMention[] {
  const ranges = unreadableGroupTextRanges(text)
  return botGroupChatMentions(text).filter(
    (mention) => !ranges.some((range) => range.start <= mention.start && mention.end <= range.end)
  )
}

export function hasExplicitBotGroupChatMention(text: string): boolean {
  return explicitBotGroupChatMentions(text).length > 0
}

/** Resolve the one explicitly picked group reference on this host; null when none is named. */
export function resolveNativeChatBotGroupDelivery(
  text: string,
  groups: readonly BotGroup[],
  hostId: ExecutionHostId
): NativeChatBotGroupDeliveryPlan | null {
  const mentions = explicitBotGroupChatMentions(text)
  if (mentions.length === 0) {
    return null
  }
  if (mentions.length > 1) {
    return { error: botGroupDeliveryFailure('groupMentionUnavailable') }
  }
  const [mention] = mentions
  if (!mention) {
    return null
  }
  const group = groups.find((entry) => entry.hostId === hostId && entry.id === mention.groupId)
  if (!group || group.revision !== mention.revision) {
    return { error: botGroupDeliveryFailure('groupChangedBeforeSend') }
  }
  const body = `${text.slice(0, mention.start)}${text.slice(mention.end)}`.trim()
  return { group, revision: mention.revision, text: body }
}

export function readNativeChatBotGroupPosts(sourceKey: string): readonly NativeChatBotGroupPost[] {
  return postsBySource.get(sourceKey) ?? EMPTY_POSTS
}

export function subscribeNativeChatBotGroupPosts(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export function recordNativeChatBotGroupPost(post: NativeChatBotGroupPost): void {
  const current = readNativeChatBotGroupPosts(post.sourceKey)
  const index = current.findIndex((entry) => entry.messageId === post.messageId)
  const next =
    index === -1 ? [...current, post] : current.map((entry, at) => (at === index ? post : entry))
  postsBySource.set(post.sourceKey, next)
  changed()
}

function relatedMessages(
  post: NativeChatBotGroupPost,
  messages: readonly BotGroupMessage[]
): BotGroupMessage[] {
  return messages.filter(
    (message) => message.id === post.messageId || message.rootRequestId === post.messageId
  )
}

function mergeTurns(
  current: readonly BotGroupTurn[],
  messages: readonly BotGroupMessage[]
): readonly BotGroupTurn[] {
  const byOperation = new Map(current.map((turn) => [turn.operationId, turn]))
  for (const message of messages) {
    for (const turn of message.turns) {
      byOperation.set(turn.operationId, turn)
    }
  }
  return [...byOperation.values()]
}

function mergeRemoteAsks(
  post: NativeChatBotGroupPost,
  messages: readonly BotGroupMessage[]
): readonly BotGroupRemoteAsk[] | undefined {
  const own = messages.find((message) => message.id === post.messageId)
  return own?.remoteAsks ?? post.remoteAsks
}

/** Fold a room page back into every post it contains, by post id and its root, never by reply text. */
export function applyNativeChatBotGroupRead(
  hostId: ExecutionHostId,
  groupId: string,
  threadId: string | undefined,
  messages: readonly BotGroupMessage[]
): void {
  let any = false
  const nextBySource = new Map<string, readonly NativeChatBotGroupPost[]>()
  for (const [sourceKey, posts] of postsBySource) {
    let updated = false
    const next = posts.map((post) => {
      if (
        post.hostId !== hostId ||
        post.groupId !== groupId ||
        (post.threadId ?? undefined) !== (threadId ?? undefined)
      ) {
        return post
      }
      const related = relatedMessages(post, messages)
      if (related.length === 0) {
        return post
      }
      const turns = mergeTurns(post.turns, related)
      const remoteAsks = mergeRemoteAsks(post, related)
      if (
        JSON.stringify(turns) === JSON.stringify(post.turns) &&
        JSON.stringify(remoteAsks) === JSON.stringify(post.remoteAsks)
      ) {
        return post
      }
      updated = true
      return { ...post, turns, ...(remoteAsks ? { remoteAsks } : {}) }
    })
    if (updated) {
      nextBySource.set(sourceKey, next)
      any = true
    }
  }
  if (!any) {
    return
  }
  for (const [sourceKey, posts] of nextBySource) {
    postsBySource.set(sourceKey, posts)
  }
  changed()
}

/** Post the draft's explicit group reference through the real group send path; null when absent. */
export async function sendNativeChatBotGroupMessage(input: {
  target: RuntimeClientTarget
  sessionId: string
  text: string
  images?: readonly string[]
}): Promise<NativeChatBotGroupDeliveryResult | null> {
  const hostId = getRuntimeTargetHostId(input.target)
  const plan = resolveNativeChatBotGroupDelivery(input.text, readBotGroups(), hostId)
  if (plan === null) {
    return null
  }
  if ('error' in plan) {
    return { accepted: false, error: plan.error }
  }
  const images = input.images?.filter((path) => path) ?? []
  if (!plan.text && images.length === 0) {
    return {
      accepted: false,
      error: translate('components.native-chat.messageNotSent', 'Message not sent')
    }
  }
  try {
    const { message } = await callBotRpc<{ message: BotGroupMessage }>(
      plan.group,
      'bots.groups.send',
      {
        groupId: plan.group.id,
        revision: plan.revision,
        messageId: createNonSecureContextUuid(),
        text: plan.text,
        ...(images.length > 0 ? { images } : {})
      }
    )
    recordNativeChatBotGroupPost({
      sourceKey: nativeChatBotGroupSourceKey(input.target, input.sessionId),
      groupId: message.groupId,
      groupName: plan.group.name,
      hostId: plan.group.hostId,
      ...(message.threadId ? { threadId: message.threadId } : {}),
      messageId: message.id,
      sequence: message.sequence,
      text: message.text,
      createdAt: message.createdAt,
      turns: message.turns,
      ...(message.remoteAsks ? { remoteAsks: message.remoteAsks } : {})
    })
    return { accepted: true, message }
  } catch (error) {
    return { accepted: false, error: botErrorText(error) }
  }
}

export function clearNativeChatBotGroupPostsForTests(): void {
  postsBySource.clear()
  changed()
}

export type NativeChatBotGroupRoom = {
  hostId: ExecutionHostId
  groupId: string
  threadId?: string
}

export function nativeChatBotGroupRooms(sourceKey: string): NativeChatBotGroupRoom[] {
  const rooms = new Map<string, NativeChatBotGroupRoom>()
  for (const post of readNativeChatBotGroupPosts(sourceKey)) {
    const room: NativeChatBotGroupRoom = {
      hostId: post.hostId,
      groupId: post.groupId,
      ...(post.threadId ? { threadId: post.threadId } : {})
    }
    const key = JSON.stringify([room.hostId, room.groupId, room.threadId ?? null])
    rooms.set(key, room)
  }
  return [...rooms.values()]
}

export async function readNativeChatBotGroupPostsNow(sourceKey: string): Promise<void> {
  const rooms = nativeChatBotGroupRooms(sourceKey)
  await Promise.all(
    rooms.map((room) =>
      callBotRpc<BotGroupTranscript>({ hostId: room.hostId }, 'bots.groups.read', {
        groupId: room.groupId,
        ...(room.threadId ? { threadId: room.threadId } : {})
      })
        .then((page) =>
          applyNativeChatBotGroupRead(room.hostId, room.groupId, room.threadId, page.messages)
        )
        .catch(() => undefined)
    )
  )
}
