import { AcpAgentError, AcpConnectionClosedError } from '../../acp/transport/acp-errors'
import type {
  AcpSessionStartOptions,
  AcpSessionStarted
} from '../../acp/protocol/acp-session-setup'
import {
  ZCODE_V4_METHODS,
  buildZcodeCommand,
  isRecord,
  newZcodeId,
  parseZcodeCommandAck,
  type ZcodeAssembledFrame,
  type ZcodeCommandAck
} from './zcode-protocol'
import type { ZcodeConversationRuntime } from './zcode-conversation'
import type { ZcodeProcessLifecycle } from './zcode-process'
import { mapMcpServers } from './zcode-mcp'
import { commandError, isAdmitted } from './zcode-command-ack'
import { cleanDirectories } from './zcode-prompt-input'
import { COMMAND_TIMEOUT_MS } from './zcode-request-lifecycle'

type SessionCallbacks = {
  isClosed: () => boolean
  closeError: () => Error | undefined
  request: (method: string, params: unknown, timeoutMs: number) => Promise<unknown>
  resetProjection: () => void
  resetPermissions: () => void
  diagnose: (message: string) => void
}

/** 管理 ZCode session 生命周期、命令信封以及会话订阅入口。 */
export class ZcodeSessionRuntime {
  private readonly clientId = newZcodeId()
  private currentSessionId?: string
  private workspacePath?: string
  private currentStarted?: AcpSessionStarted
  private starting?: Promise<AcpSessionStarted>

  constructor(
    private readonly process: ZcodeProcessLifecycle,
    private readonly conversation: ZcodeConversationRuntime,
    private readonly callbacks: SessionCallbacks
  ) {}

  get sessionId(): string | undefined {
    return this.currentSessionId
  }

  get currentLogEpoch(): string | undefined {
    return this.conversation.currentLogEpoch
  }

  get lastAppliedSeq(): number {
    return this.conversation.lastAppliedSeq
  }

  isStarted(): boolean {
    return this.currentStarted !== undefined
  }

  start(
    options: AcpSessionStartOptions,
    received?: (started: AcpSessionStarted) => void
  ): Promise<AcpSessionStarted> {
    if (this.currentStarted) {
      return Promise.resolve(this.currentStarted)
    }
    this.starting ??= this.runStart(options, received).catch((error: unknown) => {
      this.starting = undefined
      this.resetStartState()
      throw error
    })
    return this.starting
  }

  failWaiters(error: Error): void {
    this.conversation.failWaiters(error)
  }

  handleFrame(assembled: ZcodeAssembledFrame): void {
    this.conversation.handleFrame(assembled)
  }

  handleFrameFailure(error: unknown): void {
    this.conversation.handleFrameFailure(error)
  }

  async sendCommand(
    type: string,
    payload: Record<string, unknown>,
    options: {
      commandId?: string
      sessionId?: string | null
      timeoutMs?: number
      baseRevision?: number
      baseLogEpoch?: string
    } = {}
  ): Promise<ZcodeCommandAck> {
    if (this.callbacks.isClosed()) {
      throw (
        this.callbacks.closeError() ?? new AcpConnectionClosedError('ZCode connection is closed')
      )
    }
    const workspacePath = this.workspacePath
    if (!workspacePath) {
      throw new AcpAgentError(-32000, 'ZCode workspace is not set')
    }
    const commandId = options.commandId ?? newZcodeId()
    const sessionId =
      options.sessionId !== undefined ? options.sessionId : (this.currentSessionId ?? null)
    const envelope = buildZcodeCommand({
      workspacePath,
      sessionId,
      commandId,
      clientId: this.clientId,
      type,
      payload,
      ...(options.baseRevision === undefined ? {} : { baseRevision: options.baseRevision }),
      ...(options.baseLogEpoch === undefined ? {} : { baseLogEpoch: options.baseLogEpoch })
    })
    const response = await this.callbacks.request(
      ZCODE_V4_METHODS.command,
      envelope,
      options.timeoutMs ?? COMMAND_TIMEOUT_MS
    )
    const ack = parseZcodeCommandAck(response)
    if (ack.commandId !== commandId) {
      throw new AcpAgentError(-32603, `ZCode ${type} ACK commandId does not match the request`)
    }
    return ack
  }

  private async runStart(
    options: AcpSessionStartOptions,
    received?: (started: AcpSessionStarted) => void
  ): Promise<AcpSessionStarted> {
    await this.process.waitForSpawned()
    const workspacePath = options.cwd.trim()
    if (!workspacePath) {
      throw new AcpAgentError(-32602, 'ZCode session requires a workspace directory')
    }
    const additionalDirectories = cleanDirectories(options.additionalDirectories)
    this.workspacePath = options.cwd
    const existing = typeof options.sessionId === 'string' ? options.sessionId.trim() : ''
    let started: AcpSessionStarted
    if (existing) {
      started = { kind: 'resume', sessionId: existing, response: { sessionId: existing } }
      this.currentSessionId = existing
    } else {
      const sessionId = await this.createSession(options, additionalDirectories)
      started = { kind: 'new', sessionId, response: { sessionId } }
      this.currentSessionId = sessionId
    }
    this.currentStarted = started
    received?.(started)
    if (!this.workspacePath) {
      throw new AcpAgentError(-32000, 'ZCode workspace is not set')
    }
    await this.conversation.subscribe(started.sessionId, this.workspacePath, additionalDirectories)
    return started
  }

  private async createSession(
    options: AcpSessionStartOptions,
    additionalDirectories: string[]
  ): Promise<string> {
    const mcpServers = mapMcpServers(options.mcpServers ?? [])
    const ack = await this.sendCommand(
      'createSession',
      {
        workspaceId: options.cwd,
        permissionScope: 'session',
        ...(additionalDirectories.length > 0 ? { additionalDirectories } : {}),
        ...(mcpServers.length > 0 ? { mcpServers } : {})
      },
      { sessionId: null }
    )
    if (!isAdmitted(ack)) {
      throw commandError(ack, 'createSession')
    }
    const result = ack.result
    if (
      !isRecord(result) ||
      result.type !== 'createSession' ||
      typeof result.sessionId !== 'string' ||
      result.sessionId.trim().length === 0
    ) {
      throw new AcpAgentError(-32603, 'ZCode createSession ACK did not return a sessionId')
    }
    return result.sessionId
  }

  private resetStartState(): void {
    this.currentStarted = undefined
    this.currentSessionId = undefined
    this.callbacks.resetProjection()
    this.callbacks.resetPermissions()
    this.conversation.reset()
  }
}
