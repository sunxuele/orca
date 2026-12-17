import { StringDecoder } from 'node:string_decoder'
import type { Writable } from 'node:stream'
import {
  AcpAgentError,
  AcpConnectionClosedError,
  AcpRequestTimeoutError
} from '../../acp/transport/acp-errors'
import {
  ZcodeProtocolError,
  encodeZcodeMessage,
  newZcodeId,
  parseZcodeMessage,
  type ZcodeMessage,
  type ZcodeRpcError
} from './zcode-protocol'
import { asError, errorMessage } from './zcode-request-lifecycle'

const MAX_STDOUT_LINE_CHARS = 32 * 1024 * 1024

type PendingRequest = {
  method: string
  resolve: (value: unknown) => void
  reject: (error: unknown) => void
  timer: ReturnType<typeof setTimeout>
}

type TransportCallbacks = {
  isClosed: () => boolean
  closeError: () => Error | undefined
  onNotification: (message: { method: string; params?: unknown }) => void
  onFailure: (error: Error) => void
  diagnose: (message: string) => void
}

export class ZcodeNdjsonTransport {
  private readonly decoder = new StringDecoder('utf8')
  private readonly pendingRequests = new Map<string, PendingRequest>()
  private stdoutBuffer = ''

  constructor(
    private readonly stdin: Writable | null | undefined,
    private readonly callbacks: TransportCallbacks
  ) {}

  onStdoutData(chunk: Buffer | string): void {
    if (this.callbacks.isClosed()) {
      return
    }
    let text: string
    try {
      text = typeof chunk === 'string' ? chunk : this.decoder.write(chunk)
    } catch (error) {
      this.callbacks.onFailure(
        new ZcodeProtocolError(`Cannot decode ZCode stdout: ${errorMessage(error)}`)
      )
      return
    }
    this.stdoutBuffer += text
    this.consumeStdoutBuffer()
  }

  onStdoutEnd(): void {
    if (this.callbacks.isClosed()) {
      return
    }
    const tail = this.decoder.end()
    if (tail) {
      this.stdoutBuffer += tail
    }
    this.consumeStdoutBuffer()
    if (!this.callbacks.isClosed() && this.stdoutBuffer.trim().length > 0) {
      this.handleLine(this.stdoutBuffer)
      this.stdoutBuffer = ''
    }
  }

  request(method: string, params: unknown, timeoutMs: number): Promise<unknown> {
    if (this.callbacks.isClosed()) {
      return Promise.reject(
        this.callbacks.closeError() ?? new AcpConnectionClosedError('ZCode connection is closed')
      )
    }
    const id = newZcodeId()
    const key = String(id)
    return new Promise<unknown>((resolve, reject) => {
      const timer = setTimeout(() => {
        if (this.pendingRequests.delete(key)) {
          reject(new AcpRequestTimeoutError(method, timeoutMs))
        }
      }, timeoutMs)
      timer.unref?.()
      this.pendingRequests.set(key, { method, resolve, reject, timer })
      const message = { id, method, ...(params === undefined ? {} : { params }) }
      void this.writeMessage(message).catch((error: unknown) => {
        this.callbacks.onFailure(
          new AcpConnectionClosedError(`ZCode app-server write failed: ${errorMessage(error)}`)
        )
      })
    })
  }

  writeMessage(message: unknown): Promise<void> {
    const stream = this.stdin
    if (!stream || stream.destroyed || !stream.writable) {
      return Promise.reject(new AcpConnectionClosedError('ZCode app-server stdin is not writable'))
    }
    let encoded: string
    try {
      encoded = encodeZcodeMessage(message)
    } catch (error) {
      return Promise.reject(asError(error))
    }
    return new Promise<void>((resolve, reject) => {
      try {
        stream.write(encoded, (error?: Error | null) => {
          if (error) {
            reject(error)
          } else {
            resolve()
          }
        })
      } catch (error) {
        reject(asError(error))
      }
    })
  }

  rejectAll(error: Error): void {
    for (const [key, pending] of this.pendingRequests) {
      clearTimeout(pending.timer)
      this.pendingRequests.delete(key)
      pending.reject(error)
    }
  }

  private consumeStdoutBuffer(): void {
    while (!this.callbacks.isClosed()) {
      const newline = this.stdoutBuffer.indexOf('\n')
      if (newline === -1) {
        if (this.stdoutBuffer.length > MAX_STDOUT_LINE_CHARS) {
          this.callbacks.onFailure(
            new ZcodeProtocolError('ZCode stdout line exceeds the protocol limit')
          )
        }
        return
      }
      const line = this.stdoutBuffer.slice(0, newline)
      this.stdoutBuffer = this.stdoutBuffer.slice(newline + 1)
      if (line.length > MAX_STDOUT_LINE_CHARS) {
        this.callbacks.onFailure(
          new ZcodeProtocolError('ZCode stdout line exceeds the protocol limit')
        )
        return
      }
      this.handleLine(line)
    }
  }

  private handleLine(line: string): void {
    if (this.callbacks.isClosed()) {
      return
    }
    let message: ZcodeMessage | null
    try {
      message = parseZcodeMessage(line)
    } catch (error) {
      this.callbacks.onFailure(
        new AcpConnectionClosedError(
          `ZCode app-server wrote invalid protocol output: ${errorMessage(error)}`
        )
      )
      return
    }
    if (!message) {
      return
    }
    try {
      if (message.kind === 'response') {
        this.handleResponse(message)
      } else if (message.kind === 'request') {
        this.handleServerRequest(message)
      } else {
        this.callbacks.onNotification(message)
      }
    } catch (error) {
      this.callbacks.onFailure(asError(error))
    }
  }

  private handleResponse(message: {
    id: string | number
    result?: unknown
    error?: ZcodeRpcError
  }): void {
    const key = String(message.id)
    const pending = this.pendingRequests.get(key)
    if (!pending) {
      this.callbacks.diagnose(`ZCode response for unknown request ${key} was ignored`)
      return
    }
    this.pendingRequests.delete(key)
    clearTimeout(pending.timer)
    if (message.error) {
      pending.reject(
        new AcpAgentError(message.error.code, message.error.message, message.error.data)
      )
      return
    }
    pending.resolve(message.result)
  }

  private handleServerRequest(message: { id: string | number; method: string }): void {
    void this.writeMessage({
      id: message.id,
      error: {
        code: -32601,
        message: `ZCode app-server request ${message.method} is not supported by Orca`
      }
    }).catch((error: unknown) => {
      this.callbacks.diagnose(`ZCode request rejection write failed: ${errorMessage(error)}`)
    })
  }
}
