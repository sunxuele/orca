import { AcpRequestTimeoutError } from '../../acp/transport/acp-errors'

export const COMMAND_TIMEOUT_MS = 30_000
export const SUBSCRIBE_TIMEOUT_MS = 120_000
export const RESYNC_TIMEOUT_MS = 120_000
export const COMMAND_QUERY_TIMEOUT_MS = 10_000

export type Deferred<T> = {
  promise: Promise<T>
  resolve: (value: T) => void
  reject: (error: unknown) => void
}

export function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void
  let reject!: (error: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

export function asError(error: unknown): Error {
  return error instanceof Error ? error : new Error(String(error))
}

export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

export function withTimeout<T>(
  promise: Promise<T>,
  timeoutMs: number,
  method: string,
  onTimeout?: () => void
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      onTimeout?.()
      reject(new AcpRequestTimeoutError(method, timeoutMs))
    }, timeoutMs)
    timer.unref?.()
    promise.then(
      (value) => {
        clearTimeout(timer)
        resolve(value)
      },
      (error: unknown) => {
        clearTimeout(timer)
        reject(error)
      }
    )
  })
}
