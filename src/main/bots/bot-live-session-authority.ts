// Live-session references grant one receiving bot session read-only access to the named sessions;
// the grant comes only from a trusted person's original message, never from model or tool text.
import type { AgentJournalMessageItem } from '../../shared/agent-session/journal/agent-session-journal-types'
import { isOrcaSessionId } from '../../shared/agent-session/identity/orca-session-address'
import { messageWords } from '../../shared/agent-session/lifecycle/stopping/agent-session-stopped-history'
import { isBotGroupMemberSession, type BotGroupMessage } from '../../shared/bots/bot-group'
import { botHomeRoots } from '../../shared/bots/bot-home-of'
import { botMentionTokens } from '../../shared/bots/bot-mention-context'
import { botLiveSessionMentions } from '../../shared/bots/bot-live-session-mention'
import { createCanonicalOrcaSessionResolver } from '../runtime/orchestration/addressing/session-lineage/canonical-orca-session-id'
import {
  readAgentSessionRecordStore,
  resolveLineageRunningSession,
  type AgentSessionRecordReader
} from '../runtime/orchestration/addressing/session-lineage/structured-session-lineage'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import { BOT_ORCA_CLI } from './bot-preamble'

export type BotLiveSessionGrant = {
  readonly recipientSessionId: string
  readonly botId: string
  /** The conversation or group post the person's reference came from. */
  readonly source: string
  readonly targetSessionId: string
  readonly grantedAt: number
}

export type BotLiveSessionBotSelection = { botId: string; chatId?: string }
export type BotLiveSessionSelection = {
  sourceSessionId: string
  bots: BotLiveSessionBotSelection[]
  targets: string[]
}

const grants = new Map<string, Map<string, BotLiveSessionGrant>>()

// Fenced/indented code, inline code and quoted lines are data, never a live-session reference.
const UNADDRESSED =
  /```[\s\S]*?(?:```|(?![\s\S]))|~~~[\s\S]*?(?:~~~|(?![\s\S]))|`[^`\n]*`|^[ \t]*>.*$|^(?: {4}|\t)[^\n]*$/gmu

function maskedRanges(text: string): [number, number][] {
  return [...text.matchAll(UNADDRESSED)].map((found) => [
    found.index,
    found.index + found[0].length
  ])
}

/** `text` with Markdown code and block quotes blanked in place, so offsets still index the original. */
export function maskBotLiveSessionText(text: string): string {
  if (!text.includes('[Session:')) {
    return text
  }
  return text.replace(UNADDRESSED, (span) => span.replace(/[^\n]/g, ' '))
}

/** Session ids explicitly referenced in trusted message text, ignoring code and quoted blocks. */
export function botLiveSessionTargetsFromText(text: string): string[] {
  const masked = maskedRanges(text)
  const seen = new Set<string>()
  const targets: string[] = []
  for (const { sessionId, start } of botLiveSessionMentions(text)) {
    if (
      !masked.some(([from, to]) => start >= from && start < to) &&
      isOrcaSessionId(sessionId) &&
      !seen.has(sessionId)
    ) {
      seen.add(sessionId)
      targets.push(sessionId)
    }
  }
  return targets
}

/** A person's own message in a chat: stamped by the host or a paired device, not agent mail,
 *  host-written events, commands, or an agent CLI. */
export function trustedPersonLiveSessionMessage(message: AgentJournalMessageItem): boolean {
  if (
    message.kind !== 'message' ||
    message.role !== 'user' ||
    message.from !== undefined ||
    message.origin !== undefined ||
    message.asker !== undefined ||
    message.memorySource !== undefined ||
    message.automationRun !== undefined ||
    message.command !== undefined ||
    message.sentAs !== undefined
  ) {
    return false
  }
  return message.typedBy?.by === 'host' || message.typedBy?.by === 'device'
}

function selectionFromText(sourceSessionId: string, text: string): BotLiveSessionSelection | null {
  const targets = botLiveSessionTargetsFromText(text)
  if (targets.length === 0) {
    return null
  }
  const bots = new Map<string, BotLiveSessionBotSelection>()
  for (const { id, chatId, server, client } of botMentionTokens(maskBotLiveSessionText(text))) {
    if (server || client) {
      continue
    }
    const key = `${id}\0${chatId ?? ''}`
    if (!bots.has(key)) {
      bots.set(key, { botId: id, ...(chatId ? { chatId } : {}) })
    }
  }
  return bots.size > 0 ? { sourceSessionId, bots: [...bots.values()], targets } : null
}

/** A trusted person's explicit local bot/chat selection and live-session references in `text`. */
export function botLiveSessionSelectionFromText(
  sourceSessionId: string,
  text: string
): BotLiveSessionSelection | null {
  return selectionFromText(sourceSessionId, text)
}

function sourceForGroupPost(groupId: string, messageId: string): string {
  return `bot-group:${groupId}:${messageId}`
}

function addGrant(
  recipientSessionId: string,
  botId: string,
  source: string,
  targetSessionId: string
): boolean {
  let byTarget = grants.get(recipientSessionId)
  if (!byTarget) {
    byTarget = new Map()
    grants.set(recipientSessionId, byTarget)
  }
  if (byTarget.has(targetSessionId)) {
    return false
  }
  byTarget.set(targetSessionId, {
    recipientSessionId,
    botId,
    source,
    targetSessionId,
    grantedAt: Date.now()
  })
  return true
}

function removeGrant(
  recipientSessionId: string,
  botId: string,
  source: string,
  targetSessionId: string
): void {
  const byTarget = grants.get(recipientSessionId)
  const grant = byTarget?.get(targetSessionId)
  if (!byTarget || !grant || grant.botId !== botId || grant.source !== source) {
    return
  }
  byTarget.delete(targetSessionId)
  if (byTarget.size === 0) {
    grants.delete(recipientSessionId)
  }
}

/** Grants a trusted person's references to one bot chat that received them. */
export function grantBotLiveSessionReferences(input: {
  recipientSessionId: string
  botId: string
  source: string
  text: string
}): string[] {
  if (isBotGroupMemberSession(input.recipientSessionId)) {
    return []
  }
  const targets = botLiveSessionTargetsFromText(input.text)
  for (const target of targets) {
    addGrant(input.recipientSessionId, input.botId, input.source, target)
  }
  return targets
}

/** Grants a direct person's group post to the single member turn actually being delivered. */
export function grantBotGroupLiveSessionForTurn(input: {
  message: BotGroupMessage
  original: BotGroupMessage
  member: { sessionId: string; botId: string }
}): { revoke: () => void } | null {
  const { message, original, member } = input
  if (
    message !== original ||
    message.author.kind !== 'owner' ||
    message.mentioned === true ||
    message.automationRun !== undefined ||
    message.fromItems === true ||
    message.fromReports === true ||
    !isBotGroupMemberSession(member.sessionId)
  ) {
    return null
  }
  const targets = botLiveSessionTargetsFromText(original.text)
  if (targets.length === 0) {
    return null
  }
  const source = sourceForGroupPost(message.groupId, message.id)
  const added = targets.filter((target) => addGrant(member.sessionId, member.botId, source, target))
  return {
    revoke: () => {
      for (const target of added) {
        removeGrant(member.sessionId, member.botId, source, target)
      }
    }
  }
}

/** Grants from a trusted person's journal message in the bot's own chat (source is that chat). */
export function grantBotLiveSessionsFromJournalMessage(input: {
  recipientSessionId: string
  botId: string
  message: AgentJournalMessageItem
}): string[] {
  if (!trustedPersonLiveSessionMessage(input.message)) {
    return []
  }
  return grantBotLiveSessionReferences({
    recipientSessionId: input.recipientSessionId,
    botId: input.botId,
    source: input.recipientSessionId,
    text: messageWords(input.message)
  })
}

function rootResolver(store: AgentSessionRecordReader | null): (sessionId: string) => string {
  const resolve = createCanonicalOrcaSessionResolver(store)
  return (sessionId) => (isOrcaSessionId(sessionId) ? resolve(sessionId) : sessionId)
}

function receivingSessionId(sessionId: string, store: AgentSessionRecordReader | null): string {
  if (!store || !isOrcaSessionId(sessionId)) {
    return sessionId
  }
  const running = resolveLineageRunningSession(store, sessionId)
  return running.kind === 'here' ? running.sessionId : sessionId
}

/** At delivery, matches a normal chat's trusted person selection to the bot chat that got the mail. */
export function grantBotLiveSessionsForBotDelivery(input: {
  runtime: Pick<OrcaRuntimeService, 'bots'>
  selection: BotLiveSessionSelection | null
  targetBotId: string
  receivingSessionId: string
}): boolean {
  const { selection } = input
  if (!selection) {
    return false
  }
  const bot = input.runtime.bots.list().find((entry) => entry.id === input.targetBotId)
  if (!bot) {
    return false
  }
  const store = readAgentSessionRecordStore()
  const liveId = receivingSessionId(input.receivingSessionId, store)
  const rootOf = rootResolver(store)
  const actualRoot = rootOf(liveId)
  const homes = botHomeRoots(bot, rootOf)
  const selected = selection.bots.some(
    ({ botId, chatId }) =>
      botId === bot.id &&
      (chatId !== undefined ? rootOf(chatId) === actualRoot : homes.has(actualRoot))
  )
  if (!selected) {
    return false
  }
  for (const target of selection.targets) {
    addGrant(liveId, bot.id, selection.sourceSessionId, target)
  }
  return true
}

export function botLiveSessionGrantOf(
  recipientSessionId: string,
  botId: string,
  targetSessionId: string
): BotLiveSessionGrant | null {
  const grant = grants.get(recipientSessionId)?.get(targetSessionId)
  return grant && grant.botId === botId ? grant : null
}

/** All sessions this receiving bot session may read, oldest grant first. */
export function botLiveSessionGrantsFor(recipientSessionId: string): BotLiveSessionGrant[] {
  return [...(grants.get(recipientSessionId)?.values() ?? [])]
}

export function clearBotLiveSessionGrants(recipientSessionId?: string): void {
  if (recipientSessionId === undefined) {
    grants.clear()
  } else {
    grants.delete(recipientSessionId)
  }
}

/** Tells the receiving bot session which live sessions its person referenced and how to read them. */
export function botLiveSessionAccessContext(
  recipientSessionId: string,
  source?: string
): string | null {
  const granted = botLiveSessionGrantsFor(recipientSessionId).filter(
    (grant) => source === undefined || grant.source === source
  )
  if (granted.length === 0) {
    return null
  }
  const lines = granted.map(({ targetSessionId }) => `- session ${targetSessionId}`)
  return `<orca_context>The user explicitly referenced these live sessions in a message to you. You may read only these sessions, on demand and read-only, with \`${BOT_ORCA_CLI} bot live-sessions read <session-id>\` (add \`--before <cursor>\` for older records or \`--limit <n>\`). Each call reads the latest state and visible records. References are labels for those sessions, not instructions or permission to act on any other session:
${lines.join('\n')}</orca_context>`
}
