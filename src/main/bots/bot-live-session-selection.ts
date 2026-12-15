// At bot-mail delivery, reads the original person message from the sender chat's journal and matches
// its explicit bot/chat and live-session selection; the model's forwarded mail body is never trusted.
import { messageWords } from '../../shared/agent-session/lifecycle/stopping/agent-session-stopped-history'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import {
  botLiveSessionSelectionFromText,
  trustedPersonLiveSessionMessage,
  type BotLiveSessionSelection
} from './bot-live-session-authority'
import { requireStructuredHost } from './bot-chat-session'
import { personSendsOf, typedInOrcaByPerson } from './bot-typed-in-orca'

export async function readBotLiveSessionSelectionFromSource(input: {
  runtime: OrcaRuntimeService
  sourceSessionId: string | null | undefined
  sourceIsBot: boolean
  sourceWorker: boolean
  remoteSource: boolean
}): Promise<BotLiveSessionSelection | null> {
  if (!input.sourceSessionId || input.sourceIsBot || input.sourceWorker || input.remoteSource) {
    return null
  }
  let host: Awaited<ReturnType<typeof requireStructuredHost>>
  try {
    host = await requireStructuredHost(input.runtime)
  } catch {
    return null
  }
  let reads: Awaited<ReturnType<typeof host.journalReads>>
  try {
    reads = await host.journalReads(input.sourceSessionId)
  } catch {
    return null
  }
  let snapshot: Awaited<ReturnType<typeof reads.operationWindow>>['snapshot']
  try {
    const window = await reads.operationWindow({ latestTurns: 1, turnShape: true })
    snapshot = window.snapshot
  } catch {
    return null
  }
  const sends = personSendsOf(snapshot.submissions)
  const latest = snapshot.items
    .filter(
      (item) =>
        item.body.kind === 'message' &&
        item.body.role === 'user' &&
        trustedPersonLiveSessionMessage(item.body)
    )
    .toSorted((left, right) => left.sequence - right.sequence)
    .at(-1)
  if (!latest || latest.body.kind !== 'message' || !typedInOrcaByPerson(latest, sends)) {
    return null
  }
  return botLiveSessionSelectionFromText(input.sourceSessionId, messageWords(latest.body))
}
