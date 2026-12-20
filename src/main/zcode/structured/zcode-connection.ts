import {
  ACP_PROTOCOL_VERSION,
  type ContentBlock,
  type InitializeResponse,
  type PromptRequest,
  type PromptResponse,
  type SetSessionConfigOptionRequest,
  type SetSessionConfigOptionResponse,
  type SetSessionModelResponse,
  type SessionUpdate
} from '../../acp/generated/acp-protocol.generated'
import { AcpAgentError } from '../../acp/transport/acp-errors'
import { readAcpSessionEvent, type AcpSessionEvent } from '../../acp/protocol/acp-session-events'
import type {
  AcpSessionStartOptions,
  AcpSessionStarted
} from '../../acp/protocol/acp-session-setup'
import type { AcpAgentConnectionOptions } from '../../acp/process/acp-agent-connection'
import type { ConnectAcpAgent } from '../../acp/process/acp-structured-connection'
import type { ProviderProcessExit } from '../../provider-process/managed-provider-process'
import type { ProviderProcessLaunch } from '../../provider-process/provider-process-launch'
import { ZcodeModelBridge } from './zcode-model-bridge'
import {
  ZCODE_V4_METHODS,
  ZCODE_SNAPSHOT_PROTOCOL_VERSION,
  ZcodeWireFrameAssembler,
  type ZcodeAssembledFrame,
  type ZcodeSnapshot
} from './zcode-protocol'
import { errorMessage } from './zcode-request-lifecycle'
import { createZcodeRuntime, type ZcodeRuntime } from './zcode-runtime'

const RECENT_FRAME_LIMIT = 2_048

function rejectUnsupported(message: string): Promise<never> {
  return Promise.reject(new AcpAgentError(-32601, message))
}

export class ZcodeConnection {
  private readonly options: AcpAgentConnectionOptions
  private readonly runtime: ZcodeRuntime
  private readonly models: ZcodeModelBridge
  private readonly assembler = new ZcodeWireFrameAssembler()
  private readonly seenFrameIds = new Set<string>()
  private readonly listeners = new Set<(event: AcpSessionEvent) => void>()
  private initialized?: InitializeResponse

  constructor(launch: ProviderProcessLaunch, options: AcpAgentConnectionOptions) {
    this.options = options
    this.runtime = createZcodeRuntime(launch, options, {
      emitUpdate: (update) => this.emitUpdate(update),
      diagnose: (message) => this.diagnose(message),
      emptyState: () => this.emptyState(),
      resetAssembler: () => this.assembler.reset(),
      handleNotification: (message) => this.handleNotification(message),
      handleClosed: (error) => this.handleClosed(error)
    })
    this.models = new ZcodeModelBridge({
      launch,
      state: () => this.runtime.projection.state,
      sendCommand: (type, payload, options) =>
        this.runtime.session.sendCommand(type, payload, options),
      emitUpdate: (update) => this.emitUpdate(update),
      diagnose: (message) => this.diagnose(message)
    })
  }

  get closed(): boolean {
    return this.runtime.process.closed
  }

  get spawned(): Promise<void> {
    return this.runtime.process.spawned
  }

  get pid(): number | undefined {
    return this.runtime.process.pid
  }

  get exited(): boolean {
    return this.runtime.process.exited
  }

  get spawnAbsence(): ZcodeRuntime['process']['spawnAbsence'] {
    return this.runtime.process.spawnAbsence
  }

  get exitStatus(): ProviderProcessExit | null {
    return this.runtime.process.exitStatus
  }

  get lastCloseResult(): Readonly<ZcodeRuntime['process']['lastCloseResult']> {
    return this.runtime.process.lastCloseResult
  }

  get lostBeforeExit(): Error | undefined {
    return this.runtime.process.lostBeforeExit
  }

  get processTreeUnproven(): boolean {
    return this.runtime.process.processTreeUnproven
  }

  stderrTail(): string {
    return this.runtime.process.stderrTail()
  }

  onExit(listener: (exit: ProviderProcessExit, requested?: boolean, lost?: Error) => void): void {
    this.runtime.process.onExit(listener)
  }

  pauseReading(): void {
    this.runtime.process.pauseReading()
  }

  resumeReading(): void {
    this.runtime.process.resumeReading()
  }

  subscribe(listener: (event: AcpSessionEvent) => void): () => void {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  async initialize(): Promise<InitializeResponse> {
    await this.runtime.process.waitForSpawned()
    this.initialized ??= {
      protocolVersion: ACP_PROTOCOL_VERSION,
      agentInfo: { name: 'ZCode', version: 'zcode-app-server-v4' },
      authMethods: [],
      agentCapabilities: {
        loadSession: true,
        sessionCapabilities: { resume: {} }
      }
    }
    return this.initialized
  }

  authenticate(methodId: string): Promise<never> {
    return rejectUnsupported(`ZCode app-server does not expose ACP authentication (${methodId})`)
  }

  requestSessionFreeExtension(method: string): Promise<never> {
    return rejectUnsupported(`ZCode structured connection does not support ACP extension ${method}`)
  }

  forkSession(): Promise<never> {
    return rejectUnsupported('ZCode app-server has no ACP fork entry; use the ZCode fork command')
  }

  listSessions(): Promise<never> {
    return rejectUnsupported('ZCode app-server has no ACP session list entry')
  }

  setModel(modelId: string): Promise<SetSessionModelResponse> {
    return this.models.setModel(modelId)
  }

  setConfigOption(
    configId: SetSessionConfigOptionRequest['configId'],
    value: SetSessionConfigOptionRequest['value']
  ): Promise<SetSessionConfigOptionResponse> {
    return this.models.setConfigOption(configId, value)
  }

  requestExtension(method: string): Promise<never> {
    return rejectUnsupported(`ZCode structured connection does not support ACP extension ${method}`)
  }

  closeSession(sessionId: string, timeoutMs?: number): Promise<never> {
    void timeoutMs
    return rejectUnsupported(
      `ZCode app-server cannot close conversation ${sessionId} without deleting it`
    )
  }

  async start(
    options: AcpSessionStartOptions,
    received?: (started: AcpSessionStarted) => void
  ): Promise<AcpSessionStarted> {
    await this.models.prepare()
    const started = await this.runtime.session.start(options, received)
    this.models.sync()
    return started
  }

  prompt(
    prompt: ContentBlock[],
    meta?: PromptRequest['_meta'],
    received?: (response: PromptResponse) => void,
    rejected?: (error: unknown) => void
  ): Promise<PromptResponse> {
    return this.runtime.turns.prompt(prompt, meta, received, rejected)
  }

  cancel(): Promise<void> {
    return this.runtime.turns.cancel()
  }

  close(error?: Error): Promise<boolean> {
    return this.runtime.process.close(error)
  }

  private handleClosed(error: Error): void {
    this.runtime.permissions.abortControllers()
    this.runtime.session.failWaiters(error)
    this.runtime.transport.rejectAll(error)
    this.runtime.turns.fail(error)
    this.listeners.clear()
  }

  private handleNotification(message: { method: string; params?: unknown }): void {
    if (message.method !== ZCODE_V4_METHODS.frameNotification) {
      this.diagnose(`Ignored ZCode notification ${message.method}`)
      return
    }
    let assembled: ZcodeAssembledFrame | null
    try {
      assembled = this.assembler.accept(message.params)
    } catch (error) {
      this.runtime.session.handleFrameFailure(error)
      return
    }
    if (!assembled || !this.rememberFrame(assembled.logicalFrameId)) {
      return
    }
    try {
      this.runtime.session.handleFrame(assembled)
    } catch (error) {
      this.runtime.session.handleFrameFailure(error)
      return
    }
    this.models.sync()
  }

  private rememberFrame(id: string): boolean {
    if (this.seenFrameIds.has(id)) {
      return false
    }
    this.seenFrameIds.add(id)
    if (this.seenFrameIds.size > RECENT_FRAME_LIMIT) {
      const oldest = this.seenFrameIds.values().next().value
      if (oldest !== undefined) {
        this.seenFrameIds.delete(oldest)
      }
    }
    return true
  }

  private emptyState(): ZcodeSnapshot {
    return {
      protocolVersion: ZCODE_SNAPSHOT_PROTOCOL_VERSION,
      sessionId: this.runtime?.session?.sessionId ?? '',
      logEpoch: this.runtime?.session?.currentLogEpoch ?? '',
      seq: this.runtime?.session?.lastAppliedSeq ?? 0,
      revision: 0,
      control: { phase: 'draft' },
      rows: { window: [] }
    }
  }

  private emitUpdate(update: SessionUpdate): void {
    const sessionId = this.runtime.session.sessionId
    if (!sessionId || this.listeners.size === 0) {
      return
    }
    const event = readAcpSessionEvent({ sessionId, update })
    if (!event || event.kind !== 'known') {
      this.diagnose(`Refused to emit malformed ZCode ACP update ${update.sessionUpdate}`)
      return
    }
    for (const listener of this.listeners) {
      try {
        listener(event)
      } catch (error) {
        this.diagnose(`ZCode update listener failed: ${errorMessage(error)}`)
      }
    }
  }

  private diagnose(message: string): void {
    try {
      this.options.onDiagnostic?.(message)
    } catch {
      // 诊断回调不能中断协议处理。
    }
  }
}

export const createZcodeConnection: ConnectAcpAgent = (launch, options) =>
  new ZcodeConnection(launch, options)
