// `orca bot live-sessions read`: read a live session the owner explicitly referenced to this bot.
import type { BotLiveSessionRow } from '../../shared/bots/bot-live-session'
import type { CommandHandler } from '../dispatch/dispatch'
import {
  getOptionalPositiveIntegerFlag,
  getOptionalStringFlag,
  getRequiredStringFlag
} from '../arguments/flags'
import { printResult } from '../output/command-result-output'
import { callerChat } from '../automations/automation-caller-chat'
import { callBots } from './bot'

export type BotLiveSessionReadResult = {
  session: BotLiveSessionRow
  items: { role: string; text: string }[]
  nextBefore?: string
}

export function formatBotLiveSessionRead(value: BotLiveSessionReadResult): string {
  const { session, items, nextBefore } = value
  const head = [
    session.title.trim() || session.sessionId,
    `(${session.sessionId})`,
    session.workspaceName.trim() || session.workspaceId,
    session.projectName?.trim(),
    session.status.trim()
  ]
    .filter(Boolean)
    .join(' · ')
  const lines = items.map((item) => `${item.role}: ${item.text}`)
  return [
    head,
    ...(lines.length > 0 ? ['', ...lines] : ['', 'No visible records.']),
    ...(nextBefore ? ['', `Older records: --before ${nextBefore}`] : [])
  ].join('\n')
}

export const BOT_LIVE_SESSION_HANDLERS: Record<string, CommandHandler> = {
  'bot live-sessions read': async ({ flags, client, json }) => {
    const session = getRequiredStringFlag(flags, 'session')
    const before = getOptionalStringFlag(flags, 'before')
    const limit = getOptionalPositiveIntegerFlag(flags, 'limit')
    const result = await callBots<BotLiveSessionReadResult>(client, 'bots.liveSessions.read', {
      ...callerChat(),
      sessionId: session,
      ...(before ? { before } : {}),
      ...(limit !== undefined ? { limit } : {})
    })
    printResult(result, json, formatBotLiveSessionRead)
  }
}
