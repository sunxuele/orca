// bots.liveSessions.read: a bot reads only live sessions a trusted person explicitly referenced to
// that receiving bot session; arbitrary ids, other bots, paired hosts and closed sessions are refused.
import * as z from 'zod'
import type { Bot } from '../../../../shared/bot-types'
import { isBotGroupMemberSession } from '../../../../shared/bots/bot-group'
import { lazyZodSchema } from '../../../../shared/schema/lazy-zod-schema'
import { botOfSession } from '../../../bots/bot-session-tabs'
import { runtimeBotGroups } from '../../../bots/bot-group-runtime'
import { botLiveSessionGrantOf } from '../../../bots/bot-live-session-authority'
import { readBotLiveSession } from '../../../bots/bot-live-session-reader'
import type { OrcaRuntimeService } from '../../orca-runtime'
import { sessionCallerOf } from '../../orchestration/addressing/orchestration-caller-identity'
import { defineMethod, InvalidArgumentError, notShared } from '../core'

const BotLiveSessionRead = lazyZodSchema(() =>
  z.object({
    sessionId: z.string().min(1),
    before: z.string().optional(),
    limit: z.number().int().positive().optional(),
    callerSessionId: z.string().optional()
  })
)

const READ_REFUSAL =
  'This bot cannot read that live session. Only sessions your owner explicitly referenced in a message to you can be read.'

function callerBot(runtime: OrcaRuntimeService, sessionId: string): Bot | null {
  if (isBotGroupMemberSession(sessionId)) {
    const found = runtimeBotGroups(runtime).store.memberOf(sessionId)
    return found ? (runtime.bots.list().find((bot) => bot.id === found.member.botId) ?? null) : null
  }
  return botOfSession(runtime.bots, sessionId)
}

export const BOT_LIVE_SESSION_ACCESS_METHODS = [
  defineMethod({
    name: 'bots.liveSessions.read',
    ...notShared('workspace'),
    params: BotLiveSessionRead,
    handler: async (params, context) => {
      const { runtime } = context
      runtime.bots.assertEnabled()
      if (context.pairedDeviceId !== undefined) {
        throw new InvalidArgumentError(READ_REFUSAL)
      }
      const caller = sessionCallerOf(context.orchestrationCaller)
      if (!caller) {
        throw new InvalidArgumentError(READ_REFUSAL)
      }
      if (params.callerSessionId !== undefined && params.callerSessionId !== caller.sessionId) {
        throw new InvalidArgumentError(READ_REFUSAL)
      }
      const bot = callerBot(runtime, caller.sessionId)
      if (
        !bot ||
        context.runtime.lookAround?.botOfLook(caller.sessionId) ||
        context.runtime.lookAround?.botOfTidyUp?.(caller.sessionId)
      ) {
        throw new InvalidArgumentError(READ_REFUSAL)
      }
      if (!botLiveSessionGrantOf(caller.sessionId, bot.id, params.sessionId)) {
        throw new InvalidArgumentError(READ_REFUSAL)
      }
      return readBotLiveSession(runtime, params.sessionId, {
        ...(params.before !== undefined ? { before: params.before } : {}),
        ...(params.limit !== undefined ? { limit: params.limit } : {})
      })
    }
  })
]
