import type { AgentSessionRecordStore } from '../../../runtime/agent-session/records/agent-session-record-store'
import type { StructuredAgentSessionHostSession } from '../host/structured-agent-session-host-types'
import type { StructuredAgentSessionObservedWork } from '../observations/structured-agent-session-observed-work'
import type { StructuredAgentSessionAdapter } from '../providers/structured-agent-session-adapter'
import type { AgentSessionCancelOutcome } from '../providers/structured-agent-session-adapter-stop'

export function structuredSessionSupportsTurnInterrupt(
  store: Pick<AgentSessionRecordStore, 'getConversation'>,
  adapter: StructuredAgentSessionAdapter,
  sessionId: string
): boolean {
  const agent = store.getConversation(sessionId)?.provider
  if (adapter.interruptTurn && (adapter.supportsTurnInterrupt?.(sessionId, agent) ?? true)) {
    return true
  }
  // Without a turn-only interrupt, the in-place cancel keeps the session for the queued mail.
  return Boolean(adapter.cancelTurn)
}

export async function interruptStructuredSessionTurn(input: {
  sessions: ReadonlyMap<string, StructuredAgentSessionHostSession>
  adapter: StructuredAgentSessionAdapter
  currentWork: (sessionId: string) => Promise<StructuredAgentSessionObservedWork | null>
  sessionId: string
  turnId?: string
  acknowledgedTurnId?: string
}): Promise<AgentSessionCancelOutcome> {
  const { sessions, adapter, currentWork, sessionId, turnId, acknowledgedTurnId } = input
  const session = sessions.get(sessionId)
  const child = session?.child
  if (!session || !child || child.phase !== 'ready' || child.close) {
    return { cancelled: false, refusal: { turnNotRunning: true } }
  }
  const resolvedTurnId =
    turnId ??
    (await currentWork(sessionId))?.activeTurnId() ??
    adapter.liveTurnId?.(sessionId) ??
    null
  if (!resolvedTurnId) {
    return { cancelled: false, refusal: { turnNotRunning: true } }
  }
  if (acknowledgedTurnId === resolvedTurnId) {
    return { cancelled: true, turnId: resolvedTurnId }
  }
  if (adapter.interruptTurn && (adapter.supportsTurnInterrupt?.(sessionId) ?? true)) {
    return adapter.interruptTurn({ sessionId, turnId: resolvedTurnId, fence: child.fence })
  }
  // A named turn the journal no longer owns must not reach ACP's lane fallback and cancel a
  // prompt-only request; the in-place cancel only targets the active journal turn.
  const liveTurnId = (await currentWork(sessionId))?.activeTurnId() ?? null
  if (liveTurnId !== resolvedTurnId) {
    return { cancelled: false, refusal: { turnNotRunning: true } }
  }
  // No turn-only interrupt: cancel in place, then the same session takes the queued mail next.
  const stoppedAt = Date.now()
  const outcome = await adapter.cancelTurn({
    sessionId,
    turnId: resolvedTurnId,
    fence: child.fence,
    requireLiveTurn: true,
    resolveLiveTurnId: async () => (await currentWork(sessionId))?.activeTurnId() ?? null
  })
  if (outcome.cancelled) {
    const stopped = adapter.awaitStoppedRequestEnd?.(sessionId, stoppedAt)
    await stopped?.catch(() => undefined)
    return { ...outcome, turnId: outcome.turnId ?? resolvedTurnId }
  }
  return outcome
}
