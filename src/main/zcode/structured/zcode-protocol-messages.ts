import {
  fail,
  isRecord,
  requireFiniteNumber,
  requireString,
  ZcodeProtocolError
} from './zcode-protocol-core'
import type {
  ZcodeCommandAck,
  ZcodeCommandAckStatus,
  ZcodeCommandInput,
  ZcodeMessage,
  ZcodeRpcError,
  ZcodeSubscribeAck,
  ZcodeWorkspaceRef
} from './zcode-protocol-types'

export function encodeZcodeMessage(message: unknown): string {
  const encoded = JSON.stringify(message)
  if (encoded === undefined) {
    throw new ZcodeProtocolError('Cannot encode undefined ZCode message')
  }
  return `${encoded}\n`
}

/** 返回 null 表示空行；非法帧抛错，绝不把杂散输出当作协议成功。 */
export function parseZcodeMessage(line: string): ZcodeMessage | null {
  const trimmed = line.endsWith('\r') ? line.slice(0, -1) : line
  if (trimmed.trim() === '') {
    return null
  }
  let parsed: unknown
  try {
    parsed = JSON.parse(trimmed)
  } catch {
    fail('ZCode output line is not valid JSON')
  }
  if (!isRecord(parsed)) {
    fail('ZCode message must be a JSON object')
  }
  if (Object.hasOwn(parsed, 'jsonrpc')) {
    fail('ZCode V4 NDJSON must not carry a jsonrpc field')
  }
  const id = parsed.id
  if (id !== undefined && !isZcodeMessageId(id)) {
    fail('ZCode message id must be a string or finite number')
  }
  const method = parsed.method
  if (typeof method === 'string' && method.length > 0) {
    return parseMethodMessage(parsed, id, method)
  }
  if (!isZcodeMessageId(id)) {
    fail('ZCode message has neither method nor response id')
  }
  return parseResponseMessage(parsed, id)
}

function isZcodeMessageId(value: unknown): value is string | number {
  return typeof value === 'string' || (typeof value === 'number' && Number.isFinite(value))
}

function parseMethodMessage(
  parsed: Record<string, unknown>,
  id: unknown,
  method: string
): ZcodeMessage {
  const params = parsed.params === undefined ? {} : { params: parsed.params }
  return isZcodeMessageId(id)
    ? { kind: 'request', id, method, ...params }
    : { kind: 'notification', method, ...params }
}

function parseResponseMessage(parsed: Record<string, unknown>, id: string | number): ZcodeMessage {
  if (parsed.error === undefined) {
    return {
      kind: 'response',
      id,
      ...(parsed.result === undefined ? {} : { result: parsed.result })
    }
  }
  return { kind: 'response', id, error: parseRpcError(parsed.error) }
}

function parseRpcError(value: unknown): ZcodeRpcError {
  if (!isRecord(value)) {
    fail('ZCode response error must be an object')
  }
  const code = requireFiniteNumber(value.code, 'error.code')
  const message = requireString(value.message, 'error.message')
  return { code, message, ...(value.data === undefined ? {} : { data: value.data }) }
}

export function buildZcodeCommand(input: ZcodeCommandInput): Record<string, unknown> {
  const workspace: ZcodeWorkspaceRef = {
    workspacePath: requireString(input.workspacePath, 'workspacePath'),
    workspaceKey: input.workspacePath
  }
  return {
    workspace,
    commandId: input.commandId,
    clientId: input.clientId,
    sessionId: input.sessionId,
    ...(input.baseRevision === undefined ? {} : { baseRevision: input.baseRevision }),
    ...(input.baseLogEpoch === undefined ? {} : { baseLogEpoch: input.baseLogEpoch }),
    type: input.type,
    payload: input.payload ?? {},
    issuedAt: input.issuedAt ?? Date.now()
  }
}

export function zcodeConversationTopic(sessionId: string): string {
  return `conversation/${sessionId}`
}

export function buildZcodeSubscribeParams(input: {
  sessionId: string
  connectionId: string
  workspacePath: string
  additionalDirectories?: readonly string[]
}): Record<string, unknown> {
  const directories = (input.additionalDirectories ?? [])
    .map((directory) => directory.trim())
    .filter((directory) => directory.length > 0)
  return {
    topic: zcodeConversationTopic(input.sessionId),
    connectionId: requireString(input.connectionId, 'connectionId'),
    clientMode: 'desktop-continuous',
    workspace: {
      workspacePath: requireString(input.workspacePath, 'workspacePath'),
      workspaceKey: input.workspacePath
    },
    ...(directories.length > 0 ? { additionalDirectories: [...directories] } : {})
  }
}

export function buildZcodeResyncParams(input: {
  sessionId: string
  connectionId: string
  subscriptionId: string
  base?: { logEpoch: string; seq: number } | null
  forceSnapshot?: boolean
}): Record<string, unknown> {
  return {
    subscriptionId: requireString(input.subscriptionId, 'subscriptionId'),
    base: input.base ?? null,
    ...(input.forceSnapshot ? { forceSnapshot: true } : {}),
    topic: zcodeConversationTopic(input.sessionId),
    connectionId: input.connectionId
  }
}

export function buildZcodeUnsubscribeParams(input: {
  sessionId: string
  connectionId: string
  subscriptionId: string
}): Record<string, unknown> {
  return {
    topic: zcodeConversationTopic(input.sessionId),
    subscriptionId: input.subscriptionId,
    connectionId: input.connectionId
  }
}

const ACK_STATUSES: ReadonlySet<string> = new Set<ZcodeCommandAckStatus>([
  'accepted',
  'rejected',
  'stale',
  'duplicate',
  'noop',
  'failed'
])

function isZcodeCommandAckStatus(value: unknown): value is ZcodeCommandAckStatus {
  return typeof value === 'string' && ACK_STATUSES.has(value)
}

function optionalAckString(value: unknown, path: string): string | undefined {
  if (value === undefined) {
    return undefined
  }
  if (typeof value !== 'string') {
    fail(path)
  }
  return value
}

function optionalAckResult(value: unknown): Record<string, unknown> | undefined {
  if (value === undefined) {
    return undefined
  }
  if (!isRecord(value)) {
    fail('ZCode command ACK result must be an object')
  }
  return value
}

export function parseZcodeCommandAck(value: unknown): ZcodeCommandAck {
  if (!isRecord(value)) {
    fail('ZCode command ACK must be an object')
  }
  const status = value.status
  if (!isZcodeCommandAckStatus(status)) {
    fail('ZCode command ACK has an unknown status')
  }
  const reasonCode = optionalAckString(
    value.reasonCode,
    'ZCode command ACK reasonCode must be a string'
  )
  const message = optionalAckString(value.message, 'ZCode command ACK message must be a string')
  const result = optionalAckResult(value.result)
  return {
    commandId: requireString(value.commandId, 'ack.commandId'),
    status,
    ...(reasonCode === undefined ? {} : { reasonCode }),
    ...(message === undefined ? {} : { message }),
    revisionAtDecision: requireFiniteNumber(value.revisionAtDecision, 'ack.revisionAtDecision'),
    ...(result === undefined ? {} : { result })
  }
}

export function parseZcodeSubscribeResult(value: unknown): ZcodeSubscribeAck {
  if (!isRecord(value) || !isRecord(value.ack)) {
    fail('ZCode subscribe result must contain an ACK')
  }
  const ack = value.ack
  const mode = ack.mode
  if (mode !== 'snapshot' && mode !== 'resume') {
    fail('ZCode subscribe ACK mode must be snapshot or resume')
  }
  return {
    subscriptionId: requireString(ack.subscriptionId, 'ack.subscriptionId'),
    mode,
    logEpoch: requireString(ack.logEpoch, 'ack.logEpoch')
  }
}
