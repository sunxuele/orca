import type { Writable } from 'node:stream'
import { AcpAgentExitedError, AcpConnectionClosedError } from '../../acp/transport/acp-errors'
import type { AcpAgentConnectionOptions } from '../../acp/process/acp-agent-connection'
import { afterProviderOutputDrains } from '../../provider-process/provider-exit-output-drain'
import { withProviderSpawnAbsence } from '../../provider-process/provider-executable-missing'
import {
  STDERR_TAIL_MAX_CHARS,
  spawnManagedProviderProcess,
  type ManagedProviderProcess,
  type ProviderProcessExit
} from '../../provider-process/managed-provider-process'
import { withLostProviderOutcome } from '../../provider-process/provider-process-exit-status'
import type { ProviderProcessLaunch } from '../../provider-process/provider-process-launch'
import { redactString, redactTextTail } from '../../../shared/observability/redactor'

type ProcessLifecycle = {
  closing: boolean
  error?: Error
  processError?: Error
  lost?: Error
  finishExit?: () => void
}

type ProcessCallbacks = {
  onStdoutData: (chunk: Buffer | string) => void
  onStdoutEnd: () => void
  onClosed: (error: Error) => void
}

function childSpawned(child: ManagedProviderProcess['child']): Promise<void> {
  return new Promise<void>((resolve) => {
    if (child.pid !== undefined) {
      resolve()
      return
    }
    const done = (): void => {
      child.removeListener('spawn', done)
      child.removeListener('error', done)
      resolve()
    }
    child.once('spawn', done)
    child.once('error', done)
  })
}

/** 管理官方 app-server 子进程、退出诊断与受控清理。 */
export class ZcodeProcessLifecycle {
  readonly spawned: Promise<void>
  private readonly launch: ProviderProcessLaunch
  private readonly options: AcpAgentConnectionOptions
  private readonly managed: ManagedProviderProcess
  private readonly lifecycle: ProcessLifecycle
  private closedState = false
  private closeError?: Error

  constructor(
    launch: ProviderProcessLaunch,
    options: AcpAgentConnectionOptions,
    private readonly callbacks: ProcessCallbacks
  ) {
    this.launch = launch
    this.options = options
    const lifecycle: ProcessLifecycle = { closing: false }
    this.lifecycle = lifecycle
    const managed = spawnManagedProviderProcess(launch, {
      site: 'acp-agent-teardown',
      ...(options.onOutput ? { onOutput: options.onOutput } : {})
    })
    this.managed = managed
    this.spawned = childSpawned(managed.child)
    this.wireChild(managed, lifecycle)
  }

  get closed(): boolean {
    return this.closedState
  }

  get closeFailure(): Error | undefined {
    return this.closeError
  }

  get pid(): number | undefined {
    return this.managed.child.pid
  }

  get exited(): boolean {
    return this.managed.rootVerdict === 'exited'
  }

  get spawnAbsence(): ManagedProviderProcess['spawnAbsence'] {
    return this.managed.spawnAbsence
  }

  get exitStatus(): ProviderProcessExit | null {
    return this.managed.exitStatus
  }

  get lastCloseResult(): Readonly<ManagedProviderProcess['lastCloseResult']> {
    return this.managed.lastCloseResult
  }

  get lostBeforeExit(): Error | undefined {
    return this.lifecycle.lost
  }

  get stdin(): Writable | null | undefined {
    return this.managed.child.stdin
  }

  get processTreeUnproven(): boolean {
    const result = this.lastCloseResult
    return this.exited && (result?.tree === 'unverifiable' || result?.tree === 'live')
  }

  stderrTail(): string {
    const tail = this.managed.stderrTail()
    return (tail.length < STDERR_TAIL_MAX_CHARS ? redactString(tail) : redactTextTail(tail)).trim()
  }

  onExit(listener: (exit: ProviderProcessExit, requested?: boolean, lost?: Error) => void): void {
    this.managed.onExit((exit) => {
      try {
        listener(exit, this.lifecycle.closing, this.lifecycle.lost)
      } catch (failure) {
        this.diagnose(`ZCode exit listener failed: ${String(failure)}`)
      }
    })
  }

  pauseReading(): void {
    this.managed.child.stdout.pause()
  }

  resumeReading(): void {
    this.managed.child.stdout.resume()
  }

  async waitForSpawned(): Promise<void> {
    await this.spawned
    if (this.lifecycle.processError) {
      throw withProviderSpawnAbsence(this.lifecycle.processError, this.managed.spawnAbsence)
    }
    if (this.closedState || this.lifecycle.closing || this.exited) {
      throw this.closeError ?? new AcpConnectionClosedError(`${this.launch.command} is not running`)
    }
  }

  failTransport(error: Error): void {
    if (this.closedState) {
      return
    }
    this.lifecycle.error ??= error
    if (!this.lifecycle.closing && this.managed.rootVerdict !== 'exited' && !this.lifecycle.lost) {
      this.lifecycle.lost = error
    }
    this.finishClosed(error)
    if (this.lifecycle.closing || this.managed.rootVerdict === 'exited') {
      return
    }
    void this.managed.close().then(
      (result) => {
        if (result.root !== 'exited') {
          this.diagnose('ZCode app-server exit was not proven after transport failure')
        }
      },
      (failure: unknown) => {
        this.diagnose(`ZCode app-server cleanup failed: ${String(failure)}`)
      }
    )
    try {
      this.options.onClose?.(error)
    } catch (failure) {
      this.diagnose(`ZCode close listener failed: ${String(failure)}`)
    }
  }

  async close(error?: Error): Promise<boolean> {
    const closeError = error ?? new AcpConnectionClosedError('ZCode connection closed')
    this.lifecycle.closing = this.lifecycle.closing || this.managed.rootVerdict !== 'exited'
    this.lifecycle.finishExit?.()
    this.finishClosed(closeError)
    try {
      const result = await this.managed.close()
      return result.root === 'exited' || result.killDelivered === true
    } finally {
      this.finishClosed(closeError)
    }
  }

  private wireChild(managed: ManagedProviderProcess, lifecycle: ProcessLifecycle): void {
    const { child } = managed
    child.on('error', (error) => {
      lifecycle.processError ??= error
      lifecycle.error ??= error
      this.finishClosed(error)
    })
    child.stdin.on('error', (error) => {
      this.diagnose(`ZCode stdin error: ${error.message}`)
      if (!lifecycle.closing) {
        this.failTransport(
          new AcpConnectionClosedError(`ZCode app-server stdin failed: ${error.message}`)
        )
      }
    })
    child.stdout.on('error', (error) => {
      this.failTransport(
        new AcpConnectionClosedError(`ZCode app-server stdout failed: ${error.message}`)
      )
    })
    child.stdout.on('data', (chunk: Buffer | string) => this.callbacks.onStdoutData(chunk))
    child.stdout.on('end', () => this.callbacks.onStdoutEnd())
    managed.onExit((exit) => this.handleExit(managed, lifecycle, exit))
  }

  private handleExit(
    managed: ManagedProviderProcess,
    lifecycle: ProcessLifecycle,
    exit: ProviderProcessExit
  ): void {
    const expected = lifecycle.closing
    const finish = (): void => {
      const stderr = this.stderrTail()
      const detail = stderr || `${this.launch.command} exited`
      const error = withProviderSpawnAbsence(
        lifecycle.error ??
          (expected
            ? new AcpConnectionClosedError(detail)
            : new AcpAgentExitedError(detail, stderr)),
        managed.spawnAbsence
      )
      withLostProviderOutcome(error, exit)
      this.finishClosed(error)
      try {
        this.options.onExit?.(error, { expected, exit })
      } catch (failure) {
        this.diagnose(`ZCode exit listener failed: ${String(failure)}`)
      }
    }
    if (lifecycle.closing || exit.processless || this.closedState) {
      finish()
    } else {
      lifecycle.finishExit = afterProviderOutputDrains(managed.child.stdout, finish, managed.child)
    }
  }

  private finishClosed(error: Error): void {
    this.closeError ??= error
    this.closedState = true
    this.callbacks.onClosed(error)
  }

  private diagnose(message: string): void {
    try {
      this.options.onDiagnostic?.(message)
    } catch {
      // 诊断回调不能中断协议处理。
    }
  }
}
