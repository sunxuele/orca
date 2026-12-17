import {
  ZCODE_V4_METHODS,
  ZcodeProtocolError,
  buildZcodeResyncParams,
  buildZcodeSubscribeParams,
  newZcodeId,
  parseZcodeSubscribeResult,
  zcodeConversationTopic,
  type ZcodeAssembledFrame,
  type ZcodeDelta,
  type ZcodeLogicalFrame,
  type ZcodeSnapshot
} from './zcode-protocol'
import {
  RESYNC_TIMEOUT_MS,
  SUBSCRIBE_TIMEOUT_MS,
  asError,
  deferred,
  withTimeout,
  type Deferred
} from './zcode-request-lifecycle'
import {
  applySubscribeAck,
  validateResyncAck,
  validateSnapshotFrame,
  type ZcodeSubscriptionState
} from './zcode-conversation-validation'

type ConversationCallbacks = {
  isClosed: () => boolean
  request: (method: string, params: unknown, timeoutMs: number) => Promise<unknown>
  applySnapshot: (snapshot: ZcodeSnapshot) => void
  syncPermissions: () => void
  reconcileActive: () => void
  applyDelta: (delta: ZcodeDelta) => void
  resetAssembler: () => void
  failTransport: (error: Error) => void
  diagnose: (message: string) => void
}

/** 管理会话订阅、快照基线、序列推进和 resync。 */
export class ZcodeConversationRuntime {
  private readonly connectionId = newZcodeId()
  private readonly snapshotWaiters: Deferred<void>[] = []
  private sessionId?: string
  private subscription: ZcodeSubscriptionState | null = null
  private baselineReady = false
  private lastSeq = 0
  private snapshotGeneration = 0
  private initialWaiter?: Deferred<void>
  private lastSnapshotSessionId?: string
  private resyncInFlight = false
  private resyncPending = false
  private resyncSnapshot: { seen: boolean; epoch?: string } = { seen: false }

  constructor(private readonly callbacks: ConversationCallbacks) {}

  get currentLogEpoch(): string | undefined {
    return this.subscription?.logEpoch
  }

  get lastAppliedSeq(): number {
    return this.lastSeq
  }

  reset(): void {
    this.sessionId = undefined
    this.subscription = null
    this.baselineReady = false
    this.lastSeq = 0
    this.initialWaiter = undefined
    this.lastSnapshotSessionId = undefined
    this.resyncInFlight = false
    this.resyncPending = false
    this.resyncSnapshot = { seen: false }
    this.callbacks.resetAssembler()
  }

  async subscribe(
    sessionId: string,
    workspacePath: string,
    additionalDirectories: readonly string[]
  ): Promise<void> {
    this.sessionId = sessionId
    this.subscription = null
    this.baselineReady = false
    this.lastSeq = 0
    this.callbacks.resetAssembler()
    const waiter = deferred<void>()
    this.initialWaiter = waiter
    try {
      const response = await this.callbacks.request(
        ZCODE_V4_METHODS.subscribe,
        buildZcodeSubscribeParams({
          sessionId,
          connectionId: this.connectionId,
          workspacePath,
          additionalDirectories
        }),
        SUBSCRIBE_TIMEOUT_MS
      )
      this.subscription = applySubscribeAck(parseZcodeSubscribeResult(response), this.subscription)
      if (!this.baselineReady) {
        await withTimeout(
          waiter.promise,
          SUBSCRIBE_TIMEOUT_MS,
          'v4/conversation/subscribe snapshot',
          () => {
            if (this.initialWaiter === waiter) {
              this.initialWaiter = undefined
            }
          }
        )
      }
      if (this.lastSnapshotSessionId !== sessionId) {
        throw new ZcodeProtocolError('ZCode initial snapshot did not match the subscribed session')
      }
    } catch (error) {
      if (this.initialWaiter === waiter) {
        this.initialWaiter = undefined
      }
      throw error
    }
  }

  failWaiters(error: Error): void {
    if (this.initialWaiter) {
      const waiter = this.initialWaiter
      this.initialWaiter = undefined
      waiter.reject(error)
    }
    const waiters = this.snapshotWaiters.splice(0)
    for (const waiter of waiters) {
      waiter.reject(error)
    }
  }

  handleFrame(assembled: ZcodeAssembledFrame): void {
    const frame = assembled.frame
    if (!this.sessionId) {
      throw new ZcodeProtocolError('ZCode frame arrived before a session was opened')
    }
    if (frame.topic !== zcodeConversationTopic(this.sessionId)) {
      this.callbacks.diagnose(`Ignored ZCode frame for unexpected topic ${frame.topic}`)
      return
    }
    if (!this.acceptSubscription(frame)) {
      return
    }
    if (frame.payload.kind === 'snapshot') {
      this.applySnapshotBaseline(frame, frame.payload.snapshot)
      return
    }
    if (!this.baselineReady) {
      throw new ZcodeProtocolError('ZCode delta frame arrived before the snapshot baseline')
    }
    if (frame.toSeq <= this.lastSeq) {
      return
    }
    if (frame.fromSeq !== this.lastSeq) {
      this.requestResync(
        `sequence gap: expected ${this.lastSeq}, received ${frame.fromSeq}..${frame.toSeq}`
      )
      return
    }
    for (const delta of frame.payload.deltas) {
      this.callbacks.applyDelta(delta)
    }
    this.lastSeq = frame.toSeq
  }

  handleFrameFailure(error: unknown): void {
    const normalized = asError(error)
    this.callbacks.diagnose(`ZCode frame failed: ${normalized.message}`)
    if (!this.baselineReady || this.resyncInFlight) {
      this.callbacks.failTransport(normalized)
      return
    }
    this.requestResync(normalized.message)
  }

  private acceptSubscription(frame: ZcodeLogicalFrame): boolean {
    if (this.subscription) {
      if (frame.subscriptionId !== this.subscription.id) {
        this.callbacks.diagnose(
          `Ignored ZCode frame for stale subscription ${frame.subscriptionId}`
        )
        return false
      }
      return true
    }
    if (!this.initialWaiter || frame.payload.kind !== 'snapshot') {
      throw new ZcodeProtocolError('ZCode frame arrived before the initial snapshot')
    }
    this.subscription = {
      id: frame.subscriptionId,
      logEpoch: frame.payload.snapshot.logEpoch,
      mode: 'snapshot'
    }
    return true
  }

  private applySnapshotBaseline(frame: ZcodeLogicalFrame, snapshot: ZcodeSnapshot): void {
    const wasReady = this.baselineReady
    validateSnapshotFrame({
      frame,
      snapshot,
      sessionId: this.sessionId,
      subscription: this.subscription,
      resyncPending: this.resyncPending,
      resyncSnapshot: this.resyncSnapshot
    })
    this.callbacks.applySnapshot(snapshot)
    if (!this.subscription) {
      this.subscription = {
        id: frame.subscriptionId,
        logEpoch: snapshot.logEpoch,
        mode: 'snapshot'
      }
    }
    this.subscription.logEpoch = snapshot.logEpoch
    this.lastSeq = snapshot.seq
    this.baselineReady = true
    this.lastSnapshotSessionId = snapshot.sessionId
    this.snapshotGeneration += 1
    this.resolveSnapshotWaiters()
    if (this.initialWaiter) {
      const waiter = this.initialWaiter
      this.initialWaiter = undefined
      waiter.resolve()
    }
    this.callbacks.syncPermissions()
    if (wasReady) {
      this.callbacks.reconcileActive()
    }
  }

  private resolveSnapshotWaiters(): void {
    const waiters = this.snapshotWaiters.splice(0)
    for (const waiter of waiters) {
      waiter.resolve()
    }
  }

  private requestResync(reason: string): void {
    if (!this.subscription || !this.sessionId || this.resyncInFlight || this.callbacks.isClosed()) {
      return
    }
    this.resyncInFlight = true
    this.resyncPending = true
    this.resyncSnapshot = { seen: false }
    const generation = this.snapshotGeneration
    this.callbacks.resetAssembler()
    const sessionId = this.sessionId
    const subscriptionId = this.subscription.id
    const connectionId = this.connectionId
    this.callbacks.diagnose(`ZCode resyncing conversation: ${reason}`)
    void this.runResync({ generation, sessionId, subscriptionId, connectionId })
  }

  private async runResync(context: {
    generation: number
    sessionId: string
    subscriptionId: string
    connectionId: string
  }): Promise<void> {
    try {
      const response = await this.callbacks.request(
        ZCODE_V4_METHODS.resync,
        buildZcodeResyncParams({
          sessionId: context.sessionId,
          connectionId: context.connectionId,
          subscriptionId: context.subscriptionId,
          base: null,
          forceSnapshot: true
        }),
        RESYNC_TIMEOUT_MS
      )
      const ack = parseZcodeSubscribeResult(response)
      validateResyncAck(ack, context.subscriptionId, this.subscription, this.resyncSnapshot)
      if (this.subscription) {
        this.subscription.logEpoch = ack.logEpoch
      }
      this.resyncPending = false
      if (this.snapshotGeneration === context.generation) {
        const waiter = deferred<void>()
        this.snapshotWaiters.push(waiter)
        await withTimeout(waiter.promise, RESYNC_TIMEOUT_MS, 'v4/conversation/resync snapshot')
      }
    } catch (error) {
      this.callbacks.failTransport(asError(error))
    } finally {
      this.resyncPending = false
      this.resyncInFlight = false
    }
  }
}
