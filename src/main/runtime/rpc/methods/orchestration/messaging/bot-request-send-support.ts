// Support for bot mail admission: duplicate receipts and the normal-chat live-session selection.
import type { BotLiveSessionSelection } from '../../../../../bots/bot-live-session-authority'
import { grantBotLiveSessionsForBotDelivery } from '../../../../../bots/bot-live-session-authority'
import { readBotLiveSessionSelectionFromSource } from '../../../../../bots/bot-live-session-selection'
import { isBotGroupMemberSession } from '../../../../../../shared/bots/bot-group'
import type { OrcaRuntimeService } from '../../../../orca-runtime'
import type { OrchestrationDb } from '../../../../orchestration/db/orchestration-db'
import type { BotRequestAdmission } from '../../../../orchestration/db/bot-requests/bot-request-store'
import { exposeMessage } from './mailbox-message-receipt'

export function blockedBotRequestReceipt(
  db: OrchestrationDb,
  targetName: string,
  blocked: Exclude<BotRequestAdmission, { kind: 'sent' }>
): { sent: false; receipt: unknown } {
  const earlier = db.getMessageById(blocked.messageId)
  return {
    sent: false,
    receipt: {
      ...(earlier ? { message: exposeMessage(earlier) } : {}),
      duplicate: true,
      next: `${targetName} already has this request, so no second message was sent.`
    }
  }
}

export function deliveryLiveSelection(
  runtime: OrcaRuntimeService,
  acting: { sessionId: string | null; bot: unknown; worker?: string },
  mail: { pairedSender?: unknown; pairedDevice?: boolean },
  skip: boolean
): Promise<BotLiveSessionSelection | null> {
  if (skip) {
    return Promise.resolve(null)
  }
  const sourceIsBot = acting.bot !== null
  return readBotLiveSessionSelectionFromSource({
    runtime,
    sourceSessionId: acting.sessionId,
    sourceIsBot: sourceIsBot || isBotGroupMemberSession(acting.sessionId),
    sourceWorker: acting.worker !== undefined,
    remoteSource: mail.pairedSender !== undefined || mail.pairedDevice === true
  })
}

export function grantDeliveryLiveSessions(
  runtime: OrcaRuntimeService,
  selection: BotLiveSessionSelection | null,
  targetBotId: string,
  receivingSessionId: string
): void {
  grantBotLiveSessionsForBotDelivery({
    runtime,
    selection,
    targetBotId,
    receivingSessionId
  })
}
