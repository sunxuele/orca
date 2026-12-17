import { expect, it } from 'vitest'
import {
  ZCODE_V4_WIRE_PROTOCOL_VERSION,
  ZcodeProtocolError,
  ZcodeWireFrameAssembler,
  buildZcodeCommand,
  buildZcodeResyncParams,
  buildZcodeSubscribeParams,
  buildZcodeUnsubscribeParams,
  encodeZcodeMessage,
  parseZcodeCommandAck,
  parseZcodeLogicalFrame,
  parseZcodeMessage,
  parseZcodeSubscribeResult,
  readZcodeCompactMarker,
  zcodeConversationTopic,
  zcodeCrc32Hex,
  type ZcodeRow
} from './zcode-protocol'

const workspacePath = 'C:\\workspace\\demo'
const snapshot = {
  protocolVersion: 1,
  sessionId: 'session-1',
  logEpoch: 'epoch-1',
  seq: 2,
  revision: 3,
  control: { phase: 'running', canStop: true, stopState: 'stoppable', activeWorks: [] },
  rows: {
    window: [
      {
        rowId: 1,
        kind: 'timelineMarker',
        sourceCommandId: 'compact-1',
        marker: {
          type: 'compact',
          origin: 'manual',
          status: 'success',
          tokensBefore: 100,
          tokensAfter: 20
        }
      }
    ]
  },
  pendingInteractions: []
}

const logicalFrame = {
  topic: 'conversation/session-1',
  subscriptionId: 'sub-1',
  fromSeq: 0,
  toSeq: 2,
  sentAt: 1700000000000,
  payload: { kind: 'snapshot', snapshot }
}

function wireFrame(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    wireVersion: ZCODE_V4_WIRE_PROTOCOL_VERSION,
    kind: 'complete',
    deliveryKind: 'initial',
    logicalFrameId: 'frame-1',
    logicalFrameOrdinal: 1,
    topic: 'conversation/session-1',
    subscriptionId: 'sub-1',
    frame: logicalFrame,
    ...overrides
  }
}

it('encodes and parses native ZCode V4 NDJSON without JSON-RPC', () => {
  const request = {
    id: 'request-1',
    method: 'v4/command',
    params: {
      workspace: { workspacePath, workspaceKey: workspacePath },
      commandId: 'cmd-1',
      clientId: 'client-1',
      sessionId: null,
      type: 'createSession',
      payload: { workspaceId: workspacePath },
      issuedAt: 1700000000000
    }
  }
  const encoded = encodeZcodeMessage(request)
  expect(encoded.endsWith('\n')).toBe(true)
  expect(encoded).not.toContain('jsonrpc')
  expect(parseZcodeMessage(encoded.trimEnd())).toEqual({ kind: 'request', ...request })
  expect(parseZcodeMessage('')).toBeNull()
  expect(
    parseZcodeMessage(
      '{"id":"r1","result":{"ack":{"subscriptionId":"s","mode":"snapshot","logEpoch":"e"}}}'
    )
  ).toEqual({
    kind: 'response',
    id: 'r1',
    result: { ack: { subscriptionId: 's', mode: 'snapshot', logEpoch: 'e' } }
  })
  expect(
    parseZcodeMessage('{"id":7,"error":{"code":-32000,"message":"failed","data":{"reason":"x"}}}')
  ).toEqual({
    kind: 'response',
    id: 7,
    error: { code: -32000, message: 'failed', data: { reason: 'x' } }
  })
  expect(parseZcodeMessage('{"method":"v4/conversation/frame","params":{"a":1}}')).toEqual({
    kind: 'notification',
    method: 'v4/conversation/frame',
    params: { a: 1 }
  })
  expect(() => parseZcodeMessage('not json')).toThrow(ZcodeProtocolError)
  expect(() => parseZcodeMessage('{"jsonrpc":"2.0","id":"1","result":{}}')).toThrow(
    ZcodeProtocolError
  )
})

it('builds strict V4 command envelopes', () => {
  expect(
    buildZcodeCommand({
      workspacePath,
      sessionId: null,
      commandId: 'cmd-1',
      clientId: 'client-1',
      type: 'createSession',
      payload: { workspaceId: workspacePath },
      issuedAt: 123
    })
  ).toEqual({
    workspace: { workspacePath, workspaceKey: workspacePath },
    commandId: 'cmd-1',
    clientId: 'client-1',
    sessionId: null,
    type: 'createSession',
    payload: { workspaceId: workspacePath },
    issuedAt: 123
  })
})

it('builds strict V4 conversation envelopes', () => {
  expect(
    buildZcodeSubscribeParams({
      sessionId: 'session-1',
      connectionId: 'connection-1',
      workspacePath,
      additionalDirectories: ['  C:\\extra  ', '', '   ']
    })
  ).toEqual({
    topic: 'conversation/session-1',
    connectionId: 'connection-1',
    clientMode: 'desktop-continuous',
    workspace: { workspacePath, workspaceKey: workspacePath },
    additionalDirectories: ['C:\\extra']
  })
  expect(zcodeConversationTopic('session-1')).toBe('conversation/session-1')
  expect(
    buildZcodeResyncParams({
      sessionId: 'session-1',
      connectionId: 'connection-1',
      subscriptionId: 'sub-1',
      base: null,
      forceSnapshot: true
    })
  ).toEqual({
    subscriptionId: 'sub-1',
    base: null,
    forceSnapshot: true,
    topic: 'conversation/session-1',
    connectionId: 'connection-1'
  })
  expect(
    buildZcodeUnsubscribeParams({
      sessionId: 'session-1',
      connectionId: 'connection-1',
      subscriptionId: 'sub-1'
    })
  ).toEqual({
    topic: 'conversation/session-1',
    subscriptionId: 'sub-1',
    connectionId: 'connection-1'
  })
})

it('parses accepted, rejected and duplicate command ACKs strictly', () => {
  expect(
    parseZcodeCommandAck({
      commandId: 'cmd-1',
      status: 'accepted',
      revisionAtDecision: 4,
      result: { type: 'inputAccepted', delivery: 'startNow', inputId: 'input-1' }
    })
  ).toEqual({
    commandId: 'cmd-1',
    status: 'accepted',
    revisionAtDecision: 4,
    result: { type: 'inputAccepted', delivery: 'startNow', inputId: 'input-1' }
  })
  expect(
    parseZcodeCommandAck({
      commandId: 'cmd-1',
      status: 'rejected',
      reasonCode: 'fault.command.stale',
      message: 'stale',
      revisionAtDecision: 4
    })
  ).toMatchObject({ status: 'rejected', reasonCode: 'fault.command.stale', message: 'stale' })
  expect(() =>
    parseZcodeCommandAck({ commandId: 'cmd-1', status: 'ok', revisionAtDecision: 1 })
  ).toThrow(ZcodeProtocolError)
  expect(() =>
    parseZcodeCommandAck({ commandId: 1, status: 'accepted', revisionAtDecision: 1 })
  ).toThrow(ZcodeProtocolError)
  expect(
    parseZcodeSubscribeResult({ ack: { subscriptionId: 'sub-1', mode: 'snapshot', logEpoch: 'e' } })
  ).toEqual({
    subscriptionId: 'sub-1',
    mode: 'snapshot',
    logEpoch: 'e'
  })
  expect(() =>
    parseZcodeSubscribeResult({ ack: { subscriptionId: 'sub-1', mode: 'live', logEpoch: 'e' } })
  ).toThrow(ZcodeProtocolError)
})

it('parses a fixed snapshot frame and rejects malformed pending interactions', () => {
  const parsed = parseZcodeLogicalFrame(logicalFrame)
  expect(parsed.payload.kind).toBe('snapshot')
  if (parsed.payload.kind === 'snapshot') {
    expect(parsed.payload.snapshot.seq).toBe(2)
    expect(parsed.payload.snapshot.rows.window).toHaveLength(1)
  }
  expect(() =>
    parseZcodeLogicalFrame({
      ...logicalFrame,
      payload: { kind: 'snapshot', snapshot: { ...snapshot, pendingInteractions: {} } }
    })
  ).toThrow(ZcodeProtocolError)
  expect(() =>
    parseZcodeLogicalFrame({
      ...logicalFrame,
      fromSeq: 1
    })
  ).toThrow(ZcodeProtocolError)
  expect(() =>
    parseZcodeLogicalFrame({
      ...logicalFrame,
      payload: { kind: 'deltas', deltas: [{ op: 'row.appended', row: { rowId: -1, kind: 'x' } }] }
    })
  ).toThrow(ZcodeProtocolError)
})

function fragmentBodies(): {
  parts: Buffer[]
  first: Record<string, unknown>
  second: Record<string, unknown>
} {
  const bytes = Buffer.from(JSON.stringify(logicalFrame), 'utf8')
  const split = Math.ceil(bytes.length / 2)
  const parts = [bytes.subarray(0, split), bytes.subarray(split)]
  const base = {
    wireVersion: ZCODE_V4_WIRE_PROTOCOL_VERSION,
    kind: 'fragment',
    deliveryKind: 'initial',
    logicalFrameId: 'fragment-frame-1',
    logicalFrameOrdinal: 1,
    topic: 'conversation/session-1',
    subscriptionId: 'sub-1',
    fragmentCount: 2,
    logicalBytes: bytes.length,
    checksum: { algorithm: 'crc32', value: zcodeCrc32Hex(bytes) }
  }
  return {
    parts,
    first: { ...base, fragmentIndex: 0, dataBase64: parts[0].toString('base64') },
    second: { ...base, fragmentIndex: 1, dataBase64: parts[1].toString('base64') }
  }
}

it('assembles fragmented wire frames with CRC32 and rejects corruption', () => {
  expect(zcodeCrc32Hex('123456789')).toBe('cbf43926')
  const { parts, first, second } = fragmentBodies()
  const assembler = new ZcodeWireFrameAssembler()
  expect(assembler.accept(wireFrame())).toMatchObject({
    logicalFrameId: 'frame-1',
    logicalFrameOrdinal: 1,
    deliveryKind: 'initial'
  })
  expect(assembler.accept(first)).toBeNull()
  expect(assembler.accept(first)).toBeNull()
  const assembled = assembler.accept(second)
  expect(assembled?.frame.payload.kind).toBe('snapshot')
  expect(assembled?.logicalFrameId).toBe('fragment-frame-1')
  const corrupt = new ZcodeWireFrameAssembler()
  corrupt.accept(first)
  const corrupted = Buffer.from(parts[1])
  corrupted[0] ^= 0xff
  expect(() => corrupt.accept({ ...second, dataBase64: corrupted.toString('base64') })).toThrow(
    /CRC32/u
  )
})

it('rejects wire metadata mismatch and oversized frames', () => {
  const { first, second } = fragmentBodies()
  const mismatch = new ZcodeWireFrameAssembler()
  mismatch.accept(first)
  expect(() => mismatch.accept({ ...second, logicalFrameOrdinal: 2 })).toThrow(/metadata/u)
  const badComplete = new ZcodeWireFrameAssembler()
  expect(() => badComplete.accept(wireFrame({ wireVersion: 2 }))).toThrow(/wireVersion/u)
  expect(() =>
    badComplete.accept(wireFrame({ frame: { ...logicalFrame, subscriptionId: 'other' } }))
  ).toThrow(/subscriptionId/u)
  expect(() =>
    badComplete.accept(
      wireFrame({
        frame: {
          ...logicalFrame,
          payload: {
            kind: 'snapshot',
            snapshot: { ...snapshot, padding: 'x'.repeat(1024 * 1024) }
          }
        }
      })
    )
  ).toThrow(/size limit/u)
})

it('reads compact markers and rejects invalid status or origin', () => {
  const row: ZcodeRow = {
    rowId: 1,
    kind: 'timelineMarker',
    sourceCommandId: 'compact-1',
    marker: { type: 'compact', origin: 'manual', status: 'running', tokensBefore: 50 }
  }
  expect(readZcodeCompactMarker(row)).toEqual({
    marker: { type: 'compact', origin: 'manual', status: 'running', tokensBefore: 50 },
    sourceCommandId: 'compact-1'
  })
  expect(
    readZcodeCompactMarker({ rowId: 1, kind: 'timelineMarker', marker: { type: 'fork' } })
  ).toBeNull()
  expect(() =>
    readZcodeCompactMarker({
      rowId: 1,
      kind: 'timelineMarker',
      marker: { type: 'compact', origin: 'auto', status: 'skipped' }
    })
  ).toThrow(ZcodeProtocolError)
  expect(() =>
    readZcodeCompactMarker({
      rowId: 1,
      kind: 'timelineMarker',
      marker: { type: 'compact', origin: 'unknown', status: 'success' }
    })
  ).toThrow(ZcodeProtocolError)
})
