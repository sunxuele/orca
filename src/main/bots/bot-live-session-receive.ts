// Bot receive context: trusted person messages in a bot's own chat grant their references, and every
// bot turn (including agent mail) is told which live sessions this session may read.
import type { AgentJournalMessageItem } from '../../shared/agent-session/journal/agent-session-journal-types'
import type { Bot } from '../../shared/bot-types'
import { isBotGroupMemberSession } from '../../shared/bots/bot-group'
import { getStructuredAgentSessionHost } from '../native-chat/agent-session-wire/host/structured-agent-session-registry'
import type { StructuredAgentSessionTurnContextPlan } from '../native-chat/agent-session-wire/structured-agent-session-turn-context'
import {
  botLiveSessionAccessContext,
  grantBotLiveSessionsFromJournalMessage
} from './bot-live-session-authority'
import type { BotTurnContext } from './bot-turn-context-types'

function withContext(
  plan: StructuredAgentSessionTurnContextPlan | null,
  sessionId: string
): StructuredAgentSessionTurnContextPlan | null {
  const context = botLiveSessionAccessContext(sessionId)
  if (!context) {
    return plan
  }
  return plan
    ? { ...plan, text: plan.text ? `${plan.text}\n\n${context}` : context }
    : { text: context, given: () => {} }
}

export function withBotLiveSessionTurnContext(
  turnContext: BotTurnContext,
  botOfHome: (workspaceId: string | null | undefined) => Bot | null
): BotTurnContext {
  const botOf = (sessionId: string): Bot | null => {
    if (isBotGroupMemberSession(sessionId)) {
      return null
    }
    const workspaceId =
      getStructuredAgentSessionHost()?.deps.store.getConversation(sessionId)?.location.workspaceId
    return botOfHome(workspaceId)
  }
  const grant = (sessionId: string, message: AgentJournalMessageItem): void => {
    const bot = botOf(sessionId)
    if (bot) {
      grantBotLiveSessionsFromJournalMessage({
        recipientSessionId: sessionId,
        botId: bot.id,
        message
      })
    }
  }
  const launchUpdate = turnContext.launchUpdate
  return {
    ...turnContext,
    plan: async (sessionId, message, held, clientMessageId) => {
      grant(sessionId, message)
      return withContext(
        await turnContext.plan(sessionId, message, held, clientMessageId),
        sessionId
      )
    },
    ...(launchUpdate
      ? {
          launchUpdate: async (sessionId, message, held) => {
            grant(sessionId, message)
            return withContext(await launchUpdate(sessionId, message, held), sessionId)
          }
        }
      : {})
  }
}
