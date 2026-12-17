import { randomUUID } from 'node:crypto'

export const ZCODE_V4_WIRE_PROTOCOL_VERSION = 3
export const ZCODE_SNAPSHOT_PROTOCOL_VERSION = 1
export const ZCODE_MAX_WIRE_FRAME_BYTES = 1024 * 1024
export const ZCODE_MAX_LOGICAL_FRAME_BYTES = 16 * 1024 * 1024
export const ZCODE_MAX_LOGICAL_FRAME_FRAGMENTS = 1024
export const ZCODE_MAX_CONCURRENT_FRAME_ASSEMBLIES = 32
export const ZCODE_MAX_STAGED_FRAME_BYTES = 32 * 1024 * 1024

export const ZCODE_V4_METHODS = {
  command: 'v4/command',
  subscribe: 'v4/conversation/subscribe',
  resync: 'v4/conversation/resync',
  unsubscribe: 'v4/conversation/unsubscribe',
  commandsQuery: 'v4/commands/query',
  frameNotification: 'v4/conversation/frame'
} as const

export class ZcodeProtocolError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'ZcodeProtocolError'
  }
}

export function fail(message: string): never {
  throw new ZcodeProtocolError(message)
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export function requireString(value: unknown, path: string): string {
  if (typeof value !== 'string' || value.length === 0) {
    fail(`${path} must be a non-empty string`)
  }
  return value
}

export function requireFiniteNumber(value: unknown, path: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    fail(`${path} must be a finite number`)
  }
  return value
}

export function requireNonNegativeInteger(value: unknown, path: string): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) {
    fail(`${path} must be a non-negative integer`)
  }
  return value
}

export function requirePositiveInteger(value: unknown, path: string): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value <= 0) {
    fail(`${path} must be a positive integer`)
  }
  return value
}

export function newZcodeId(): string {
  return randomUUID()
}
