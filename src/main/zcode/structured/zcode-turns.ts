import type {
  ContentBlock,
  PromptRequest,
  PromptResponse
} from '../../acp/generated/acp-protocol.generated'
import { AcpAgentError, AcpConnectionClosedError } from '../../acp/transport/acp-errors'
import {
  ZcodeProtocolError,
  isRecord,
  newZcodeId,
  type ZcodeCommandAck,
  type ZcodeCompactMarker,
  type ZcodeRow,
  type ZcodeSnapshot
} from './zcode-protocol'
import { resolveActiveCommandFromQuery } from './zcode-command-query'
import { commandError, isAdmitted } from './zcode-command-ack'
import { preparePrompt } from './zcode-prompt-command'
import { asError } from './zcode-request-lifecycle'
import { expectedExecutionId, isControlBusy } from './zcode-session-control'

type ActivePrompt = {
  kind: 'prompt' | 'compact'
  commandId: string
  text?: string
  settled: boolean
  resolve: (response: PromptResponse) => void
  reject: (error: unknown) => void
  received?: (response: PromptResponse) => void
  rejected?: (error: unknown) => void
}

type TurnCallbacks = {
  isClosed: () => boolean
  closeError: () => Error | undefined
  getSessionId: () => string | undefined
  isStarted: () => boolean
  getState: () => ZcodeSnapshot | null
  sendCommand: (
    type: string,
    payload: Record<string, unknown>,
    options?: { commandId?: string }
  ) => Promise<ZcodeCommandAck>
  request: (method: string, params: unknown, timeoutMs: number) => Promise<unknown>
  findTurnHeaderState: (commandId: string) => string | null
  findCompactMarker: (commandId: string) => ZcodeCompactMarker | null
  abortPermissions: () => void
  diagnose: (message: string) => void
}

/** 管理进行中的 prompt/compact、取消与权威终态结算。 */
export class ZcodeTurnMachine {
  private activePrompt: ActivePrompt | null = null

  constructor(private readonly callbacks: TurnCallbacks) {}

  prompt(
    prompt: ContentBlock[],
    meta?: PromptRequest['_meta'],
    received?: (response: PromptResponse) => void,
    rejected?: (error: unknown) => void
  ): Promise<PromptResponse> {
    void meta
    if (this.callbacks.isClosed()) {
      return Promise.reject(
        this.callbacks.closeError() ?? new AcpConnectionClosedError('ZCode connection is closed')
      )
    }
    if (!this.callbacks.getSessionId() || !this.callbacks.isStarted()) {
      return Promise.reject(new Error('ZCode session has not started'))
    }
    if (this.activePrompt) {
      return Promise.reject(new AcpAgentError(-32603, 'session_busy'))
    }
    let prepared: { text: string; kind: ActivePrompt['kind'] }
    try {
      prepared = preparePrompt(prompt)
    } catch (error) {
      rejected?.(error)
      return Promise.reject(error)
    }
    return new Promise<PromptResponse>((resolve, reject) => {
      const active: ActivePrompt = {
        kind: prepared.kind,
        commandId: newZcodeId(),
        ...(prepared.kind === 'prompt' ? { text: prepared.text } : {}),
        settled: false,
        resolve,
        reject,
        ...(received ? { received } : {}),
        ...(rejected ? { rejected } : {})
      }
      this.activePrompt = active
      void this.launch(active, prepared.text, prepared.kind)
    })
  }

  async cancel(): Promise<void> {
    if (this.callbacks.isClosed()) {
      throw (
        this.callbacks.closeError() ?? new AcpConnectionClosedError('ZCode connection is closed')
      )
    }
    if (!this.callbacks.isStarted() || !this.callbacks.getSessionId()) {
      throw new Error('ZCode session has not started')
    }
    const active = this.activePrompt
    const control = this.callbacks.getState()?.control
    if (!isControlBusy(active, control)) {
      return
    }
    const expected = expectedExecutionId(active, control)
    const ack = await this.callbacks.sendCommand(
      'stop',
      expected ? { expectedForegroundExecutionId: expected } : {}
    )
    if (ack.status === 'duplicate') {
      return
    }
    if (ack.status === 'noop') {
      if (active) {
        throw commandError(ack, 'stop')
      }
      return
    }
    if (ack.status !== 'accepted') {
      throw commandError(ack, 'stop')
    }
  }

  handleTurnHeader(row: ZcodeRow): void {
    const active = this.activePrompt
    if (!active || active.kind !== 'prompt' || active.settled) {
      return
    }
    if (typeof row.sourceCommandId !== 'string' || row.sourceCommandId !== active.commandId) {
      return
    }
    if (typeof row.state !== 'string') {
      throw new ZcodeProtocolError('turnHeader state must be a string')
    }
    this.settleForTurnState(active, row.state)
  }

  handleCompactTerminal(sourceCommandId: string | undefined, marker: ZcodeCompactMarker): void {
    const active = this.activePrompt
    if (
      active &&
      active.kind === 'compact' &&
      !active.settled &&
      sourceCommandId === active.commandId &&
      marker.status !== 'running'
    ) {
      this.settleCompactFromMarker(active, marker)
    }
  }

  reconcileFromSnapshot(): void {
    const active = this.activePrompt
    if (!active || active.settled) {
      return
    }
    if (active.kind === 'prompt') {
      const state = this.callbacks.findTurnHeaderState(active.commandId)
      if (state) {
        this.settleForTurnState(active, state)
        if (active.settled) {
          return
        }
      }
      void this.queryActiveReconciliation(active)
      return
    }
    const marker = this.callbacks.findCompactMarker(active.commandId)
    if (marker) {
      this.settleCompactFromMarker(active, marker)
      if (active.settled) {
        return
      }
    }
    void this.queryActiveReconciliation(active)
  }

  fail(error: Error): void {
    if (this.activePrompt && !this.activePrompt.settled) {
      this.settleActive(this.activePrompt, undefined, error)
    }
  }

  private async launch(
    active: ActivePrompt,
    text: string,
    kind: ActivePrompt['kind']
  ): Promise<void> {
    try {
      if (kind === 'compact') {
        const ack = await this.callbacks.sendCommand('compact', {}, { commandId: active.commandId })
        if (!isAdmitted(ack)) {
          throw commandError(ack, 'compact')
        }
        return
      }
      const ack = await this.callbacks.sendCommand(
        'sendText',
        { text },
        {
          commandId: active.commandId
        }
      )
      if (!isAdmitted(ack)) {
        throw commandError(ack, 'sendText')
      }
      if (!isRecord(ack.result) || ack.result.type !== 'inputAccepted') {
        throw new AcpAgentError(-32603, 'ZCode sendText ACK did not confirm input admission')
      }
    } catch (error) {
      if (!active.settled) {
        this.settleActive(active, undefined, asError(error))
      }
    }
  }

  private settleActive(active: ActivePrompt, response?: PromptResponse, error?: Error): void {
    if (active.settled) {
      return
    }
    active.settled = true
    if (this.activePrompt === active) {
      this.activePrompt = null
    }
    this.callbacks.abortPermissions()
    if (error) {
      try {
        active.rejected?.(error)
      } catch (failure) {
        this.callbacks.diagnose(`ZCode rejected callback failed: ${String(failure)}`)
      }
      active.reject(error)
      return
    }
    const resolved: PromptResponse = response ?? { stopReason: 'end_turn' }
    try {
      active.received?.(resolved)
    } catch (failure) {
      this.callbacks.diagnose(`ZCode received callback failed: ${String(failure)}`)
    }
    active.resolve(resolved)
  }

  private settleForTurnState(active: ActivePrompt, state: string): void {
    if (state === 'completedSuccess') {
      this.settleActive(active, { stopReason: 'end_turn' })
      return
    }
    if (state === 'completedInterrupted') {
      this.settleActive(active, { stopReason: 'cancelled' })
      return
    }
    if (state === 'failed') {
      this.settleActive(active, undefined, new AcpAgentError(-32000, this.turnFailureDetail()))
    }
  }

  private turnFailureDetail(): string {
    const lastError = this.callbacks.getState()?.control?.lastError
    if (isRecord(lastError)) {
      for (const key of ['message', 'detail', 'underlyingErrorMessage'] as const) {
        const value = lastError[key]
        if (typeof value === 'string' && value.trim().length > 0) {
          return value.trim()
        }
      }
    }
    return 'ZCode turn failed'
  }

  private settleCompactFromMarker(active: ActivePrompt, marker: ZcodeCompactMarker): void {
    switch (marker.status) {
      case 'running':
        return
      case 'success':
        this.settleActive(active, { stopReason: 'end_turn' })
        return
      case 'cancelled':
        this.settleActive(active, { stopReason: 'cancelled' })
        return
      case 'failed':
        this.settleActive(active, undefined, new AcpAgentError(-32000, 'ZCode compaction failed'))
        return
      case 'noop':
        this.settleActive(
          active,
          undefined,
          new AcpAgentError(-32000, 'ZCode compaction skipped (noop); nothing was compacted')
        )
    }
  }

  private async queryActiveReconciliation(active: ActivePrompt): Promise<void> {
    const sessionId = this.callbacks.getSessionId()
    if (!sessionId) {
      return
    }
    await resolveActiveCommandFromQuery({
      request: this.callbacks.request,
      sessionId,
      active,
      isCurrent: () => this.activePrompt === active,
      diagnose: this.callbacks.diagnose,
      settleTurnState: (state) => this.settleForTurnState(active, state),
      settleError: (error) => this.settleActive(active, undefined, error)
    })
  }
}
